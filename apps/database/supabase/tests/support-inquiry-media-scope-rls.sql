BEGIN;

CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions, pg_catalog;

SELECT extensions.plan(30);

-- Test fixture users
INSERT INTO public.users (id)
VALUES
  ('00000000-0000-4000-8000-000000007001'),
  ('00000000-0000-4000-8000-000000007002')
ON CONFLICT (id) DO NOTHING;

-- 1. Policy cleanup checks
SELECT extensions.is(
  (
    SELECT count(*)::int
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'support_inquiries'
      AND policyname = 'Everyone can insert'
  ),
  0,
  'permissive Everyone can insert policy is dropped'
);

SELECT extensions.is(
  (
    SELECT count(*)::int
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'support_inquiries'
      AND policyname = 'Allow Tuturuuu emails to have full access on inquiries'
  ),
  0,
  'broken Allow Tuturuuu emails policy is dropped'
);

-- 2. Table privilege revocations
SELECT extensions.is(
  has_table_privilege('anon', 'public.support_inquiries', 'INSERT')
    OR has_table_privilege('anon', 'public.support_inquiries', 'UPDATE'),
  false,
  'anon INSERT and UPDATE privileges on support_inquiries are revoked'
);

SELECT extensions.is(
  has_table_privilege('authenticated', 'public.support_inquiries', 'INSERT')
    OR has_table_privilege('authenticated', 'public.support_inquiries', 'UPDATE'),
  false,
  'authenticated INSERT and UPDATE privileges on support_inquiries are revoked'
);

SELECT extensions.is(
  has_table_privilege('anon', 'public.support_inquiries', 'TRUNCATE')
    OR has_table_privilege('anon', 'public.support_inquiries', 'TRIGGER')
    OR has_table_privilege('anon', 'public.support_inquiries', 'REFERENCES'),
  false,
  'anon TRUNCATE/TRIGGER/REFERENCES privileges on support_inquiries are revoked'
);

SELECT extensions.is(
  has_table_privilege('authenticated', 'public.support_inquiries', 'TRUNCATE')
    OR has_table_privilege('authenticated', 'public.support_inquiries', 'TRIGGER')
    OR has_table_privilege('authenticated', 'public.support_inquiries', 'REFERENCES'),
  false,
  'authenticated TRUNCATE/TRIGGER/REFERENCES privileges on support_inquiries are revoked'
);

-- 3. Constraint, trigger, and validator function metadata
SELECT extensions.is(
  (
    SELECT convalidated
    FROM pg_constraint
    WHERE conrelid = 'public.support_inquiries'::regclass
      AND conname = 'chk_support_inquiries_images_scope'
  ),
  false,
  'chk_support_inquiries_images_scope exists and remains NOT VALID'
);

SELECT extensions.is(
  (
    SELECT provolatile::text
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'support_inquiry_images_valid'
  ),
  'i',
  'public.support_inquiry_images_valid is IMMUTABLE'
);

SELECT extensions.is(
  has_function_privilege('anon', 'public.support_inquiry_images_valid(uuid, uuid, text[])', 'EXECUTE'),
  false,
  'anon does not have EXECUTE on public.support_inquiry_images_valid'
);

SELECT extensions.is(
  (
    SELECT count(*)::int
    FROM pg_trigger
    WHERE tgrelid = 'public.support_inquiries'::regclass
      AND tgname = 'trg_support_inquiries_force_generated_id'
      AND NOT tgisinternal
  ),
  1,
  'BEFORE INSERT trigger trg_support_inquiries_force_generated_id is installed'
);

-- 4. Direct anon insert is refused
SET LOCAL ROLE anon;
SELECT extensions.throws_ok(
  $$
    INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES (
      '00000000-0000-4000-8000-000000007101',
      'Anon',
      'anon@example.test',
      'Direct anon insert',
      'Should be refused',
      NULL,
      ARRAY[]::text[]
    )
  $$,
  '42501',
  NULL,
  'direct anon insert into support_inquiries is refused'
);
RESET ROLE;

-- 5. Direct authenticated insert with chosen id and update are refused
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000007001', true);
SELECT extensions.throws_ok(
  $$
    INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES (
      '00000000-0000-4000-8000-000000007002',
      'User A',
      'a@example.test',
      'Direct authenticated insert with victim id',
      'Should be refused',
      '00000000-0000-4000-8000-000000007001',
      ARRAY['00000000-0000-4000-8000-000000007001/shot.png']
    )
  $$,
  '42501',
  NULL,
  'direct authenticated insert into support_inquiries is refused'
);

