-- 14 Dec 2026: deleting a request must not give a link back. Every guest
-- link (guest form or reserve request) is written to a log when created, and
-- the monthly limit counts the log. Additive: a new table, a trigger, and
-- this month's existing links copied into the log.
create table if not exists public.link_usage_log (
  id bigint generated always as identity primary key,
  kind text not null,
  link_id uuid,
  created_at timestamptz not null default now()
);
alter table public.link_usage_log enable row level security;
drop policy if exists staff_read on public.link_usage_log;
create policy staff_read on public.link_usage_log for select to authenticated using (public.is_staff());

create or replace function public.log_link_usage()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if TG_TABLE_NAME = 'guest_forms' and coalesce(new.source, '') in ('desk', 'request') then return new; end if;
  insert into public.link_usage_log (kind, link_id, created_at) values (TG_TABLE_NAME, new.id, coalesce(new.created_at, now()));
  return new;
end $$;

drop trigger if exists guest_forms_log_usage on public.guest_forms;
create trigger guest_forms_log_usage after insert on public.guest_forms for each row execute function public.log_link_usage();
drop trigger if exists booking_requests_log_usage on public.booking_requests;
create trigger booking_requests_log_usage after insert on public.booking_requests for each row execute function public.log_link_usage();

-- This month's links so far (test rows excluded).
insert into public.link_usage_log (kind, link_id, created_at)
select 'guest_forms', f.id, f.created_at from public.guest_forms f
 where f.created_at >= (date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')
   and coalesce(f.source, '') not in ('desk', 'request')
   and not exists (select 1 from public.link_usage_log l where l.link_id = f.id);
insert into public.link_usage_log (kind, link_id, created_at)
select 'booking_requests', r.id, r.created_at from public.booking_requests r
 where r.created_at >= (date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')
   and coalesce(r.source, '') <> 'test'
   and not exists (select 1 from public.link_usage_log l where l.link_id = r.id);

create or replace function public.guest_form_usage()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'used', (select count(*) from public.link_usage_log
              where created_at >= (date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')),
    'limit', (select guest_form_monthly_limit from public.app_plan where id = 'default'),
    'plan', (select plan_name from public.app_plan where id = 'default'))
$$;
