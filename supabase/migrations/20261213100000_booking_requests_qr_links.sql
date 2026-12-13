-- Booking requests, payment QR codes, bills sent as links, room holds and
-- booking numbers (13 Dec 2026). Additive only: no existing row is changed.
-- Run once in the Supabase SQL editor (safe to run again).

-- ============================================================
-- 1. Bills and receipts sent as 7-day links (private folder)
-- ============================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('shared-docs', 'shared-docs', false, 5242880, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = 5242880, allowed_mime_types = array['application/pdf'];

drop policy if exists shared_docs_staff_insert on storage.objects;
create policy shared_docs_staff_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'shared-docs' and public.is_staff());
drop policy if exists shared_docs_staff_read on storage.objects;
create policy shared_docs_staff_read on storage.objects for select to authenticated
  using (bucket_id = 'shared-docs' and public.is_staff());
drop policy if exists shared_docs_staff_delete on storage.objects;
create policy shared_docs_staff_delete on storage.objects for delete to authenticated
  using (bucket_id = 'shared-docs' and public.is_staff());

-- ============================================================
-- 2. Payment QR codes (Admin > Payment QR codes)
-- ============================================================
create table if not exists public.payment_qrs (
  id text primary key,
  label text not null,
  upi_id text,
  payee_name text,
  image_path text,
  is_default boolean not null default false,
  sort_order integer not null default 0,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  device text,
  source text
);
alter table public.payment_qrs enable row level security;
drop policy if exists staff_all on public.payment_qrs;
create policy staff_all on public.payment_qrs for all to authenticated using (public.is_staff()) with check (public.is_staff());
revoke all on public.payment_qrs from anon;
do $$ begin
  alter publication supabase_realtime add table public.payment_qrs;
exception when duplicate_object then null; end $$;

-- QR images are not secret (guests scan them), so this folder is public to read.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('payment-qr', 'payment-qr', true, 2097152, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set public = true, file_size_limit = 2097152, allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp'];

drop policy if exists payment_qr_staff_write on storage.objects;
create policy payment_qr_staff_write on storage.objects for insert to authenticated
  with check (bucket_id = 'payment-qr' and public.is_staff());
drop policy if exists payment_qr_staff_update on storage.objects;
create policy payment_qr_staff_update on storage.objects for update to authenticated
  using (bucket_id = 'payment-qr' and public.is_staff());
drop policy if exists payment_qr_staff_delete on storage.objects;
create policy payment_qr_staff_delete on storage.objects for delete to authenticated
  using (bucket_id = 'payment-qr' and public.is_staff());

-- ============================================================
-- 3. Bookings: booking number, room hold, link to the request
-- ============================================================
alter table public.bookings add column if not exists booking_no text;
alter table public.bookings add column if not exists hold_until timestamptz;
alter table public.bookings add column if not exists request_id uuid;

create sequence if not exists public.booking_no_seq start 1;

-- "HM-0001", "HM-0002", ... one series for all devices.
create or replace function public.next_booking_no()
returns text language plpgsql security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'not allowed'; end if;
  return 'HM-' || lpad(nextval('public.booking_no_seq')::text, 4, '0');
end $$;
revoke all on function public.next_booking_no() from public, anon;
grant execute on function public.next_booking_no() to authenticated;

-- ============================================================
-- 4. Booking requests (the "Reserve booking" link)
-- ============================================================
create table if not exists public.booking_requests (
  id uuid primary key default gen_random_uuid(),
  token text not null unique check (length(token) >= 32),
  mobile text,
  hotel_name text,
  prefill jsonb not null default '{}'::jsonb,
  status text not null default 'pending'
    check (status in ('pending', 'submitted', 'offered', 'confirmed', 'expired', 'declined', 'cancelled')),
  opened_at timestamptz,
  first_input_at timestamptz,
  submitted_at timestamptz,
  data jsonb,
  -- Set by the desk: { room_nos, check_in, days, total, advance_due }
  offer jsonb,
  offered_at timestamptz,
  hold_until timestamptz,
  booking_id text,
  booking_no text,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  device text,
  source text
);
create index if not exists booking_requests_status_idx on public.booking_requests (status);
alter table public.booking_requests enable row level security;
drop policy if exists staff_all on public.booking_requests;
create policy staff_all on public.booking_requests for all to authenticated using (public.is_staff()) with check (public.is_staff());
revoke all on public.booking_requests from anon;
do $$ begin
  alter publication supabase_realtime add table public.booking_requests;
exception when duplicate_object then null; end $$;

-- Filling time: unopened link 3 days; 15 minutes after opening if nothing is
-- typed; 60 minutes after the first keystroke.
create or replace function public.booking_request_deadline(r public.booking_requests)
returns timestamptz language sql immutable as $$
  select case
    when r.first_input_at is not null then r.first_input_at + interval '60 minutes'
    when r.opened_at is not null then r.opened_at + interval '15 minutes'
    else r.created_at + interval '3 days'
  end
$$;

-- The default QR codes for the pay page.
create or replace function public.payment_qr_list()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'label', q.label, 'upi_id', q.upi_id, 'payee_name', q.payee_name,
           'image_path', q.image_path, 'is_default', q.is_default)
         order by q.is_default desc, q.sort_order, q.label), '[]'::jsonb)
    from public.payment_qrs q where q.deleted_at is null
