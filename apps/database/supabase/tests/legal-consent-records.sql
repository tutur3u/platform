-- Regression coverage for 20261217020000_legal_consent_records.sql through
-- 20261217020300_validate_consent_store_constraints.sql.
-- Consent-gate evidence is append-only, written only by the service role for
-- a verified user, keeps no date of birth or network identifiers, and mirrors
-- the accepted material version into the Auth app_metadata claim. New
-- accounts are marked for the gate without ever failing sign-up.
-- Decision: apps/docs/platform/legal-consent-gate.mdx. Synthetic rows.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
set local timezone = 'UTC';
select no_plan();

-- Structure and privileges.
select ok((select relrowsecurity from pg_class
  where oid = 'private.user_legal_consent_records'::regclass),
  'RLS is enabled on the evidence table');
select ok(not has_table_privilege('authenticated', 'private.user_legal_consent_records', 'SELECT')
  and not has_table_privilege('anon', 'private.user_legal_consent_records', 'SELECT')
  and not has_table_privilege('service_role', 'private.user_legal_consent_records', 'INSERT')
  and not has_table_privilege('service_role', 'private.user_legal_consent_records', 'UPDATE')
  and not has_table_privilege('service_role', 'private.user_legal_consent_records', 'DELETE'),
  'no client role reads the table, and the service role writes only through the RPC');
select ok((select bool_and(p.prosecdef
    and p.proconfig @> array['search_path=pg_catalog, pg_temp'])
  from pg_proc p
  where p.oid in (
    'private.record_legal_consent(uuid,text,text,integer,jsonb,text[],text[],text,text,text,text)'::regprocedure,
    'private.get_legal_consent_state(uuid)'::regprocedure,
    'private.list_legal_consent_records(uuid,integer)'::regprocedure,
    'private.stamp_legal_consent_required()'::regprocedure)),
  'definers pin search_path with pg_temp last');
select ok(has_function_privilege('service_role',
    'private.record_legal_consent(uuid,text,text,integer,jsonb,text[],text[],text,text,text,text)', 'EXECUTE')
  and not has_function_privilege('authenticated',
    'private.record_legal_consent(uuid,text,text,integer,jsonb,text[],text[],text,text,text,text)', 'EXECUTE')
  and not has_function_privilege('anon',
    'private.record_legal_consent(uuid,text,text,integer,jsonb,text[],text[],text,text,text,text)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'private.list_legal_consent_records(uuid,integer)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'private.get_legal_consent_state(uuid)', 'EXECUTE'),
  'only the service role records or reads consent for a verified user id');
select ok((select bool_and(not has_function_privilege(r.role, f.sig, 'EXECUTE'))
  from unnest(array['public', 'anon', 'authenticated']) as r(role),
    unnest(array[
      'private.record_legal_consent(uuid,text,text,integer,jsonb,text[],text[],text,text,text,text)',
      'private.get_legal_consent_state(uuid)',
      'private.list_legal_consent_records(uuid,integer)',
      'private.stamp_legal_consent_required()',
      'private.legal_consent_required_stamp(jsonb,text)',
      'private.guard_legal_consent_record_change()',
      'private.reject_legal_consent_record_truncate()',
      'private.record_ai_data_consent(uuid,boolean,text,text)',
      'private.record_product_analytics_consent(uuid,boolean,text,text)'
    ]) as f(sig)),
  'no client role executes the consent functions, including the replaced store writers');
select ok(has_function_privilege('service_role', 'private.record_ai_data_consent(uuid,boolean,text,text)', 'EXECUTE')
  and has_function_privilege('service_role', 'private.record_product_analytics_consent(uuid,boolean,text,text)', 'EXECUTE')
  and not has_function_privilege('service_role', 'private.stamp_legal_consent_required()', 'EXECUTE')
  and not has_function_privilege('service_role', 'private.legal_consent_required_stamp(jsonb,text)', 'EXECUTE'),
  'the replaced store writers keep their service-role grant; trigger helpers have none');
select ok((select bool_and(not has_sequence_privilege(r.role, 'private.user_legal_consent_records_id_seq', 'USAGE')
    and not has_sequence_privilege(r.role, 'private.user_legal_consent_records_id_seq', 'UPDATE'))
  from unnest(array['anon', 'authenticated', 'service_role']) as r(role)),
  'no role advances the evidence id sequence directly');