SELECT extensions.throws_ok(
  $$
    INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES (
      '00000000-0000-4000-8000-000000007103',
      'User A',
      'a@example.test',
      'Foreign prefix',
      'Should be refused',
      '00000000-0000-4000-8000-000000007001',
      ARRAY['00000000-0000-4000-8000-000000007002/secret.png']
    )
  $$,
  '42501',
  NULL,
  'direct authenticated insert with foreign-prefix image is refused'
);

SELECT extensions.throws_ok(
  $$
    UPDATE public.support_inquiries
    SET id = '00000000-0000-4000-8000-000000007002'
    WHERE creator_id = '00000000-0000-4000-8000-000000007001'
  $$,
  '42501',
  NULL,
  'direct authenticated update on support_inquiries is refused'
);
RESET ROLE;

-- 6. Defense-in-depth trigger forces fresh gen_random_uuid() for non-service_role
--    even if INSERT privilege and a policy were temporarily granted
CREATE TEMP TABLE _trigger_probe_ids (inserted_id uuid);
GRANT INSERT ON TABLE public.support_inquiries TO authenticated;
CREATE POLICY "_tmp_probe_insert" ON public.support_inquiries FOR INSERT TO authenticated WITH CHECK (true);
GRANT INSERT ON TABLE _trigger_probe_ids TO authenticated;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000007001', true);
WITH ins AS (
  INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
  VALUES (
    '00000000-0000-4000-8000-000000007002',
    'User A',
    'a@example.test',
    'Chosen id probe',
    'Trigger must replace chosen victim id',
    '00000000-0000-4000-8000-000000007001',
    ARRAY['00000000-0000-4000-8000-000000007001/shot.png']
  )
  RETURNING id
)
INSERT INTO _trigger_probe_ids SELECT id FROM ins;
RESET ROLE;

DROP POLICY "_tmp_probe_insert" ON public.support_inquiries;
REVOKE INSERT ON TABLE public.support_inquiries FROM authenticated;

SELECT extensions.is(
  (
    SELECT inserted_id <> '00000000-0000-4000-8000-000000007002'::uuid
    FROM _trigger_probe_ids
    LIMIT 1
  ),
  true,
  'BEFORE INSERT trigger replaces caller-chosen id with fresh gen_random_uuid() for non-service_role'
);

-- 7. Service-role (server route) valid inserts succeed
SET LOCAL ROLE service_role;

SELECT extensions.lives_ok(
  $$
    INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES (
      '00000000-0000-4000-8000-000000007201',
      'User A',
      'a@example.test',
      'Own creator prefix',
      'Valid creator-prefixed upload',
      '00000000-0000-4000-8000-000000007001',
      ARRAY['00000000-0000-4000-8000-000000007001/11111111-1111-4111-8111-111111111111-shot.png']
    )
  $$,
  'service_role insert with own creator_id prefix succeeds'
);

SELECT extensions.lives_ok(
  $$
    INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES (
      '00000000-0000-4000-8000-000000007202',
      'User A',
      'a@example.test',
      'Own inquiry prefix',
      'Valid legacy inquiry-prefixed upload',
      '00000000-0000-4000-8000-000000007001',
      ARRAY['00000000-0000-4000-8000-000000007202/legacy shot.png']
    )
  $$,
  'service_role insert with own inquiry id prefix succeeds'
);

SELECT extensions.lives_ok(
  $$
    INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES (
      '00000000-0000-4000-8000-000000007203',
      'User A',
      'a@example.test',
      'Bare legacy filename',
      'Valid bare single-segment filename',
      '00000000-0000-4000-8000-000000007001',
      ARRAY['legacy shot.png', repeat('a', 251) || '.png']
    )
  $$,
  'service_role insert with bare single-segment legacy filename (<=255 chars) succeeds'
);

SELECT extensions.lives_ok(
  $$
    INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES (
      '00000000-0000-4000-8000-000000007204',
      'Report Submission',
      'reports@tuturuuu.com',
      'Anonymous server report',
      'Valid anonymous report via /api/reports with empty images',
      NULL,
      ARRAY[]::text[]
    )
  $$,
  'service_role insert for anonymous server report with NULL creator_id and empty images succeeds'
);

-- 8. CHECK constraint refuses foreign prefixes and unsafe entries even under service_role
SELECT extensions.throws_ok(
  $$
    INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES (
      '00000000-0000-4000-8000-000000007301',
      'User A',
      'a@example.test',
      'Foreign user prefix',
      'Refused by CHECK',
      '00000000-0000-4000-8000-000000007001',
      ARRAY['00000000-0000-4000-8000-000000007002/secret.png']
    )
  $$,
  '23514',
  NULL,
  'CHECK refuses foreign user prefix in images'
);

