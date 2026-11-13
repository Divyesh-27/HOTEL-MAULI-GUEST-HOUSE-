-- BACKEND_CONTRACT.md § 3: rate_modes and room_mode_rates tables.
-- The phone needs these to show the active rate on a room and to lock
-- rates into its bookings.  Additive only.

CREATE TABLE IF NOT EXISTS public.rate_modes (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    is_active   BOOLEAN NOT NULL DEFAULT false,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ,
    version     INTEGER,
    device      TEXT,
    source      TEXT
);

CREATE TABLE IF NOT EXISTS public.room_mode_rates (
    id          TEXT PRIMARY KEY,
    mode_id     TEXT NOT NULL REFERENCES public.rate_modes(id) ON DELETE CASCADE,
    room_no     TEXT NOT NULL,
    rate        NUMERIC NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ,
    version     INTEGER,
    device      TEXT,
    source      TEXT,
    UNIQUE (mode_id, room_no)
);

-- RLS + temporary open access (matches the pattern in 20261111)
ALTER TABLE public.rate_modes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.room_mode_rates ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.rate_modes TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.room_mode_rates TO anon, authenticated;

DROP POLICY IF EXISTS "TEMP sync access" ON public.rate_modes;
CREATE POLICY "TEMP sync access" ON public.rate_modes
    FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "TEMP sync access" ON public.room_mode_rates;
CREATE POLICY "TEMP sync access" ON public.room_mode_rates
    FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- Realtime
DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['rate_modes', 'room_mode_rates'] LOOP
        IF NOT EXISTS (
            SELECT 1 FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t
        ) THEN
            EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
        END IF;
    END LOOP;
END $$;