select ok((select bool_and(convalidated) from pg_constraint where conname in (
    'user_ai_data_consent_source_check', 'user_ai_data_consent_events_source_check',
    'user_product_analytics_consent_source_check',
    'user_product_analytics_consent_events_source_check',
    'legal_document_acceptances_user_id_fkey')),
  'the widened source checks and the erasure foreign key are validated');
select is((select count(*) from information_schema.columns
  where table_schema = 'private' and table_name = 'user_legal_consent_records'
    and column_name ~* '(birth|dob|ip|user_agent|ua_)'), 0::bigint,
  'the evidence keeps no date of birth or network identifiers');
select is((select confdeltype from pg_constraint
  where conname = 'legal_document_acceptances_user_id_fkey'), 'c'::"char",
  'legal_document_acceptances follows account erasure');

-- New accounts are marked for the gate; synthetic accounts are not.
insert into auth.users(id, created_at, raw_app_meta_data) values
  ('00000000-0000-4000-8000-00000000c501', now(), '{"provider":"email"}'),
  ('00000000-0000-4000-8000-00000000c502', now(), null),
  ('00000000-0000-4000-8000-00000000c503', now(), '"not an object"');
select is((select raw_app_meta_data from auth.users
  where id = '00000000-0000-4000-8000-00000000c501'),
  '{"provider":"email","legal_consent_required":true}'::jsonb,
  'a new account is marked and keeps its existing metadata');
select is((select raw_app_meta_data -> 'legal_consent_required' from auth.users
  where id = '00000000-0000-4000-8000-00000000c502'), 'true'::jsonb,
  'an account without metadata is marked');
select is((select raw_app_meta_data from auth.users
  where id = '00000000-0000-4000-8000-00000000c503'), '"not an object"'::jsonb,
  'non-object metadata is left untouched');
select is(private.legal_consent_required_stamp('{"qa_test":true}'::jsonb, null),
  '{"qa_test":true}'::jsonb, 'QA synthetic accounts are not marked');
select is(private.legal_consent_required_stamp('{"tuturuuu_fleet_smoke":true}'::jsonb, null),
  '{"tuturuuu_fleet_smoke":true}'::jsonb, 'fleet smoke accounts are not marked');
select is(private.legal_consent_required_stamp('{"provider":"email"}'::jsonb,
    'qa+abcd1234-1@tuturuuu.com'),
  '{"provider":"email"}'::jsonb,
  'a reserved QA address is not marked before provisioning adds its marker');
select is(private.legal_consent_required_stamp('{}'::jsonb,
    'qa-automation+00000000-0000-4000-8000-000000000000@smoke.tuturuuu.com'),
  '{}'::jsonb, 'a fleet smoke address is not marked');
select is(private.legal_consent_required_stamp('{}'::jsonb, 'person@example.com'),
  '{"legal_consent_required":true}'::jsonb, 'an ordinary address is marked');

-- A fault in the marker never blocks sign-up.
create or replace function private.legal_consent_required_stamp(p_meta jsonb, p_email text)
returns jsonb language plpgsql set search_path = pg_catalog, pg_temp
as $$ begin raise exception 'injected fault'; end; $$;
select lives_ok($$insert into auth.users(id, created_at, raw_app_meta_data)
  values ('00000000-0000-4000-8000-00000000c504', now(), '{"provider":"email"}')$$,
  'sign-up survives a marker fault');
select is((select raw_app_meta_data from auth.users
  where id = '00000000-0000-4000-8000-00000000c504'), '{"provider":"email"}'::jsonb,
  'a faulted marker leaves the metadata unchanged');

insert into public.users(id) values
  ('00000000-0000-4000-8000-00000000c501'),
  ('00000000-0000-4000-8000-00000000c502')
on conflict do nothing;

-- Writes.
select throws_ok($$select * from private.record_legal_consent(
    '00000000-0000-4000-8000-00000000c501', 'update', '2026-12-17', 1,
    '{"terms":"2026-12-17"}', array['terms_and_legal_obligations','core_service'],
    array[]::text[], null, 'en', 'web')$$,
  '22023', 'no consent to change', 'an update needs an accepted record');
select throws_ok($$select * from private.record_legal_consent(
    '00000000-0000-4000-8000-00000000c501', 'accept', '2026-12-17', 1,
    '{"terms":"2026-12-17","privacy":"2026-12-17","personal-data-consent":"2026-12-17"}', array['terms_and_legal_obligations'],
    array['core_service'], 'adult', 'en', 'web')$$,
  '23514', null, 'acceptance without both required purposes is refused');
