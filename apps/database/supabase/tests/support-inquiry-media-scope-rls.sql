BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions, pg_catalog;

SELECT extensions.plan(47);

-- Self-contained test fixture users (works on both minimal PGlite and full Supabase schemas)
DO $seed_auth$
BEGIN
  IF pg_catalog.to_regclass('auth.users') IS NOT NULL THEN
    IF coalesce(nullif(current_setting('role'), 'none'), session_user::text)
         NOT IN ('postgres', 'supabase_auth_admin')
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_auth_admin')
       AND pg_has_role(session_user, 'supabase_auth_admin', 'SET')
    THEN
      PERFORM set_config('role', 'supabase_auth_admin', true);
    END IF;
    INSERT INTO auth.users (id) VALUES
      ('00000000-0000-4000-8000-000000007001'),
      ('00000000-0000-4000-8000-000000007002'),
      ('00000000-0000-4000-8000-000000007003')
    ON CONFLICT (id) DO NOTHING;
    RESET ROLE;
  END IF;
END
$seed_auth$;

INSERT INTO public.users (id) VALUES
  ('00000000-0000-4000-8000-000000007001'),
  ('00000000-0000-4000-8000-000000007002'),
  ('00000000-0000-4000-8000-000000007003')
ON CONFLICT (id) DO NOTHING;

-- 1. Policy cleanup checks
SELECT extensions.is(
  (SELECT count(*)::int FROM pg_policies
   WHERE schemaname = 'public' AND tablename = 'support_inquiries' AND policyname = 'Everyone can insert'),
  0, 'permissive Everyone can insert policy is dropped'
);
SELECT extensions.is(
  (SELECT count(*)::int FROM pg_policies
   WHERE schemaname = 'public' AND tablename = 'support_inquiries'
     AND policyname = 'Allow Tuturuuu emails to have full access on inquiries'),
  0, 'broken Allow Tuturuuu emails policy is dropped'
);

-- 2. Table privilege revocations (including DELETE)
SELECT extensions.is(
  has_table_privilege('anon', 'public.support_inquiries', 'INSERT')
    OR has_table_privilege('anon', 'public.support_inquiries', 'UPDATE'),
  false, 'anon INSERT and UPDATE privileges on support_inquiries are revoked'
);
SELECT extensions.is(
  has_table_privilege('anon', 'public.support_inquiries', 'DELETE'),
  false, 'anon DELETE privilege on support_inquiries is revoked'
);
SELECT extensions.is(
  has_table_privilege('authenticated', 'public.support_inquiries', 'INSERT')
    OR has_table_privilege('authenticated', 'public.support_inquiries', 'UPDATE'),
  false, 'authenticated INSERT and UPDATE privileges on support_inquiries are revoked'
);
SELECT extensions.is(
  has_table_privilege('authenticated', 'public.support_inquiries', 'DELETE'),
  false, 'authenticated DELETE privilege on support_inquiries is revoked'
);
SELECT extensions.is(
  has_table_privilege('anon', 'public.support_inquiries', 'TRUNCATE')
    OR has_table_privilege('anon', 'public.support_inquiries', 'TRIGGER')
    OR has_table_privilege('anon', 'public.support_inquiries', 'REFERENCES'),
  false, 'anon TRUNCATE/TRIGGER/REFERENCES privileges on support_inquiries are revoked'
);
SELECT extensions.is(
  has_table_privilege('authenticated', 'public.support_inquiries', 'TRUNCATE')
    OR has_table_privilege('authenticated', 'public.support_inquiries', 'TRIGGER')
    OR has_table_privilege('authenticated', 'public.support_inquiries', 'REFERENCES'),
  false, 'authenticated TRUNCATE/TRIGGER/REFERENCES privileges on support_inquiries are revoked'
);

