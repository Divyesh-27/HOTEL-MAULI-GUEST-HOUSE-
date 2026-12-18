-- 18 Dec 2026: "Delete staff" removes a person and everything about them
-- (owner's choice). Nothing is deleted by this migration; the function runs
-- only when the owner presses Delete and confirms.
-- A tombstone keeps a deleted person from coming back when a device that was
-- offline uploads its old copy later: such uploads are skipped.
create table if not exists public.staff_tombstones (
  employee_id text primary key,
  deleted_at timestamptz not null default now(),
  device text
);
alter table public.staff_tombstones enable row level security;
drop policy if exists staff_read on public.staff_tombstones;
create policy staff_read on public.staff_tombstones for select to authenticated using (public.is_staff());
do $$ begin
  alter publication supabase_realtime add table public.staff_tombstones;
exception when duplicate_object then null; end $$;

create or replace function public.delete_employee_everything(p_id text, p_device text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a int; b int; c int; d int; e int; f int;
begin
  if not public.is_staff() then raise exception 'not allowed' using errcode = '42501'; end if;
  if coalesce(p_id, '') = '' then raise exception 'no employee'; end if;
  insert into public.staff_tombstones (employee_id, device) values (p_id, p_device) on conflict (employee_id) do nothing;
  delete from public.attendance where employee_id = p_id; get diagnostics a = row_count;
  delete from public.salary_advances where employee_id = p_id; get diagnostics b = row_count;
  delete from public.borrows where employee_id = p_id; get diagnostics c = row_count;
  delete from public.salary_adjustments where employee_id = p_id; get diagnostics d = row_count;
  delete from public.salary_payments where employee_id = p_id; get diagnostics e = row_count;
  delete from public.employees where id = p_id; get diagnostics f = row_count;
  return jsonb_build_object('attendance', a, 'advances', b, 'borrows', c, 'adjustments', d, 'payments', e, 'employee', f);
end $$;
revoke execute on function public.delete_employee_everything(text, text) from public, anon;
grant execute on function public.delete_employee_everything(text, text) to authenticated;

-- Uploads for a deleted person are skipped (no error, so no device gets stuck retrying).
create or replace function public.skip_deleted_staff()
returns trigger language plpgsql security definer set search_path = public as $$
declare emp text;
begin
  emp := case when TG_TABLE_NAME = 'employees' then new.id else new.employee_id end;
  if emp is not null and exists (select 1 from public.staff_tombstones t where t.employee_id = emp) then
    return null;
  end if;
  return new;
end $$;
revoke execute on function public.skip_deleted_staff() from public, anon, authenticated;
do $$
declare t text;
begin
  foreach t in array array['employees','attendance','salary_advances','borrows','salary_adjustments','salary_payments'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_skip_deleted_staff', t);
    execute format('create trigger %I before insert or update on public.%I for each row execute function public.skip_deleted_staff()', t || '_skip_deleted_staff', t);
  end loop;
end $$;