select throws_ok($$select * from private.record_legal_consent(
    '00000000-0000-4000-8000-00000000c501', 'accept', '2026-12-17', 1,
    '{"terms":"2026-12-17","privacy":"2026-12-17","personal-data-consent":"2026-12-17"}', array['terms_and_legal_obligations','core_service'],
    array[]::text[], 'guardian_required', 'en', 'web')$$,
  '23514', null, 'an age band below self sign-up is refused');
select throws_ok($$select * from private.record_legal_consent(
    '00000000-0000-4000-8000-00000000c501', 'accept', '2026-12-17', 1,
    '{"terms":"2026-12-17","privacy":"2026-12-17","personal-data-consent":"2026-12-17"}',
    array['terms_and_legal_obligations','core_service','ai_improvement'],
    array[]::text[], 'minor_16_17', 'en', 'web')$$,
  '23514', null, 'improving AI is refused below 18');
select throws_ok($$select * from private.record_legal_consent(
    '00000000-0000-4000-8000-00000000c501', 'accept', '2026-12-17', 1,
    '{"terms":"2026-12-17","privacy":"2026-12-17","personal-data-consent":"2026-12-17"}',
    array['terms_and_legal_obligations','core_service','sell_data'],
    array[]::text[], 'adult', 'en', 'web')$$,
  '23514', null, 'unknown purposes are refused');
select throws_ok($$select * from private.record_legal_consent(
    '00000000-0000-4000-8000-00000000c501', 'accept', '2026-12-17', 1,
    '{"terms":"2026-12-17","privacy":"2026-12-17","personal-data-consent":"2026-12-17","cookies":"2026-12-17"}',
    array['terms_and_legal_obligations','core_service'],
    array[]::text[], 'adult', 'en', 'web')$$,
  '22023', 'invalid document version', 'unknown documents are refused');
select throws_ok($$select * from private.record_legal_consent(
    '00000000-0000-4000-8000-00000000c501', 'accept', '2026-12-17', 1,
    '{"terms":"2026-12-17"}', array['terms_and_legal_obligations','core_service'],
    array[]::text[], 'adult', 'en', 'web')$$,
  '22023', 'document versions are required',
  'acceptance pins the Terms, Privacy Policy and personal data consent versions');
select throws_ok($$select * from private.record_legal_consent(
    '00000000-0000-4000-8000-00000000c501', 'withdraw', '2026-12-17', 1,
    '{}', array[]::text[], array['ai_processing'], null, 'en', 'web')$$,
  '22023', 'document versions are required', 'empty document versions are refused');

select is((select material_version from private.record_legal_consent(
    '00000000-0000-4000-8000-00000000c501', 'accept', '2026-12-17', 1,
    '{"terms":"2026-12-17","privacy":"2026-12-17","personal-data-consent":"2026-12-17"}',
    array['core_service','terms_and_legal_obligations','ai_processing'],
    array['product_email','product_analytics','ai_improvement'],
    'adult', 'vi', 'web', 'web')), 1,
  'acceptance returns the accepted material version');
select is((select raw_app_meta_data -> 'legal_consent' ->> 'v' from auth.users
  where id = '00000000-0000-4000-8000-00000000c501'), '1',
  'the claim carries the accepted material version');
select is((select raw_app_meta_data -> 'legal_consent' ->> 'band' from auth.users
  where id = '00000000-0000-4000-8000-00000000c501'), 'adult',
  'the claim carries the age band');
select ok((select raw_app_meta_data ? 'provider' and raw_app_meta_data ? 'legal_consent_required'
  from auth.users where id = '00000000-0000-4000-8000-00000000c501'),
  'recording keeps the other metadata keys');
select is((select granted_purposes from private.user_legal_consent_records
  where user_id = '00000000-0000-4000-8000-00000000c501'),
  array['ai_processing','core_service','terms_and_legal_obligations'],
  'purposes are stored sorted and deduplicated');

-- An optional change keeps the age band of the last check.
select is((select age_band from private.record_legal_consent(
    '00000000-0000-4000-8000-00000000c501', 'update', '2026-12-17', 1,
    '{"terms":"2026-12-17"}',
    array['terms_and_legal_obligations','core_service'],
    array['ai_processing'], null, 'vi', 'mobile', 'mobile')), 'adult',
  'an update inherits the age band');
select throws_ok($$select * from private.record_legal_consent(
    '00000000-0000-4000-8000-00000000c501', 'update', '2026-12-17', 1,
    '{"terms":"2026-12-17"}', array['terms_and_legal_obligations','core_service'],
    array[]::text[], 'minor_16_17', 'en', 'web')$$,
  '22023', 'age band can only change at the gate', 'an update cannot change the age band');
