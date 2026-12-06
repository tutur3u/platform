-- Harden public.support_inquiries RLS policies, table privileges, row ID
-- generation, and image path integrity.
--
-- 1. Drop the permissive public INSERT policy ("Everyone can insert") because
--    all application writes go through server routes (/api/reports and
--    /api/v1/inquiries) using the service_role admin client.
-- 2. Drop the broken policy "Allow Tuturuuu emails to have full access on
--    inquiries" (which matched auth.uid()::text against '@tuturuuu.com' and
--    always evaluated to false).
-- 3. Revoke TRUNCATE, TRIGGER, REFERENCES, INSERT, and UPDATE from anon and
--    authenticated so clients cannot write or mutate id, creator_id, or images
--    directly through PostgREST.
-- 4. Add a BEFORE INSERT trigger that forces NEW.id := gen_random_uuid()
--    whenever current_user is not service_role, preventing caller-chosen IDs
--    even if a client insert grant or policy is later reintroduced.
-- 5. Add a NOT VALID CHECK constraint backed by an IMMUTABLE validator so every
--    new/updated images entry is either a safe bare legacy single-segment
--    filename (<= 255 chars, signed exclusively under ${id}/${name}) or a safe
--    path prefixed with ${creator_id}/ or ${id}/. Legacy bare single-segment
--    names are permitted so a subsequent
--    ALTER TABLE public.support_inquiries VALIDATE CONSTRAINT
--    chk_support_inquiries_images_scope passes without rewriting the 114
--    existing legacy rows.

SET lock_timeout = '5s';

DROP POLICY IF EXISTS "Everyone can insert" ON public.support_inquiries;
DROP POLICY IF EXISTS "Allow Tuturuuu emails to have full access on inquiries" ON public.support_inquiries;

REVOKE TRUNCATE, TRIGGER, REFERENCES, INSERT, UPDATE ON TABLE public.support_inquiries FROM anon, authenticated;

CREATE SCHEMA IF NOT EXISTS private;

-- tuturuuu: no-grant(trigger)
CREATE OR REPLACE FUNCTION private.force_support_inquiry_generated_id()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF current_user <> 'service_role' THEN
    NEW.id := pg_catalog.gen_random_uuid();
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.force_support_inquiry_generated_id() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_support_inquiries_force_generated_id ON public.support_inquiries;
CREATE TRIGGER trg_support_inquiries_force_generated_id
  BEFORE INSERT ON public.support_inquiries
  FOR EACH ROW
  EXECUTE FUNCTION private.force_support_inquiry_generated_id();

CREATE OR REPLACE FUNCTION public.support_inquiry_images_valid(
  p_id uuid,
  p_creator_id uuid,
  p_images text[]
)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  entry text;
BEGIN
  IF p_images IS NULL OR COALESCE(cardinality(p_images), 0) = 0 THEN
    RETURN true;
  END IF;

  IF array_ndims(p_images) <> 1 THEN
    RETURN false;
  END IF;

  FOREACH entry IN ARRAY p_images LOOP
    IF entry IS NULL OR length(entry) = 0 THEN
      RETURN false;
    END IF;

    -- Reject control characters and leading/trailing whitespace padding.
    IF entry ~ '[[:cntrl:]]' OR entry <> btrim(entry) THEN
      RETURN false;
    END IF;

    -- Reject edge/repeated slashes, traversal tokens, backslashes, percent
    -- encodings, query/fragment delimiters, and URL schemes.
    IF left(entry, 1) = '/'
      OR right(entry, 1) = '/'
      OR position('..' IN entry) > 0
      OR position(chr(92) IN entry) > 0
      OR position('%' IN entry) > 0
      OR position('//' IN entry) > 0
      OR position('?' IN entry) > 0
      OR position('#' IN entry) > 0
      OR entry ~* '^[a-z][a-z0-9+.-]*:'
    THEN
      RETURN false;
    END IF;

    -- Bare legacy single-segment filename (no slash): length-bounded, not '.'.
    IF position('/' IN entry) = 0 THEN
      IF entry = '.' OR length(entry) > 255 THEN
        RETURN false;
      END IF;
      CONTINUE;
    END IF;

    -- Reject '.' path segments in slash-containing paths.
    IF '.' = ANY(string_to_array(entry, '/')) THEN
      RETURN false;
    END IF;

    -- Slash-containing paths must start with ${creator_id}/ or ${id}/.
    IF NOT (
      (p_creator_id IS NOT NULL AND starts_with(entry, p_creator_id::text || '/'))
      OR (p_id IS NOT NULL AND starts_with(entry, p_id::text || '/'))
    ) THEN
      RETURN false;
    END IF;
  END LOOP;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.support_inquiry_images_valid(uuid, uuid, text[]) FROM PUBLIC, anon, authenticated;
-- tuturuuu: reviewed(function-grant): public.support_inquiry_images_valid(uuid,uuid,text[]) review=support-inquiry-media-scope-check
GRANT EXECUTE ON FUNCTION public.support_inquiry_images_valid(uuid, uuid, text[]) TO authenticated, service_role;

ALTER TABLE public.support_inquiries
  DROP CONSTRAINT IF EXISTS chk_support_inquiries_images_scope;

ALTER TABLE public.support_inquiries
  ADD CONSTRAINT chk_support_inquiries_images_scope
  CHECK (public.support_inquiry_images_valid(id, creator_id, images))
  NOT VALID;