-- 3. Trigger, function, and absent-CHECK metadata
SELECT extensions.is(
  (SELECT count(*)::int FROM pg_constraint
   WHERE conrelid = 'public.support_inquiries'::regclass AND conname = 'chk_support_inquiries_images_scope'),
  0, 'no chk_support_inquiries_images_scope CHECK constraint is installed'
);
SELECT extensions.is(
  (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'support_inquiry_images_valid'),
  0, 'no public.support_inquiry_images_valid function is exposed in public schema'
);
SELECT extensions.is(
  (SELECT count(*)::int FROM pg_trigger
   WHERE tgrelid = 'public.support_inquiries'::regclass
     AND tgname = 'trg_support_inquiries_enforce_write_invariants'
     AND NOT tgisinternal
     AND (tgtype & 2) <> 0 AND (tgtype & 4) <> 0 AND (tgtype & 16) <> 0),
  1, 'BEFORE INSERT OR UPDATE trigger trg_support_inquiries_enforce_write_invariants is installed'
);
SELECT extensions.is(
  (SELECT p.prosecdef FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'private' AND p.proname = 'enforce_support_inquiry_write_invariants'),
  false, 'private.enforce_support_inquiry_write_invariants is SECURITY INVOKER'
);
SELECT extensions.is(
  (SELECT 'search_path=pg_catalog, pg_temp' = ANY(p.proconfig)
   FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'private' AND p.proname = 'enforce_support_inquiry_write_invariants'),
  true, 'private.enforce_support_inquiry_write_invariants pins search_path = pg_catalog, pg_temp'
);
SELECT extensions.is(
  has_function_privilege('anon', 'private.enforce_support_inquiry_write_invariants()', 'EXECUTE')
    OR has_function_privilege('authenticated', 'private.enforce_support_inquiry_write_invariants()', 'EXECUTE'),
  false, 'anon and authenticated do not have EXECUTE on private.enforce_support_inquiry_write_invariants()'
);

-- 4. Direct anon INSERT and DELETE are refused
SET LOCAL ROLE anon;
SELECT extensions.throws_ok(
  $$INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES ('00000000-0000-4000-8000-000000007101', 'Anon', 'anon@example.test',
      'Direct anon insert', 'Should be refused', NULL, ARRAY[]::text[])$$,
  '42501', NULL, 'direct anon insert into support_inquiries is refused'
);
SELECT extensions.throws_ok(
  $$DELETE FROM public.support_inquiries WHERE id = '00000000-0000-4000-8000-000000007101'$$,
  '42501', NULL, 'direct anon delete on support_inquiries is refused'
);
RESET ROLE;

-- 5. Direct authenticated INSERT, UPDATE, and DELETE are refused
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000007001', true);
SELECT extensions.throws_ok(
  $$INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES ('00000000-0000-4000-8000-000000007002', 'User A', 'a@example.test',
      'Direct authenticated insert with victim id', 'Should be refused',
      '00000000-0000-4000-8000-000000007001',
      ARRAY['00000000-0000-4000-8000-000000007001/shot.png'])$$,
  '42501', NULL, 'direct authenticated insert into support_inquiries is refused'
);
SELECT extensions.throws_ok(
  $$INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES ('00000000-0000-4000-8000-000000007103', 'User A', 'a@example.test',
      'Foreign prefix', 'Should be refused', '00000000-0000-4000-8000-000000007001',
      ARRAY['00000000-0000-4000-8000-000000007002/secret.png'])$$,
  '42501', NULL, 'direct authenticated insert with foreign-prefix image is refused'
);
SELECT extensions.throws_ok(
  $$UPDATE public.support_inquiries SET id = '00000000-0000-4000-8000-000000007002'
    WHERE creator_id = '00000000-0000-4000-8000-000000007001'$$,
  '42501', NULL, 'direct authenticated update on support_inquiries is refused'
);
SELECT extensions.throws_ok(
  $$DELETE FROM public.support_inquiries WHERE creator_id = '00000000-0000-4000-8000-000000007001'$$,
  '42501', NULL, 'direct authenticated delete on support_inquiries is refused'
);
RESET ROLE;

-- 6. Defense-in-depth trigger: forces fresh gen_random_uuid() BEFORE validating images
GRANT INSERT ON TABLE public.support_inquiries TO authenticated;
CREATE POLICY "_tmp_probe_insert" ON public.support_inquiries FOR INSERT TO authenticated WITH CHECK (true);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000007001', true);
INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
VALUES (
  '00000000-0000-4000-8000-000000007002', 'User A', 'a@example.test',
  'Chosen id probe', 'Trigger must replace chosen victim id',
  '00000000-0000-4000-8000-000000007001',
  ARRAY['00000000-0000-4000-8000-000000007001/shot.png']
);

-- Order proof: pairing caller-chosen victim id with ${victim_id}/victim.png must fail with
-- 23514 because NEW.id is replaced with a fresh UUID BEFORE image scope validation runs.
SELECT extensions.throws_ok(
  $$INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES ('00000000-0000-4000-8000-000000007002', 'User A', 'a@example.test',
      'Chosen id paired with victim prefix', 'Must fail validation against final generated id',
      '00000000-0000-4000-8000-000000007001',
      ARRAY['00000000-0000-4000-8000-000000007002/victim.png'])$$,
  '23514', NULL,
  'trigger forces fresh NEW.id BEFORE validating images so caller-chosen victim prefix fails 23514'
);
RESET ROLE;