$$;
revoke all on function public.payment_qr_list() from public, anon;

-- What the guest's page shows for a token: the form, the pay screen, or a state.
create or replace function public.booking_request_open(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.booking_requests;
begin
  select * into r from public.booking_requests where token = p_token for update;
  if not found then return jsonb_build_object('status', 'invalid'); end if;

  if r.status = 'pending' then
    if now() > public.booking_request_deadline(r) then
      update public.booking_requests set status = 'expired', updated_at = now() where id = r.id;
      return jsonb_build_object('status', 'expired');
    end if;
    if r.opened_at is null then
      update public.booking_requests set opened_at = now(), updated_at = now() where id = r.id returning * into r;
    end if;
    return jsonb_build_object('status', 'pending', 'hotel_name', r.hotel_name, 'prefill', r.prefill,
      'deadline', public.booking_request_deadline(r), 'now', now());
  end if;

  if r.status = 'offered' then
    if r.hold_until is not null and now() > r.hold_until then
      return jsonb_build_object('status', 'expired');
    end if;
    return jsonb_build_object('status', 'offered', 'hotel_name', r.hotel_name,
      'guest_name', r.data ->> 'guest_name', 'offer', r.offer, 'hold_until', r.hold_until,
      'qrs', public.payment_qr_list(), 'now', now());
  end if;

  if r.status = 'confirmed' then
    return jsonb_build_object('status', 'confirmed', 'hotel_name', r.hotel_name,
      'guest_name', r.data ->> 'guest_name', 'offer', r.offer, 'booking_no', r.booking_no);
  end if;

  return jsonb_build_object('status', r.status);
end $$;

create or replace function public.booking_request_touch(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.booking_requests;
begin
  select * into r from public.booking_requests where token = p_token for update;
  if not found or r.status <> 'pending' or r.opened_at is null or now() > public.booking_request_deadline(r) then
    return jsonb_build_object('status', coalesce(r.status, 'invalid'));
  end if;
  if r.first_input_at is null then
    update public.booking_requests set first_input_at = now(), updated_at = now() where id = r.id returning * into r;
  end if;
  return jsonb_build_object('status', 'pending', 'deadline', public.booking_request_deadline(r), 'now', now());
end $$;

-- Only these fields are kept, trimmed and capped. Never an Aadhaar number.
create or replace function public.booking_request_submit(p_token text, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r public.booking_requests;
  clean jsonb := '{}'::jsonb;
  k text;
  allowed text[] := array['guest_name','mobile','address','persons','check_in_date','check_in_time','nights',
                          'rooms_needed','beds_per_room','room_type','floor','notes'];
  required text[] := array['guest_name','mobile','address','persons','check_in_date','nights'];
begin
  select * into r from public.booking_requests where token = p_token for update;
  if not found then return jsonb_build_object('status', 'invalid'); end if;
  if r.status <> 'pending' then return jsonb_build_object('status', r.status); end if;
  if now() > public.booking_request_deadline(r) + interval '2 minutes' then
    update public.booking_requests set status = 'expired', updated_at = now() where id = r.id;
    return jsonb_build_object('status', 'expired');
  end if;
  foreach k in array allowed loop
    if p_data ? k and jsonb_typeof(p_data -> k) in ('string', 'number') then
      clean := clean || jsonb_build_object(k, left(btrim(p_data ->> k), case when k in ('address', 'notes') then 400 else 120 end));
    end if;
  end loop;
  foreach k in array required loop
    if coalesce(clean ->> k, '') = '' then
      return jsonb_build_object('status', 'pending', 'error', 'missing', 'field', k);
    end if;
  end loop;
  update public.booking_requests
     set status = 'submitted', submitted_at = now(), data = clean, updated_at = now()
   where id = r.id;
  return jsonb_build_object('status', 'submitted');
end $$;

revoke all on function public.booking_request_open(text), public.booking_request_touch(text), public.booking_request_submit(text, jsonb) from public;
grant execute on function public.booking_request_open(text), public.booking_request_touch(text), public.booking_request_submit(text, jsonb) to anon, authenticated;

-- ============================================================
-- 5. Monthly link limit counts guest forms and booking requests together
-- ============================================================
create or replace function public.guest_form_usage()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'used',
      (select count(*) from public.guest_forms
        where created_at >= (date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'))
      + (select count(*) from public.booking_requests
        where created_at >= (date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')),
    'limit', (select guest_form_monthly_limit from public.app_plan where id = 'default'),
    'plan', (select plan_name from public.app_plan where id = 'default'))
$$;

drop trigger if exists booking_requests_limit on public.booking_requests;
create trigger booking_requests_limit before insert on public.booking_requests
  for each row execute function public.guest_forms_enforce_limit();

-- ============================================================
-- 6. Holds: release rooms whose advance did not come in time (every 10 min)
-- ============================================================
create or replace function public.release_expired_holds()
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  update public.booking_requests r set status = 'expired', updated_at = now()
   where r.status = 'offered' and r.hold_until is not null and r.hold_until < now();
  with released as (
    update public.bookings
       set status        = 'CANCELLED',
           cancelled_at  = now(),
           cancel_reason = 'Advance not paid in time (hold released automatically)',
           updated_at    = now(),
           version       = coalesce(version, 0) + 1,
           source        = 'cloud',
           device        = 'cloud'
     where status = 'RESERVED' and hold_until is not null and hold_until < now()
    returning 1
  )
  select count(*)::integer into n from released;
  return n;
end $$;
revoke all on function public.release_expired_holds() from public, anon, authenticated;

do $$ begin
  perform cron.unschedule('release-expired-holds');
exception when others then null; end $$;
select cron.schedule('release-expired-holds', '*/10 * * * *', $$select public.release_expired_holds()$$);

-- Finished requests are removed after 60 days.
create or replace function public.tidy_booking_requests()
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  update public.booking_requests r set status = 'expired', updated_at = now()
   where r.status = 'pending' and now() > public.booking_request_deadline(r);
  delete from public.booking_requests
   where created_at < now() - interval '60 days' and status in ('confirmed', 'expired', 'declined', 'cancelled');
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.tidy_booking_requests() from public, anon, authenticated;
do $$ begin
  perform cron.unschedule('tidy-booking-requests');
exception when others then null; end $$;
select cron.schedule('tidy-booking-requests', '51 22 * * *', $$select public.tidy_booking_requests()$$);