select throws_ok($$select * from private.record_legal_consent(
    '00000000-0000-4000-8000-00000000c501', 'update', '2026-12-17', 2,
    '{"terms":"2026-12-17"}', array['terms_and_legal_obligations','core_service'],
    array[]::text[], null, 'en', 'web')$$,
  '22023', 'material version can only change at the gate',
  'an update cannot move to a newer material version');

-- Withdrawing a required purpose sends the person back to the gate.
select is((select material_version from private.record_legal_consent(
    '00000000-0000-4000-8000-00000000c501', 'withdraw', '2026-12-17', 1,
    '{"terms":"2026-12-17"}', array['terms_and_legal_obligations'],
    array['core_service','ai_processing'], null, 'en', 'web')), 0,
  'a required withdrawal clears the claim version');
select is((select raw_app_meta_data -> 'legal_consent' ->> 'v' from auth.users
  where id = '00000000-0000-4000-8000-00000000c501'), '0',
  'the claim shows no current consent after withdrawal');
select is((select material_version from private.get_legal_consent_state(
  '00000000-0000-4000-8000-00000000c501')), 0, 'state reads the withdrawal');
select throws_ok($$select * from private.record_legal_consent(
    '00000000-0000-4000-8000-00000000c501', 'update', '2026-12-17', 1,
    '{"terms":"2026-12-17"}', array['terms_and_legal_obligations','core_service'],
    array[]::text[], null, 'en', 'web')$$,
  '22023', 'withdrawn consent can only be restored at the gate',
  'an update cannot restore a withdrawn required purpose');
select is((select raw_app_meta_data -> 'legal_consent' ->> 'v' from auth.users
  where id = '00000000-0000-4000-8000-00000000c501'), '0',
  'the refused update leaves the withdrawn claim');
select throws_ok($$select * from private.record_legal_consent(
    '00000000-0000-4000-8000-00000000c501', 'withdraw', '2026-12-17', 1,
    '{"terms":"2026-12-17"}', array['terms_and_legal_obligations','core_service'],
    array[]::text[], null, 'en', 'web')$$,
  '22023', 'withdrawal cannot grant purposes',
  'a withdrawal cannot restore a withdrawn required purpose');
select throws_ok($$select * from private.record_legal_consent(
    '00000000-0000-4000-8000-00000000c501', 'withdraw', '2026-12-17', 1,
    '{"terms":"2026-12-17"}', array['terms_and_legal_obligations','product_email'],
    array[]::text[], null, 'en', 'web')$$,
  '22023', 'withdrawal cannot grant purposes',
  'a withdrawal cannot grant an optional purpose');
select throws_ok($$select * from private.record_legal_consent(
    '00000000-0000-4000-8000-00000000c501', 'withdraw', '2026-12-17', 2,
    '{"terms":"2026-12-17"}', array[]::text[],
    array['terms_and_legal_obligations','core_service'], null, 'en', 'web')$$,
  '22023', 'material version can only change at the gate',
  'a withdrawal cannot move to another material version');
select is((select raw_app_meta_data -> 'legal_consent' ->> 'v' from auth.users
  where id = '00000000-0000-4000-8000-00000000c501'), '0',
  'refused withdrawals leave the withdrawn claim');
select is((select count(*) from private.list_legal_consent_records(
  '00000000-0000-4000-8000-00000000c501')), 3::bigint,
  'the export lists every record');
select is((select count(*) from private.list_legal_consent_records(
  '00000000-0000-4000-8000-00000000c502')), 0::bigint,
  'the export never includes another user');
select is((select count(*) from private.get_legal_consent_state(
  '00000000-0000-4000-8000-00000000c502')), 0::bigint,
  'a user without a record has no state row');

-- Accepting again at the gate restores consent with a fresh age check.
select ok((select age_checked_at from private.user_legal_consent_records
    where user_id = '00000000-0000-4000-8000-00000000c501' order by id desc limit 1)
  < (select recorded_at from private.record_legal_consent(
    '00000000-0000-4000-8000-00000000c501', 'accept', '2026-12-17', 1,
    '{"terms":"2026-12-17","privacy":"2026-12-17","personal-data-consent":"2026-12-17"}',
    array['terms_and_legal_obligations','core_service'], array[]::text[],
    'adult', 'en', 'web')),
  'a new acceptance takes a later age check');
