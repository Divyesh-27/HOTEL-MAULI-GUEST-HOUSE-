-- Reservations never checked in move to CANCELLED 7 days after their
-- check-in date (owner's rule, 5 Dec 2026). Kept, not deleted: phones show
-- them under History > Cancelled and can restore them. Additive only.
--
-- The function is created here; the daily schedule is added separately, only
-- after both the desktop and the phone app understand status 'CANCELLED'.

create or replace function public.cancel_stale_reservations()
returns integer
language sql
security definer
set search_path = public
as $$
  with cancelled as (
    update public.bookings
       set status        = 'CANCELLED',
           cancelled_at  = now(),
           cancel_reason = 'Not checked in within 7 days of the check-in date (automatic)',
           updated_at    = now(),
           version       = coalesce(version, 0) + 1,
           source        = 'cloud',
           device        = 'cloud'
     where status = 'RESERVED'
       and check_in ~ '^\d{4}-\d{2}-\d{2}'
       and left(check_in, 10)::date < ((now() at time zone 'Asia/Kolkata')::date - 7)
    returning 1
  )
  select count(*)::integer from cancelled;
$$;

revoke all on function public.cancel_stale_reservations() from public, anon, authenticated;