SELECT extensions.throws_ok(
  $$
    INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES (
      '00000000-0000-4000-8000-000000007302',
      'User A',
      'a@example.test',
      'Foreign inquiry prefix',
      'Refused by CHECK',
      '00000000-0000-4000-8000-000000007001',
      ARRAY['00000000-0000-4000-8000-000000009999/secret.png']
    )
  $$,
  '23514',
  NULL,
  'CHECK refuses foreign inquiry prefix in images'
);

SELECT extensions.throws_ok(
  $$
    INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES (
      '00000000-0000-4000-8000-000000007303',
      'User A',
      'a@example.test',
      'Traversal',
      'Refused by CHECK',
      '00000000-0000-4000-8000-000000007001',
      ARRAY['00000000-0000-4000-8000-000000007001/../00000000-0000-4000-8000-000000007002/secret.png']
    )
  $$,
  '23514',
  NULL,
  'CHECK refuses dotdot traversal in images'
);

SELECT extensions.throws_ok(
  $$
    INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES (
      '00000000-0000-4000-8000-000000007304',
      'User A',
      'a@example.test',
      'Encoded traversal',
      'Refused by CHECK',
      '00000000-0000-4000-8000-000000007001',
      ARRAY['00000000-0000-4000-8000-000000007001/%2e%2e/secret.png']
    )
  $$,
  '23514',
  NULL,
  'CHECK refuses percent-encoded paths in images'
);

SELECT extensions.throws_ok(
  $$
    INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES (
      '00000000-0000-4000-8000-000000007305',
      'User A',
      'a@example.test',
      'Backslash',
      'Refused by CHECK',
      '00000000-0000-4000-8000-000000007001',
      ARRAY['00000000-0000-4000-8000-000000007001\secret.png']
    )
  $$,
  '23514',
  NULL,
  'CHECK refuses backslash in images'
);

SELECT extensions.throws_ok(
  $$
    INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES (
      '00000000-0000-4000-8000-000000007306',
      'User A',
      'a@example.test',
      'Double slash',
      'Refused by CHECK',
      '00000000-0000-4000-8000-000000007001',
      ARRAY['00000000-0000-4000-8000-000000007001//photo.png']
    )
  $$,
  '23514',
  NULL,
  'CHECK refuses double slash in images'
);

SELECT extensions.throws_ok(
  $$
    INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES (
      '00000000-0000-4000-8000-000000007307',
      'User A',
      'a@example.test',
      'Leading slash',
      'Refused by CHECK',
      '00000000-0000-4000-8000-000000007001',
      ARRAY['/00000000-0000-4000-8000-000000007001/photo.png']
    )
  $$,
  '23514',
  NULL,
  'CHECK refuses leading slash in images'
);

SELECT extensions.throws_ok(
  $$
    INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES (
      '00000000-0000-4000-8000-000000007308',
      'User A',
      'a@example.test',
      'URL scheme',
      'Refused by CHECK',
      '00000000-0000-4000-8000-000000007001',
      ARRAY['https://evil.example.test/secret.png']
    )
  $$,
  '23514',
  NULL,
  'CHECK refuses URL schemes in images'
);

SELECT extensions.throws_ok(
  $$
    INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES (
      '00000000-0000-4000-8000-000000007309',
      'User A',
      'a@example.test',
      'Overlong bare name',
      'Refused by CHECK',
      '00000000-0000-4000-8000-000000007001',
      ARRAY[repeat('a', 252) || '.png']
    )
  $$,
  '23514',
  NULL,
  'CHECK refuses bare single-segment filename longer than 255 chars'
);

SELECT extensions.throws_ok(
  $$
    INSERT INTO public.support_inquiries (id, name, email, subject, message, creator_id, images)
    VALUES (
      '00000000-0000-4000-8000-000000007310',
      'User A',
      'a@example.test',
      'Control char',
      'Refused by CHECK',
      '00000000-0000-4000-8000-000000007001',
      ARRAY[E'00000000-0000-4000-8000-000000007001/photo\n.png']
    )
  $$,
  '23514',
  NULL,
  'CHECK refuses control characters in images'
);

RESET ROLE;

-- 9. Existing creator SELECT policy still lets creator read only their own rows
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000007001', true);
SELECT extensions.is(
  (
    SELECT count(*)::int
    FROM public.support_inquiries
    WHERE id IN (
      '00000000-0000-4000-8000-000000007201',
      '00000000-0000-4000-8000-000000007204'
    )
  ),
  1,
  'authenticated creator can SELECT only own inquiry row'
);
RESET ROLE;

SELECT * FROM extensions.finish();

ROLLBACK;
