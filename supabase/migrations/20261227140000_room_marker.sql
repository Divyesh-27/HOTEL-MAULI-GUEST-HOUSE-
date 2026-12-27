-- 27 Dec 2026: Room Marker, a marking board beside the room cards. Its marks
-- are separate from bookings: nothing else reads them. Also which room cards
-- to show (normal, marker or both), the same on every device. Additive only.
create table if not exists public.room_marks (
  id uuid primary key,
  room_no text not null,
  start_date date not null,
  days integer not null default 1 check (days between 1 and 90),
  mark text not null check (mark in ('Reserved', 'Occupied')),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  source text,
  device text
);
create index if not exists room_marks_start_idx on public.room_marks (start_date);
alter table public.room_marks enable row level security;
create policy staff_all on public.room_marks for all to authenticated using (public.is_staff()) with check (public.is_staff());
alter publication supabase_realtime add table public.room_marks;
alter table public.app_settings add column if not exists room_card_view text not null default 'both' check (room_card_view in ('normal', 'marker', 'both'));
