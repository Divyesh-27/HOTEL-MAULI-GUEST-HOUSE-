-- Guest form plan limit (8 Dec 2026). Additive only.
-- Each lodge may create a set number of guest forms per calendar month
-- (India time): 200 on the standard plan, 600 on the bigger plan. Only the
-- owner of the service changes the plan (SQL editor / service role); the
-- apps can only read it.

create table if not exists public.app_plan (
  id text primary key default 'default' check (id = 'default'),
  plan_name text not null default 'Standard',
  guest_form_monthly_limit integer not null default 200 check (guest_form_monthly_limit >= 0),
  updated_at timestamptz not null default now()
);
insert into public.app_plan (id) values ('default') on conflict (id) do nothing;
alter table public.app_plan enable row level security;
drop policy if exists staff_read on public.app_plan;
create policy staff_read on public.app_plan for select to authenticated using (public.is_staff());
revoke insert, update, delete on public.app_plan from anon, authenticated;

-- Forms made this month (India time) and the plan's limit.
create or replace function public.guest_form_usage()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'used', (select count(*) from public.guest_forms
              where created_at >= (date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')),
    'limit', (select guest_form_monthly_limit from public.app_plan where id = 'default'),
    'plan', (select plan_name from public.app_plan where id = 'default'))
$$;
revoke all on function public.guest_form_usage() from public, anon;
grant execute on function public.guest_form_usage() to authenticated;

create or replace function public.guest_forms_enforce_limit()
returns trigger language plpgsql security definer set search_path = public as $$
declare u jsonb;
begin
  perform pg_advisory_xact_lock(hashtext('guest_forms_limit'));
  u := public.guest_form_usage();
  if (u ->> 'used')::int >= coalesce((u ->> 'limit')::int, 200) then
    raise exception 'guest_form_limit_reached: % of % guest forms used this month', u ->> 'used', u ->> 'limit'
      using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists guest_forms_limit on public.guest_forms;
create trigger guest_forms_limit before insert on public.guest_forms
  for each row execute function public.guest_forms_enforce_limit();

-- To move a lodge to the bigger plan (run in the SQL editor):
--   update public.app_plan set plan_name = 'Plus', guest_form_monthly_limit = 600, updated_at = now();