DROP POLICY "_tmp_probe_insert" ON public.support_inquiries;
REVOKE INSERT ON TABLE public.support_inquiries FROM authenticated;

SELECT extensions.is(
  (SELECT id <> '00000000-0000-4000-8000-000000007002'::uuid
   FROM public.support_inquiries
   WHERE subject = 'Chosen id probe'
   LIMIT 1),
  true, 'BEFORE INSERT trigger replaces caller-chosen id with fresh gen_random_uuid() for non-service_role'
);

-- 7. Service-role (server route) valid inserts succeed
SET LOCAL ROLE service_role;

SELECT extensions.lives_ok(
  $$INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES ('00000000-0000-4000-8000-000000007201', 'User A', 'a@example.test',
      'Own creator prefix', 'Valid creator-prefixed upload',
      '00000000-0000-4000-8000-000000007001',
      ARRAY['00000000-0000-4000-8000-000000007001/11111111-1111-4111-8111-111111111111-shot.png'])$$,
  'service_role insert with own creator_id prefix succeeds'
);
SELECT extensions.lives_ok(
  $$INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES ('00000000-0000-4000-8000-000000007202', 'User A', 'a@example.test',
      'Own inquiry prefix', 'Valid legacy inquiry-prefixed upload',
      '00000000-0000-4000-8000-000000007001',
      ARRAY['00000000-0000-4000-8000-000000007202/legacy shot.png'])$$,
  'service_role insert with own inquiry id prefix succeeds'
);
SELECT extensions.lives_ok(
  $$INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES ('00000000-0000-4000-8000-000000007203', 'User A', 'a@example.test',
      'Bare legacy filename', 'Valid bare single-segment filename',
      '00000000-0000-4000-8000-000000007001',
      ARRAY['legacy shot.png', repeat('a', 251) || '.png'])$$,
  'service_role insert with bare single-segment legacy filename (<=255 chars) succeeds'
);
SELECT extensions.lives_ok(
  $$INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES ('00000000-0000-4000-8000-000000007204', 'Report Submission', 'reports@tuturuuu.com',
      'Anonymous server report', 'Valid anonymous report via /api/reports with empty images',
      NULL, ARRAY[]::text[])$$,
  'service_role insert for anonymous server report with NULL creator_id and empty images succeeds'
);

