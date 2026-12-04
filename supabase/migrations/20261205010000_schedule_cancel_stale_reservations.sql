-- Runs the 7-day rule daily at 03:17 IST (21:47 UTC). Scheduled after desktop
-- v1.11.0 and phone v1.2.0 shipped, both of which understand 'CANCELLED'.
create extension if not exists pg_cron;
select cron.schedule('cancel-stale-reservations', '47 21 * * *', $$select public.cancel_stale_reservations()$$);
