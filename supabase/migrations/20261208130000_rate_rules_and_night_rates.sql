-- Rate periods and weekend pricing (8 Dec 2026). Applied through the Supabase
-- MCP as migration "rate_rules_and_night_rates". Additive only.
-- kind 'weekend': Saturday and Sunday nights use mode_id.
-- kind 'period' : nights from start_date to end_date (inclusive) use mode_id.
-- A period beats the weekend rule. deleted_at hides a rule on every device.
create table if not exists public.rate_rules (
  id text primary key,
  kind text not null check (kind in ('weekend', 'period')),
  name text,
  mode_id text not null,
  start_date date,
  end_date date,
  is_active boolean not null default true,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  device text,
  source text,
  check (kind = 'weekend' or (start_date is not null and end_date is not null and end_date >= start_date))
);
alter table public.rate_rules enable row level security;
drop policy if exists staff_all on public.rate_rules;
create policy staff_all on public.rate_rules for all to authenticated using (public.is_staff()) with check (public.is_staff());
revoke all on public.rate_rules from anon;
alter publication supabase_realtime add table public.rate_rules;

-- Per-night prices locked into a booking: { "YYYY-MM-DD": { "<room>": rate } }
-- only for nights whose price differs from room_rates.
alter table public.bookings add column if not exists room_night_rates jsonb;