-- 8. Trigger refuses foreign prefixes and unsafe entries on INSERT even under service_role
SELECT extensions.throws_ok(
  $$INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES ('00000000-0000-4000-8000-000000007301', 'User A', 'a@example.test',
      'Foreign user prefix', 'Refused by trigger', '00000000-0000-4000-8000-000000007001',
      ARRAY['00000000-0000-4000-8000-000000007002/secret.png'])$$,
  '23514', NULL, 'trigger refuses foreign user prefix in images on insert'
);
SELECT extensions.throws_ok(
  $$INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES ('00000000-0000-4000-8000-000000007302', 'User A', 'a@example.test',
      'Foreign inquiry prefix', 'Refused by trigger', '00000000-0000-4000-8000-000000007001',
      ARRAY['00000000-0000-4000-8000-000000009999/secret.png'])$$,
  '23514', NULL, 'trigger refuses foreign inquiry prefix in images on insert'
);
SELECT extensions.throws_ok(
  $$INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES ('00000000-0000-4000-8000-000000007303', 'User A', 'a@example.test',
      'Traversal', 'Refused by trigger', '00000000-0000-4000-8000-000000007001',
      ARRAY['00000000-0000-4000-8000-000000007001/../00000000-0000-4000-8000-000000007002/secret.png'])$$,
  '23514', NULL, 'trigger refuses dotdot traversal in images on insert'
);
SELECT extensions.throws_ok(
  $$INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES ('00000000-0000-4000-8000-000000007304', 'User A', 'a@example.test',
      'Encoded traversal', 'Refused by trigger', '00000000-0000-4000-8000-000000007001',
      ARRAY['00000000-0000-4000-8000-000000007001/%2e%2e/secret.png'])$$,
  '23514', NULL, 'trigger refuses percent-encoded paths in images on insert'
);
SELECT extensions.throws_ok(
  $$INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES ('00000000-0000-4000-8000-000000007305', 'User A', 'a@example.test',
      'Backslash', 'Refused by trigger', '00000000-0000-4000-8000-000000007001',
      ARRAY['00000000-0000-4000-8000-000000007001\secret.png'])$$,
  '23514', NULL, 'trigger refuses backslash in images on insert'
);
SELECT extensions.throws_ok(
  $$INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES ('00000000-0000-4000-8000-000000007306', 'User A', 'a@example.test',
      'Double slash', 'Refused by trigger', '00000000-0000-4000-8000-000000007001',
      ARRAY['00000000-0000-4000-8000-000000007001//photo.png'])$$,
  '23514', NULL, 'trigger refuses double slash in images on insert'
);
SELECT extensions.throws_ok(
  $$INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES ('00000000-0000-4000-8000-000000007307', 'User A', 'a@example.test',
      'Leading slash', 'Refused by trigger', '00000000-0000-4000-8000-000000007001',
      ARRAY['/00000000-0000-4000-8000-000000007001/photo.png'])$$,
  '23514', NULL, 'trigger refuses leading slash in images on insert'
);
SELECT extensions.throws_ok(
  $$INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES ('00000000-0000-4000-8000-000000007308', 'User A', 'a@example.test',
      'URL scheme', 'Refused by trigger', '00000000-0000-4000-8000-000000007001',
      ARRAY['https://evil.example.test/secret.png'])$$,
  '23514', NULL, 'trigger refuses URL schemes in images on insert'
);
SELECT extensions.throws_ok(
  $$INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES ('00000000-0000-4000-8000-000000007309', 'User A', 'a@example.test',
      'Overlong bare name', 'Refused by trigger', '00000000-0000-4000-8000-000000007001',
      ARRAY[repeat('a', 252) || '.png'])$$,
  '23514', NULL, 'trigger refuses bare single-segment filename longer than 255 chars on insert'
);
SELECT extensions.throws_ok(
  $$INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES ('00000000-0000-4000-8000-000000007310', 'User A', 'a@example.test',
      'Control char', 'Refused by trigger', '00000000-0000-4000-8000-000000007001',
      ARRAY[E'00000000-0000-4000-8000-000000007001/photo\n.png'])$$,
  '23514', NULL, 'trigger refuses control characters in images on insert'
);
SELECT extensions.throws_ok(
  $$INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES ('00000000-0000-4000-8000-000000007311', 'User A', 'a@example.test',
      'Lookalike creator prefix', 'Refused by trigger', '00000000-0000-4000-8000-000000007001',
      ARRAY['00000000-0000-4000-8000-000000007001x/a.png'])$$,
  '23514', NULL, 'trigger refuses lookalike creator prefix without slash boundary on insert'
);

RESET ROLE;

-- 9. Change-only UPDATE behavior on a pre-seeded violating legacy row + users.id cascade
ALTER TABLE public.support_inquiries
  DISABLE TRIGGER trg_support_inquiries_enforce_write_invariants;

INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
VALUES (
  '00000000-0000-4000-8000-000000007401', 'Legacy Violating Row', 'legacy@example.test',
  'Planted invalid image before migration', 'Staff triage updates must keep working',
  '00000000-0000-4000-8000-000000007001',
  ARRAY['00000000-0000-4000-8000-000000007002/planted-legacy.png']
);

ALTER TABLE public.support_inquiries
  ENABLE TRIGGER trg_support_inquiries_enforce_write_invariants;

CREATE TEMP TABLE _legacy_patch_probe (label text primary key, updated_rows int);
GRANT INSERT ON TABLE _legacy_patch_probe TO service_role;

SET LOCAL ROLE service_role;

WITH upd AS (
  UPDATE public.support_inquiries
  SET is_read = true, is_resolved = true
  WHERE id = '00000000-0000-4000-8000-000000007401'
  RETURNING 1
)
INSERT INTO _legacy_patch_probe (label, updated_rows)
SELECT 'triage', count(*)::int FROM upd;

RESET ROLE;

SELECT extensions.is(
  (SELECT updated_rows FROM _legacy_patch_probe WHERE label = 'triage'), 1,
  'service_role is_read/is_resolved update on violating legacy row succeeds with 1 affected row'
);
SELECT extensions.is(
  (SELECT is_read AND is_resolved FROM public.support_inquiries
   WHERE id = '00000000-0000-4000-8000-000000007401'),
  true, 'violating legacy row reflects updated is_read and is_resolved flags'
);

SET LOCAL ROLE service_role;

