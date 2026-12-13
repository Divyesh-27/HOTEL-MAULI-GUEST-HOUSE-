-- 14 Dec 2026: Reserve booking v2, adults/children, desk ID photos, QR switch.
-- Additive only: new columns, a new settings table, new policies, and new
-- versions of functions. No existing row is changed or deleted.

-- 1. Adults and children on bookings. `persons` keeps the total for old apps.
alter table public.bookings add column if not exists adults integer;
alter table public.bookings add column if not exists children integer;

-- 2. Reserve link v2: the guest sends their details and ID photos; the desk
--    picks the dates, room, total and advance.
alter table public.booking_requests add column if not exists photo_paths text[] not null default '{}';
alter table public.booking_requests add column if not exists photos_archived_at timestamptz;

-- 3. One settings row the staff can change (QR on the guest form on/off).
create table if not exists public.app_settings (
  id text primary key default 'default',
  show_qr_on_guest_form boolean not null default true,
  updated_at timestamptz not null default now(),
  device text,
  source text
);
alter table public.app_settings enable row level security;
drop policy if exists staff_all on public.app_settings;
create policy staff_all on public.app_settings for all to authenticated using (public.is_staff()) with check (public.is_staff());
insert into public.app_settings (id) values ('default') on conflict (id) do nothing;

-- 4. Staff may upload ID photos taken at the desk (phone New booking).
drop policy if exists guest_id_staff_insert on storage.objects;
create policy guest_id_staff_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'guest-id-photos' and public.is_staff());

