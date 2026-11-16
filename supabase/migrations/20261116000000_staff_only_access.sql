-- ============================================================
-- Staff-only access for EVERY synced table and storage bucket.
--
-- After this migration:
--   * anon has no privileges on any synced table or guest-media bucket.
--   * A signed-in user gets access only if they are in public.staff_allowlist
--     (matched by auth user id, or by the e-mail in their JWT).
--   * Every "TEMP sync access" / "Allow public ..." policy is dropped.
--   * Both guest-media buckets are private (signed URLs only).
--   * Tables created later in public do not get anon privileges by default,
--     so new migrations only need the staff policy.
--
-- Desktop and phone must sign in with a Supabase Auth user that is in the
-- allowlist BEFORE this is applied, or their sync stops (local data is
-- untouched; only the cloud copy stops updating). Safe to re-run.
-- ============================================================

-- ---------- 1. Staff allowlist ----------
CREATE TABLE IF NOT EXISTS public.staff_allowlist (
    email       TEXT PRIMARY KEY CHECK (email = lower(email)),
    user_id     UUID UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
    note        TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.staff_allowlist ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.staff_allowlist FROM anon, authenticated;
-- Only the SQL editor / service role can read or change the allowlist.

-- Link the auth user id the first time an allow-listed e-mail signs in.
-- (SECURITY DEFINER so the signed-in user can update a row they cannot see.)
CREATE OR REPLACE FUNCTION public.is_staff()
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    uid   UUID := auth.uid();
    mail  TEXT := lower(coalesce(auth.jwt() ->> 'email', ''));
BEGIN
    IF uid IS NULL THEN
        RETURN FALSE;
    END IF;
    RETURN EXISTS (
        SELECT 1 FROM public.staff_allowlist s
        WHERE s.user_id = uid
           OR (s.email = mail AND mail <> '')
    );
END;
$$;

REVOKE ALL ON FUNCTION public.is_staff() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_staff() TO authenticated;

-- Called by the apps right after sign-in: records the auth user id on the
-- allowlist row for this e-mail, and returns whether the caller is staff.
CREATE OR REPLACE FUNCTION public.claim_staff_seat()
RETURNS BOOLEAN
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    uid   UUID := auth.uid();
    mail  TEXT := lower(coalesce(auth.jwt() ->> 'email', ''));
BEGIN
    IF uid IS NULL OR mail = '' THEN
        RETURN FALSE;
    END IF;
    UPDATE public.staff_allowlist
       SET user_id = uid
     WHERE email = mail AND (user_id IS NULL OR user_id = uid);
    RETURN public.is_staff();
END;
$$;

REVOKE ALL ON FUNCTION public.claim_staff_seat() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_staff_seat() TO authenticated;

-- ---------- 2. Lock every synced table ----------
DO $$
DECLARE
    t   TEXT;
    pol RECORD;
    synced_tables TEXT[] := ARRAY[
        'bookings', 'rooms', 'room_statuses', 'room_categories', 'room_bed_types',
        'room_holds', 'invoice_settings', 'staff', 'staff_logs',
        'app_users', 'app_roles', 'rate_modes', 'room_mode_rates'
    ];
BEGIN
    FOREACH t IN ARRAY synced_tables LOOP
        IF to_regclass(format('public.%I', t)) IS NULL THEN
            RAISE NOTICE 'Skipping public.%: table does not exist', t;
            CONTINUE;
        END IF;

        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);

        -- anon: nothing at all, whatever policies say.
        EXECUTE format('REVOKE ALL ON public.%I FROM anon', t);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', t);

        -- Drop every existing policy (TEMP sync access, Allow public ..., etc.).
        FOR pol IN
            SELECT policyname FROM pg_policies
            WHERE schemaname = 'public' AND tablename = t
        LOOP
            EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, t);
        END LOOP;

        -- Staff may do everything (permissive) ...
        EXECUTE format(
            'CREATE POLICY %I ON public.%I AS PERMISSIVE FOR ALL TO authenticated '
            'USING (public.is_staff()) WITH CHECK (public.is_staff())',
            'staff_all', t);

        -- ... and nobody else may do anything, even if a permissive policy is
        -- added later by mistake (restrictive policies are ANDed).
        EXECUTE format(
            'CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
            'USING (public.is_staff()) WITH CHECK (public.is_staff())',
            'staff_only', t);
    END LOOP;
END $$;

-- Tables created from now on in public get no anon privileges by default.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon;
DO $$
BEGIN
    -- Supabase also sets defaults for these owner roles; clear anon there too.
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN
        EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_admin') THEN
        EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public REVOKE ALL ON TABLES FROM anon';
    END IF;
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'Could not change default privileges for owner roles; new tables must revoke anon explicitly.';
END $$;

-- ---------- 3. Storage: guest media is private and staff-only ----------
UPDATE storage.buckets
   SET public = false
 WHERE id IN ('identity-proofs', 'digital-signatures');

DROP POLICY IF EXISTS "TEMP guest media sync access" ON storage.objects;

-- storage.objects is shared by all buckets, so access is narrowed per bucket.
DROP POLICY IF EXISTS "Guest media: anon denied" ON storage.objects;
CREATE POLICY "Guest media: anon denied"
    ON storage.objects AS RESTRICTIVE FOR ALL TO anon
    USING (bucket_id NOT IN ('identity-proofs', 'digital-signatures'))
    WITH CHECK (bucket_id NOT IN ('identity-proofs', 'digital-signatures'));

DROP POLICY IF EXISTS "Guest media: staff only (restrictive)" ON storage.objects;
CREATE POLICY "Guest media: staff only (restrictive)"
    ON storage.objects AS RESTRICTIVE FOR ALL TO authenticated
    USING (bucket_id NOT IN ('identity-proofs', 'digital-signatures') OR public.is_staff())
    WITH CHECK (bucket_id NOT IN ('identity-proofs', 'digital-signatures') OR public.is_staff());

DROP POLICY IF EXISTS "Guest media: staff full access" ON storage.objects;
CREATE POLICY "Guest media: staff full access"
    ON storage.objects AS PERMISSIVE FOR ALL TO authenticated
    USING (bucket_id IN ('identity-proofs', 'digital-signatures') AND public.is_staff())
    WITH CHECK (bucket_id IN ('identity-proofs', 'digital-signatures') AND public.is_staff());

-- ---------- 4. Allow the owner's account (run by hand, once) ----------
-- Replace the e-mail with the address you use to sign in on desktop and phone.
-- The auth user is created in Authentication > Users (Add user, auto-confirm).
--
-- INSERT INTO public.staff_allowlist (email, note)
-- VALUES ('owner@example.com', 'owner')
-- ON CONFLICT (email) DO NOTHING;
