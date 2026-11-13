-- BACKEND_CONTRACT.md § 2.1: columns the phone writes on every booking.
-- Additive only — no column drops, no data changes.

ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS bill_prefix           TEXT;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS rate_mode_name        TEXT;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS id_pending            BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS id_photo_uploaded_at  TIMESTAMPTZ;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS cancelled_at         TIMESTAMPTZ;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS cancel_reason        TEXT;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS created_by           TEXT;
