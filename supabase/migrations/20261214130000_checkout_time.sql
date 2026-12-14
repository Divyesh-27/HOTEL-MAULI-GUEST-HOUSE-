-- 14 Dec 2026: lodge checkout time. After this time on a guest's last day,
-- a room whose guest is still in goes to "Checkout first" and the phones
-- are notified. On/off and the time are set in Admin on either app.
-- Additive only.
alter table public.app_settings add column if not exists checkout_time_enabled boolean not null default true;
alter table public.app_settings add column if not exists checkout_time text not null default '12:00';
alter table public.app_settings drop constraint if exists app_settings_checkout_time_check;
alter table public.app_settings add constraint app_settings_checkout_time_check
  check (checkout_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
-- Phones and PCs hear about a change straight away.
do $$ begin
  alter publication supabase_realtime add table public.app_settings;
exception when duplicate_object then null; end $$;

-- Trigger functions are not callable from outside; fixed search_path on helpers.
revoke execute on function public.log_link_usage() from public, anon, authenticated;
revoke execute on function public.guest_forms_enforce_limit() from public, anon, authenticated;
alter function public.guest_form_deadline(public.guest_forms) set search_path = public;
alter function public.booking_request_deadline(public.booking_requests) set search_path = public;