select is((select raw_app_meta_data -> 'legal_consent' ->> 'v' from auth.users
  where id = '00000000-0000-4000-8000-00000000c501'), '1',
  'a new acceptance restores the claim version');
select is((select material_version from private.record_legal_consent(
    '00000000-0000-4000-8000-00000000c501', 'accept', '2026-12-17', 2,
    '{"terms":"2026-12-17","privacy":"2026-12-17","personal-data-consent":"2026-12-17"}',
    array['terms_and_legal_obligations','core_service'], array[]::text[],
    'adult', 'en', 'web')), 2, 'acceptance moves to a newer material version');
select throws_ok($$select * from private.record_legal_consent(
    '00000000-0000-4000-8000-00000000c501', 'accept', '2026-12-17', 1,
    '{"terms":"2026-12-17","privacy":"2026-12-17","personal-data-consent":"2026-12-17"}',
    array['terms_and_legal_obligations','core_service'], array[]::text[],
    'adult', 'en', 'web')$$,
  '22023', 'material version cannot go backwards',
  'a stale acceptance cannot move back to an older material version');
select is((select raw_app_meta_data -> 'legal_consent' ->> 'v' from auth.users
  where id = '00000000-0000-4000-8000-00000000c501'), '2',
  'the refused stale acceptance keeps the newer claim');

-- A profile without its sign-in account records nothing.
insert into public.users(id) values ('00000000-0000-4000-8000-00000000c505')
on conflict do nothing;
select throws_ok($$select * from private.record_legal_consent(
    '00000000-0000-4000-8000-00000000c505', 'accept', '2026-12-17', 1,
    '{"terms":"2026-12-17","privacy":"2026-12-17","personal-data-consent":"2026-12-17"}',
    array['terms_and_legal_obligations','core_service'], array[]::text[],
    'adult', 'en', 'web')$$,
  '23503', 'account not found', 'recording needs the sign-in account');
select is((select count(*) from private.user_legal_consent_records
  where user_id = '00000000-0000-4000-8000-00000000c505'), 0::bigint,
  'the refused record is rolled back');

-- Append-only evidence.
select throws_ok($$update private.user_legal_consent_records set locale = 'en'$$,
  '55000', 'Legal consent evidence is append-only', 'records cannot be edited');
select throws_ok($$delete from private.user_legal_consent_records$$,
  '55000', 'Legal consent evidence is append-only', 'records cannot be deleted');
select throws_ok($$truncate private.user_legal_consent_records$$,
  '55000', 'Legal consent evidence is append-only', 'records cannot be truncated');
-- A delete issued from inside another trigger is refused while the person
-- still exists; only the erasure cascade may remove rows.
create table public.legal_consent_test_probe (id int);
create function public.legal_consent_test_probe_delete() returns trigger
language plpgsql as $$
begin
  delete from private.user_legal_consent_records;
  return new;
end;
$$;
create trigger legal_consent_test_probe_delete after insert on public.legal_consent_test_probe
  for each row execute function public.legal_consent_test_probe_delete();
select throws_ok($$insert into public.legal_consent_test_probe values (1)$$,
  '55000', 'Legal consent evidence is append-only',
  'a nested-trigger delete is refused while the person exists');

-- The sign-up gate is an accepted source for the AI and analytics stores.
select is((select granted from private.record_ai_data_consent(
  '00000000-0000-4000-8000-00000000c502', true, 'web_onboarding', '2026-11-28')), true,
  'the AI store accepts the sign-up gate as a source');
select is((select granted from private.record_product_analytics_consent(
  '00000000-0000-4000-8000-00000000c502', true, 'mobile_onboarding', '2026-11-24')), true,
  'the analytics store accepts the sign-up gate as a source');
select throws_ok($$select * from private.record_ai_data_consent(
    '00000000-0000-4000-8000-00000000c502', true, 'nowhere', '2026-11-28')$$,
  '22023', 'invalid consent source', 'unknown AI consent sources stay refused');

-- Account erasure removes the evidence.
select set_config('request.jwt.claims', '{}', true);
delete from auth.users where id = '00000000-0000-4000-8000-00000000c501';
delete from public.workspaces where personal and creator_id = '00000000-0000-4000-8000-00000000c501';
select lives_ok($$delete from public.users where id = '00000000-0000-4000-8000-00000000c501'$$,
  'erasing the account succeeds');
select is((select count(*) from private.user_legal_consent_records
  where user_id = '00000000-0000-4000-8000-00000000c501'), 0::bigint,
  'erasure cascades through the evidence');

select * from finish();
rollback;
