-- Guest self-registration by link (8 Dec 2026). Applied to the live project
-- through the Supabase MCP as migration "guest_forms". Additive only.
-- The desk makes a form for a booking; the guest opens <page>#t=<token> and
-- fills it. Guests reach this table only through the security-definer
-- functions below; they can never read or list it.

create table if not exists public.guest_forms (
  id uuid primary key default gen_random_uuid(),
  token text not null unique check (length(token) >= 32),
  booking_id text not null,
  hotel_name text,
  room_nos text[] not null default '{}',
  check_in text,
  days numeric,
  prefill jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'submitted', 'applied', 'expired', 'revoked')),
  opened_at timestamptz,
  first_input_at timestamptz,
  submitted_at timestamptz,
  applied_at timestamptz,
  data jsonb,
  photo_paths text[] not null default '{}',
  photos_archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  device text,
  source text
);
create index if not exists guest_forms_booking_idx on public.guest_forms (booking_id);
alter table public.guest_forms enable row level security;
drop policy if exists staff_all on public.guest_forms;
create policy staff_all on public.guest_forms for all to authenticated using (public.is_staff()) with check (public.is_staff());
revoke all on public.guest_forms from anon;

-- 5 minutes after opening if nothing is typed, 30 minutes after the first
-- keystroke, unopened links after 24 hours.
create or replace function public.guest_form_deadline(f public.guest_forms)
returns timestamptz language sql immutable as $$
  select case
    when f.first_input_at is not null then f.first_input_at + interval '30 minutes'
    when f.opened_at is not null then f.opened_at + interval '5 minutes'
    else f.created_at + interval '24 hours'
  end
$$;

create or replace function public.guest_form_open(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare f public.guest_forms;
begin
  select * into f from public.guest_forms where token = p_token for update;
  if not found then return jsonb_build_object('status', 'invalid'); end if;
  if f.status = 'pending' and now() > public.guest_form_deadline(f) then
    update public.guest_forms set status = 'expired', updated_at = now() where id = f.id;
    return jsonb_build_object('status', 'expired');
  end if;
  if f.status <> 'pending' then return jsonb_build_object('status', f.status); end if;
  if f.opened_at is null then
    update public.guest_forms set opened_at = now(), updated_at = now() where id = f.id returning * into f;
  end if;
  return jsonb_build_object(
    'status', 'pending', 'hotel_name', f.hotel_name, 'room_nos', to_jsonb(f.room_nos),
    'check_in', f.check_in, 'days', f.days, 'prefill', f.prefill,
    'deadline', public.guest_form_deadline(f), 'now', now());
end $$;

create or replace function public.guest_form_touch(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare f public.guest_forms;
begin
  select * into f from public.guest_forms where token = p_token for update;
  if not found or f.status <> 'pending' or f.opened_at is null or now() > public.guest_form_deadline(f) then
    return jsonb_build_object('status', coalesce(f.status, 'invalid'));
  end if;
  if f.first_input_at is null then
    update public.guest_forms set first_input_at = now(), updated_at = now() where id = f.id returning * into f;
  end if;
  return jsonb_build_object('status', 'pending', 'deadline', public.guest_form_deadline(f), 'now', now());
end $$;

-- Only whitelisted fields are kept, trimmed and capped. Never an Aadhaar number.
create or replace function public.guest_form_submit(p_token text, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = public, storage as $$
declare
  f public.guest_forms;
  clean jsonb := '{}'::jsonb;
  k text;
  allowed text[] := array['guest_name','mobile','address','persons','other_persons','age','occupation',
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

revoke all on function public.guest_form_open(text), public.guest_form_touch(text), public.guest_form_submit(text, jsonb) from public;
grant execute on function public.guest_form_open(text), public.guest_form_touch(text), public.guest_form_submit(text, jsonb) to anon, authenticated;

-- ID photos: private bucket, images up to 4 MB, at most 3 per form. A guest
-- may upload (never read) into its own token folder while the form is open.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('guest-id-photos', 'guest-id-photos', false, 4194304, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = 4194304, allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

create or replace function public.guest_form_can_upload(p_folder text)
returns boolean language sql security definer stable set search_path = public, storage as $$
  select exists (
    select 1 from public.guest_forms f
     where f.token = p_folder and f.status = 'pending' and f.opened_at is not null
       and now() <= public.guest_form_deadline(f)
  ) and (select count(*) from storage.objects o where o.bucket_id = 'guest-id-photos' and o.name like p_folder || '/%') < 3
$$;
revoke all on function public.guest_form_can_upload(text) from public;
grant execute on function public.guest_form_can_upload(text) to anon, authenticated;

drop policy if exists guest_id_upload on storage.objects;
create policy guest_id_upload on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'guest-id-photos' and public.guest_form_can_upload((storage.foldername(name))[1]));
drop policy if exists guest_id_staff_read on storage.objects;
create policy guest_id_staff_read on storage.objects for select to authenticated
  using (bucket_id = 'guest-id-photos' and public.is_staff());
drop policy if exists guest_id_staff_delete on storage.objects;
create policy guest_id_staff_delete on storage.objects for delete to authenticated
  using (bucket_id = 'guest-id-photos' and public.is_staff());

-- Daily 03:59 IST: expire overdue forms; drop finished forms after 30 days
-- once their photos are archived on the lodge PC.
create or replace function public.tidy_guest_forms()
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  update public.guest_forms f set status = 'expired', updated_at = now()
   where f.status = 'pending' and now() > public.guest_form_deadline(f);
  delete from public.guest_forms
   where created_at < now() - interval '30 days'
     and status in ('applied', 'expired', 'revoked')
     and (photos_archived_at is not null or cardinality(photo_paths) = 0);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.tidy_guest_forms() from public, anon, authenticated;
select cron.schedule('tidy-guest-forms', '29 22 * * *', $$select public.tidy_guest_forms()$$);

alter publication supabase_realtime add table public.guest_forms;
