-- 20 Dec 2026: Purchase (stock items, purchase bills, stock in/out), copied
-- from Mauli Bhoj's Inventory tab. Shared by the PC and the phone.
-- Current stock = opening_quantity + sum(in) - sum(out) of the item's moves,
-- so two devices never overwrite each other's count. Rows are never deleted:
-- "delete" sets deleted_at. Additive only.

create table if not exists public.purchase_items (
  id uuid primary key default gen_random_uuid(),
  item_name text not null,
  category text not null default '',
  unit text not null default '',
  opening_quantity numeric not null default 0,
  min_quantity numeric not null default 0,
  purchase_price numeric not null default 0,
  supplier text not null default '',
  notes text not null default '',
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  source text,
  device text
);

create table if not exists public.purchase_bills (
  id uuid primary key default gen_random_uuid(),
  bill_number text not null default '',
  vendor text not null,
  bill_date date not null,
  invoice_amount numeric not null default 0,
  gst_amount numeric not null default 0,
  total_amount numeric not null default 0,
  payment_status text not null default 'Paid' check (payment_status in ('Paid', 'Unpaid', 'Partial')),
  notes text not null default '',
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  source text,
  device text
);
create index if not exists purchase_bills_date_idx on public.purchase_bills (bill_date desc);

create table if not exists public.purchase_stock_moves (
  id uuid primary key default gen_random_uuid(),
  move_date date not null,
  item_id uuid not null references public.purchase_items (id),
  item_name text not null default '',
  quantity_added numeric not null default 0 check (quantity_added >= 0),
  quantity_removed numeric not null default 0 check (quantity_removed >= 0),
  reason text not null default '',
  user_name text not null default '',
  remarks text not null default '',
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  source text,
  device text
);
create index if not exists purchase_stock_moves_item_idx on public.purchase_stock_moves (item_id);

do $$
declare t text;
begin
  foreach t in array array['purchase_items', 'purchase_bills', 'purchase_stock_moves'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists staff_all on public.%I', t);
    execute format('create policy staff_all on public.%I for all to authenticated using (public.is_staff()) with check (public.is_staff())', t);
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;