WITH upd AS (
  UPDATE public.support_inquiries
  SET images = ARRAY['00000000-0000-4000-8000-000000007002/planted-legacy.png']
  WHERE id = '00000000-0000-4000-8000-000000007401'
  RETURNING 1
)
INSERT INTO _legacy_patch_probe (label, updated_rows)
SELECT 'resend', count(*)::int FROM upd;

RESET ROLE;

SELECT extensions.is(
  (SELECT updated_rows FROM _legacy_patch_probe WHERE label = 'resend'), 1,
  're-sending identical unchanged images passes change-only trigger with 1 affected row'
);

SET LOCAL ROLE service_role;

SELECT extensions.throws_ok(
  $$UPDATE public.support_inquiries
    SET images = ARRAY['00000000-0000-4000-8000-000000007002/different-invalid.png']
    WHERE id = '00000000-0000-4000-8000-000000007401'$$,
  '23514', NULL, 'updating images to a different invalid value is refused with 23514'
);

WITH upd AS (
  UPDATE public.support_inquiries
  SET images = ARRAY['00000000-0000-4000-8000-000000007001/repaired.png']
  WHERE id = '00000000-0000-4000-8000-000000007401'
  RETURNING 1
)
INSERT INTO _legacy_patch_probe (label, updated_rows)
SELECT 'repair', count(*)::int FROM upd;

RESET ROLE;

SELECT extensions.is(
  (SELECT updated_rows FROM _legacy_patch_probe WHERE label = 'repair'), 1,
  'repairing images to an owned prefix succeeds with 1 affected row'
);
SELECT extensions.is(
  (SELECT images FROM public.support_inquiries
   WHERE id = '00000000-0000-4000-8000-000000007401'),
  ARRAY['00000000-0000-4000-8000-000000007001/repaired.png'],
  'repaired inquiry row stores the updated owned-prefix images array'
);

SET LOCAL ROLE service_role;

-- Seed a creator-prefixed row owned by user 7003, then rekey public.users.id -> 7004
-- to verify fk_support_inquiries_creator_id ON UPDATE CASCADE does not trip.
INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
VALUES (
  '00000000-0000-4000-8000-000000007402', 'User C', 'c@example.test',
  'Rekey cascade check', 'Images remain unchanged during users.id cascade',
  '00000000-0000-4000-8000-000000007003',
  ARRAY['00000000-0000-4000-8000-000000007003/before-rekey.png']
);

RESET ROLE;

-- Clear non-cascading legacy account FKs when running on the full schema.
DO $prep_rekey$
BEGIN
  IF pg_catalog.to_regclass('public.workspace_members') IS NOT NULL THEN
    EXECUTE 'DELETE FROM public.workspace_members WHERE user_id = ''00000000-0000-4000-8000-000000007003''';
  END IF;
  IF pg_catalog.to_regclass('public.user_private_details') IS NOT NULL THEN
    EXECUTE 'DELETE FROM public.user_private_details WHERE user_id = ''00000000-0000-4000-8000-000000007003''';
  END IF;
END
$prep_rekey$;

SELECT extensions.lives_ok(
  $$UPDATE public.users SET id = '00000000-0000-4000-8000-000000007004'
    WHERE id = '00000000-0000-4000-8000-000000007003'$$,
  'users.id ON UPDATE CASCADE succeeds without tripping support_inquiries trigger'
);
SELECT extensions.is(
  (SELECT creator_id FROM public.support_inquiries
   WHERE id = '00000000-0000-4000-8000-000000007402'),
  '00000000-0000-4000-8000-000000007004'::uuid,
  'users.id cascade updates support_inquiries.creator_id to the rekeyed uuid'
);

-- 10. Server-API boundary: direct authenticated SELECT is refused; service_role reads seeded rows
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000007001', true);
SELECT extensions.throws_ok(
  $$SELECT count(*)::int FROM public.support_inquiries
    WHERE id IN ('00000000-0000-4000-8000-000000007201', '00000000-0000-4000-8000-000000007204')$$,
  '42501', NULL, 'direct authenticated SELECT on support_inquiries is refused'
);
RESET ROLE;

SET LOCAL ROLE service_role;
SELECT extensions.is(
  (SELECT count(*)::int FROM public.support_inquiries
   WHERE id IN ('00000000-0000-4000-8000-000000007201', '00000000-0000-4000-8000-000000007204')),
  2, 'service_role can read seeded inquiry rows'
);
RESET ROLE;

SELECT * FROM extensions.finish();

ROLLBACK;