-- 5. Desk photo rows ('desk') and request photo rows ('request') in guest_forms
--    are not guest links, so they don't count towards the monthly limit.
create or replace function public.guest_form_usage()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'used', (select count(*) from public.guest_forms
              where created_at >= (date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')
                and coalesce(source, '') not in ('desk', 'request'))
          + (select count(*) from public.booking_requests where created_at >= (date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')),
    'limit', (select guest_form_monthly_limit from public.app_plan where id = 'default'),
    'plan', (select plan_name from public.app_plan where id = 'default'))
$$;

create or replace function public.guest_forms_enforce_limit()
returns trigger language plpgsql security definer set search_path = public as $$
declare u jsonb;
begin
  if TG_TABLE_NAME = 'guest_forms' and coalesce(new.source, '') in ('desk', 'request') then return new; end if;
  perform pg_advisory_xact_lock(hashtext('guest_forms_limit'));
  u := public.guest_form_usage();
  if (u ->> 'used')::int >= coalesce((u ->> 'limit')::int, 200) then
    raise exception 'guest_form_limit_reached: % of % guest forms used this month', u ->> 'used', u ->> 'limit'
      using errcode = 'P0001';
  end if;
  return new;
end $$;

-- 6. A guest may upload up to 3 photos into their own open form or request.
create or replace function public.guest_form_can_upload(p_folder text)
returns boolean language sql stable security definer set search_path = public, storage as $$
  select (
    exists (select 1 from public.guest_forms f
             where f.token = p_folder and f.status = 'pending' and f.opened_at is not null
               and now() <= public.guest_form_deadline(f))
    or exists (select 1 from public.booking_requests r
             where r.token = p_folder and r.status = 'pending' and r.opened_at is not null
               and now() <= public.booking_request_deadline(r))
  ) and (select count(*) from storage.objects o where o.bucket_id = 'guest-id-photos' and o.name like p_folder || '/%') < 3
$$;

-- 7. Guest check-in form also takes adults and children.
create or replace function public.guest_form_submit(p_token text, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = public, storage as $$
declare
  f public.guest_forms;
  clean jsonb := '{}'::jsonb;
  k text;
  allowed text[] := array['guest_name','mobile','address','persons','adults','children','other_persons','age','occupation',
                          'identity_proof_type','coming_from','going_to','car_no','car_model','customer_gstin'];
  photos text[];
begin
  select * into f from public.guest_forms where token = p_token for update;
  if not found then return jsonb_build_object('status', 'invalid'); end if;
  if f.status <> 'pending' then return jsonb_build_object('status', f.status); end if;
  if now() > public.guest_form_deadline(f) + interval '1 minute' then
    update public.guest_forms set status = 'expired', updated_at = now() where id = f.id;
    return jsonb_build_object('status', 'expired');
  end if;
  foreach k in array allowed loop
    if p_data ? k and jsonb_typeof(p_data -> k) in ('string', 'number') then
      clean := clean || jsonb_build_object(k, left(btrim(p_data ->> k), case when k = 'address' then 400 else 120 end));
    end if;
  end loop;
  if coalesce(clean ->> 'guest_name', '') = '' or coalesce(clean ->> 'mobile', '') = '' then
    return jsonb_build_object('status', 'pending', 'error', 'name_and_mobile_required');
  end if;
  select coalesce(array_agg(o.name order by o.created_at), '{}') into photos
    from storage.objects o where o.bucket_id = 'guest-id-photos' and o.name like f.token || '/%';
  update public.guest_forms
     set status = 'submitted', submitted_at = now(), data = clean, photo_paths = photos, updated_at = now()
   where id = f.id;
  return jsonb_build_object('status', 'submitted');
end $$;

-- 8. Reserve link v2: guest details (+ photos). Dates come from the desk.
create or replace function public.booking_request_submit(p_token text, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = public, storage as $$
declare
  r public.booking_requests; clean jsonb := '{}'::jsonb; k text; photos text[];
  allowed text[] := array['guest_name','mobile','address','persons','adults','children','other_persons','age','occupation',
                          'identity_proof_type','coming_from','going_to','car_no','car_model','customer_gstin',
                          'check_in_time','notes',
                          -- v1 fields, still accepted from an old page
                          'check_in_date','nights','rooms_needed','beds_per_room','room_type','floor'];
  required text[] := array['guest_name','mobile','address','adults'];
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
  -- An old page sends persons but not adults.
  if coalesce(clean ->> 'adults', '') = '' and coalesce(clean ->> 'persons', '') <> '' then
    clean := clean || jsonb_build_object('adults', clean ->> 'persons');
  end if;
  foreach k in array required loop
    if coalesce(clean ->> k, '') = '' then return jsonb_build_object('status', 'pending', 'error', 'missing', 'field', k); end if;
  end loop;
  select coalesce(array_agg(o.name order by o.created_at), '{}') into photos
    from storage.objects o where o.bucket_id = 'guest-id-photos' and o.name like r.token || '/%';
  update public.booking_requests
     set status = 'submitted', submitted_at = now(), data = clean, photo_paths = photos, updated_at = now()
   where id = r.id;
  return jsonb_build_object('status', 'submitted');
end $$;

-- 9. The pay page shows the QR codes only when the switch is on.
create or replace function public.booking_request_open(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.booking_requests; show_qr boolean;
begin
  select * into r from public.booking_requests where token = p_token for update;
  if not found then return jsonb_build_object('status', 'invalid'); end if;
  select coalesce((select s.show_qr_on_guest_form from public.app_settings s where s.id = 'default'), true) into show_qr;
  if r.status = 'pending' then
    if now() > public.booking_request_deadline(r) then
      update public.booking_requests set status = 'expired', updated_at = now() where id = r.id;
      return jsonb_build_object('status', 'expired');
    end if;
    if r.opened_at is null then
      update public.booking_requests set opened_at = now(), updated_at = now() where id = r.id returning * into r;
    end if;
    return jsonb_build_object('status', 'pending', 'hotel_name', r.hotel_name, 'prefill', r.prefill,
      'deadline', public.booking_request_deadline(r), 'now', now(), 'version', 2);
  end if;
  if r.status = 'offered' then
    if r.hold_until is not null and now() > r.hold_until then return jsonb_build_object('status', 'expired'); end if;
    return jsonb_build_object('status', 'offered', 'hotel_name', r.hotel_name, 'guest_name', r.data ->> 'guest_name',
      'offer', r.offer, 'hold_until', r.hold_until, 'show_qr', show_qr,
      'qrs', case when show_qr then public.payment_qr_list() else '[]'::jsonb end, 'now', now());
  end if;
  if r.status = 'confirmed' then
    return jsonb_build_object('status', 'confirmed', 'hotel_name', r.hotel_name, 'guest_name', r.data ->> 'guest_name',
      'offer', r.offer, 'booking_no', r.booking_no);
  end if;
  return jsonb_build_object('status', r.status);
end $$;
