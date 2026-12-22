-- 22 Dec 2026: Inventory the same as Mauli Bhoj's: purchase bills with up to 3
-- photos, and vendors (no gas). Shared by the PC and the phone. "Delete" sets
-- deleted_at. The 20 Dec stock tables stay as they are (empty, unused).
-- Bill photos go through the private 'purchase-photos' folder; the lodge PC
-- keeps the original and clears the cloud copy. Additive only.

create table if not exists public.inventory_purchases (
  id uuid primary key,
  bill_date date not null,
  amount numeric not null default 0 check (amount >= 0),
  shop text not null default '',
  payment_mode text not null default 'Cash' check (payment_mode in ('Cash', 'Online')),
  note text not null default '',
  photos text[] not null default '{}' check (cardinality(photos) <= 3),
  due boolean not null default false,
  paid_on date,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  source text,
  device text
);
create index if not exists inventory_purchases_date_idx on public.inventory_purchases (bill_date desc);

create table if not exists public.inventory_vendors (
  id uuid primary key,
  name text not null,
  phone text not null default '',
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  source text,
  device text
);

alter table public.inventory_purchases enable row level security;
alter table public.inventory_vendors enable row level security;
create policy staff_all on public.inventory_purchases for all to authenticated using (public.is_staff()) with check (public.is_staff());
create policy staff_all on public.inventory_vendors for all to authenticated using (public.is_staff()) with check (public.is_staff());
alter publication supabase_realtime add table public.inventory_purchases, public.inventory_vendors;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('purchase-photos', 'purchase-photos', false, 3145728, array['image/jpeg'])
on conflict (id) do nothing;
create policy purchase_photos_staff_all on storage.objects for all to authenticated
  using (bucket_id = 'purchase-photos' and public.is_staff())
  with check (bucket_id = 'purchase-photos' and public.is_staff());
