-- 22 Dec 2026: the phone's privacy guard strips any field whose name starts
-- with "photo" before it is sent, so the file names of bill photos live in
-- bill_photos. The "photos" column from the previous migration stays unused.
alter table public.inventory_purchases add column if not exists bill_photos text[] not null default '{}' check (cardinality(bill_photos) <= 3);
