-- 18 Dec 2026: print from a phone on the lodge PC's printer (like Mauli Bhoj).
-- The phone uploads the PDF to the private shared-docs folder and adds a row;
-- the PC marked "prints for the phones" prints it and writes back the result.
-- Additive only.
create table if not exists public.print_jobs (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('bill', 'advance', 'salary_slip', 'other')),
  title text not null default '',
  pdf_path text not null,
  copies integer not null default 1 check (copies between 1 and 5),
  requested_by text,
  device text,
  status text not null default 'waiting' check (status in ('waiting', 'printing', 'printed', 'failed', 'cancelled')),
  error text,
  printer text,
  printed_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  printed_at timestamptz
);
create index if not exists print_jobs_waiting_idx on public.print_jobs (status, created_at);
alter table public.print_jobs enable row level security;
drop policy if exists staff_all on public.print_jobs;
create policy staff_all on public.print_jobs for all to authenticated using (public.is_staff()) with check (public.is_staff());
do $$ begin
  alter publication supabase_realtime add table public.print_jobs;
exception when duplicate_object then null; end $$;

-- Old rows go after 3 days (the PDFs are deleted by the PC once printed, and by the phones' daily tidy).
create or replace function public.tidy_print_jobs()
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  delete from public.print_jobs where created_at < now() - interval '3 days';
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.tidy_print_jobs() from public, anon, authenticated;
do $$ begin
  perform cron.unschedule('tidy-print-jobs');
exception when others then null; end $$;
select cron.schedule('tidy-print-jobs', '37 22 * * *', 'select public.tidy_print_jobs()');
