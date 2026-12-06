-- Harden public.support_inquiries RLS policies, table privileges, row ID
-- generation, and image path integrity.
--
-- 1. Drop the permissive public INSERT policy ("Everyone can insert") because
--    all application writes go through server routes (/api/reports and
--    /api/v1/inquiries) using the service_role admin client.
-- 2. Drop the broken policy "Allow Tuturuuu emails to have full access on
--    inquiries" (which matched auth.uid()::text against '@tuturuuu.com' and
--    always evaluated to false).
-- 3. Revoke TRUNCATE, TRIGGER, REFERENCES, INSERT, UPDATE, and DELETE from
--    anon and authenticated so clients cannot write, mutate, or remove rows
--    directly through PostgREST.
-- 4. Install a single change-only BEFORE INSERT OR UPDATE trigger
--    (private.enforce_support_inquiry_write_invariants) with no CHECK
--    constraint and no VALIDATE CONSTRAINT:
--    - On INSERT when current_user <> 'service_role', force
--      NEW.id := pg_catalog.gen_random_uuid() BEFORE validating images, so
--      caller-chosen IDs cannot be paired with ${id}/ image paths even if a
--      client insert grant or policy is later reintroduced.
--      Operational note: this id-forcing branch also fires for owner/postgres
--      backfills and data-only restores (rewriting NEW.id and orphaning
--      ${id}/ media); a full pg_restore is unaffected.
--    - Validate NEW.images only when TG_OP = 'INSERT' OR
--      NEW.images IS DISTINCT FROM OLD.images, raising SQLSTATE 23514 on
--      invalid entries. Because unrelated updates do not re-check unchanged
--      images, pre-existing legacy rows never block staff is_read/is_resolved
--      updates or users.id ON UPDATE CASCADE rekeys, while every new insert
--      and every images mutation is enforced immediately.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

DROP POLICY IF EXISTS "Everyone can insert" ON public.support_inquiries;
DROP POLICY IF EXISTS "Allow Tuturuuu emails to have full access on inquiries" ON public.support_inquiries;

REVOKE TRUNCATE, TRIGGER, REFERENCES, INSERT, UPDATE, DELETE
  ON TABLE public.support_inquiries
  FROM anon, authenticated;

CREATE SCHEMA IF NOT EXISTS private;

-- tuturuuu: no-grant(trigger)
CREATE OR REPLACE FUNCTION private.enforce_support_inquiry_write_invariants()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  entry text;
BEGIN
  -- Force fresh generated IDs for non-service_role inserts first so image
  -- scope validation always evaluates against the final NEW.id.
  IF TG_OP = 'INSERT' AND current_user <> 'service_role' THEN
    NEW.id := pg_catalog.gen_random_uuid();
  END IF;

  -- Validate images only on INSERT or when NEW.images changes, keeping
  -- unrelated updates (is_read/is_resolved, users.id ON UPDATE CASCADE) safe
  -- on any pre-existing legacy rows.
  IF TG_OP = 'INSERT' OR NEW.images IS DISTINCT FROM OLD.images THEN
    IF NEW.images IS NOT NULL
      AND COALESCE(pg_catalog.cardinality(NEW.images), 0) > 0
    THEN
      IF pg_catalog.array_ndims(NEW.images) <> 1 THEN
        RAISE EXCEPTION 'Invalid support inquiry images array dimensions'
          USING ERRCODE = '23514';
      END IF;

      FOREACH entry IN ARRAY NEW.images LOOP
        IF entry IS NULL OR pg_catalog.length(entry) = 0 THEN
          RAISE EXCEPTION 'Invalid support inquiry image path'
            USING ERRCODE = '23514';
        END IF;

        -- Reject control characters and leading/trailing whitespace padding.
        IF entry ~ '[[:cntrl:]]' OR entry <> pg_catalog.btrim(entry) THEN
          RAISE EXCEPTION 'Invalid support inquiry image path'
            USING ERRCODE = '23514';
        END IF;

        -- Reject edge/repeated slashes, traversal tokens, backslashes, percent
        -- encodings, query/fragment delimiters, and URL schemes.
        IF pg_catalog.left(entry, 1) = '/'
          OR pg_catalog.right(entry, 1) = '/'
          OR pg_catalog.strpos(entry, '..') > 0
          OR pg_catalog.strpos(entry, pg_catalog.chr(92)) > 0
          OR pg_catalog.strpos(entry, '%') > 0
          OR pg_catalog.strpos(entry, '//') > 0
          OR pg_catalog.strpos(entry, '?') > 0
          OR pg_catalog.strpos(entry, '#') > 0
          OR entry ~* '^[a-z][a-z0-9+.-]*:'
        THEN
          RAISE EXCEPTION 'Invalid support inquiry image path'
            USING ERRCODE = '23514';
        END IF;

        -- Bare legacy single-segment filename (no slash): length-bounded, not '.'.
        IF pg_catalog.strpos(entry, '/') = 0 THEN
          IF entry = '.' OR pg_catalog.length(entry) > 255 THEN
            RAISE EXCEPTION 'Invalid support inquiry image path'
              USING ERRCODE = '23514';
          END IF;
          CONTINUE;
        END IF;

        -- Reject '.' path segments in slash-containing paths.
        IF '.' = ANY(pg_catalog.string_to_array(entry, '/')) THEN
          RAISE EXCEPTION 'Invalid support inquiry image path'
            USING ERRCODE = '23514';
        END IF;

        -- Slash-containing paths must start with ${creator_id}/ or ${id}/.
        IF NOT (
          (
            NEW.creator_id IS NOT NULL
            AND pg_catalog.starts_with(entry, NEW.creator_id::text || '/')
          )
          OR (
            NEW.id IS NOT NULL
            AND pg_catalog.starts_with(entry, NEW.id::text || '/')
          )
        ) THEN
          RAISE EXCEPTION 'Support inquiry image path outside owned scope'
            USING ERRCODE = '23514';
        END IF;
      END LOOP;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.enforce_support_inquiry_write_invariants()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_support_inquiries_enforce_write_invariants
  ON public.support_inquiries;
CREATE TRIGGER trg_support_inquiries_enforce_write_invariants
  BEFORE INSERT OR UPDATE ON public.support_inquiries
  FOR EACH ROW
  EXECUTE FUNCTION private.enforce_support_inquiry_write_invariants();

commit;
