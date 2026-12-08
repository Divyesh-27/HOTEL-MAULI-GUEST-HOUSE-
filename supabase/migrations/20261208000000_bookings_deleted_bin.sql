-- Bills deleted on a phone sit in a 30-day Deleted bin (status 'DELETED',
-- deleted_at set), restorable from any device; after 30 days the cloud row is
-- removed for good (daily at 03:43 IST) and desktops drop their copy.
alter table public.bookings add column if not exists deleted_at timestamptz;

create or replace function public.purge_deleted_bookings()
returns integer
language sql
security definer
set search_path = public
as $$
  with gone as (
    delete from public.bookings
     where status = 'DELETED' and deleted_at < now() - interval '30 days'
    returning 1
  )
  select count(*)::integer from gone;
$$;
revoke all on function public.purge_deleted_bookings() from public, anon, authenticated;
select cron.schedule('purge-deleted-bookings', '13 22 * * *', $$select public.purge_deleted_bookings()$$);
