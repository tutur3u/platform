BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT no_plan();
-- Assume supabase_auth_admin for Auth writes only when this session can.
do $assume$
begin
  if coalesce(nullif(current_setting('role'), 'none'), session_user::text)
       in ('postgres', 'supabase_auth_admin') then
    return;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    return;
  end if;
  if pg_has_role(session_user, 'supabase_auth_admin', 'SET') then
    perform set_config('role', 'supabase_auth_admin', false);
  end if;
end
$assume$;
INSERT INTO auth.users(id, email, email_confirmed_at) VALUES
 ('00000000-0000-4000-8000-000000009501', 'manager@remember.test', now()),
 ('00000000-0000-4000-8000-000000009502', 'person@remember.test', now()),
 ('00000000-0000-4000-8000-000000009503', 'peer@remember.test', now());
reset role;
SET LOCAL search_path = public, extensions;
INSERT INTO public.users(id) SELECT id FROM auth.users WHERE id::text LIKE '%00950_' ON CONFLICT DO NOTHING;
INSERT INTO public.workspaces(id, name, personal, creator_id) VALUES
 ('00000000-0000-4000-8000-000000009511', 'SSO remember fixture', false, '00000000-0000-4000-8000-000000009501');
INSERT INTO public.workspace_members(ws_id, user_id, type)
 SELECT '00000000-0000-4000-8000-000000009511', id, 'MEMBER' FROM auth.users
  WHERE id::text LIKE '%00950_' AND id <> '00000000-0000-4000-8000-000000009501';
CREATE TEMP TABLE rf AS SELECT
 '00000000-0000-4000-8000-000000009511'::uuid ws,
 '00000000-0000-4000-8000-000000009501'::uuid manager,
 '00000000-0000-4000-8000-000000009502'::uuid person,
 '00000000-0000-4000-8000-000000009503'::uuid peer,
 NULL::uuid client, NULL::uuid other_client;
CREATE FUNCTION pg_temp.make_client(p_name text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v rf; v_id uuid;
BEGIN
  SELECT * INTO v FROM rf;
  v_id := (public.sso_save_saml_client(v.ws, v.manager, 0, p_name, ARRAY['remember.test'],
    'urn:remember:' || p_name, 'https://sp.remember.test/acs', 'unsigned')->>'id')::uuid;
  PERFORM public.sso_set_client_enabled(v.ws, v.manager, v_id, 1, true);
  PERFORM public.sso_assign_person(v.ws, v.manager, v_id, v.person, 0, 'person@remember.test');
  PERFORM public.sso_assign_person(v.ws, v.manager, v_id, v.peer, 0, 'peer@remember.test');
  RETURN v_id;
END;
$$;
UPDATE rf SET client = pg_temp.make_client('one');
UPDATE rf SET other_client = pg_temp.make_client('two');

-- One sign-in and its decision. p_session is one hex digit, p_claims another.
CREATE SEQUENCE pg_temp.request_number;
CREATE FUNCTION pg_temp.begin_login() RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v rf; v_revision bigint; v_label text := '_r' || nextval('pg_temp.request_number');
BEGIN
  SELECT * INTO v FROM rf;
  SELECT policy_revision INTO v_revision FROM private.sso_clients WHERE id = v.client;
  RETURN (public.sso_create_transaction(v.ws, v.client, v_revision, v_label,
    encode(extensions.digest(v_label, 'sha256'), 'hex'), repeat('b', 64), NULL,
    'https://sp.remember.test/acs', clock_timestamp() + interval '4 minutes', false)).id;
END;
$$;
CREATE FUNCTION pg_temp.answer(p_id uuid, p_approved boolean, p_remembered boolean, p_session text DEFAULT 'a',
  p_claims text DEFAULT 'c', p_user uuid DEFAULT NULL, p_revision bigint DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  SELECT public.sso_record_consent(v.ws, v.client, p_id, coalesce(p_user, v.person), repeat('b', 64), repeat(p_session, 64),
    coalesce(p_revision, c.policy_revision), p_approved, repeat(p_claims, 64), p_remembered)
    FROM rf v JOIN private.sso_clients c ON c.id = v.client;
$$;
CREATE FUNCTION pg_temp.decide(p_approved boolean, p_remembered boolean, p_session text DEFAULT 'a',
  p_claims text DEFAULT 'c', p_user uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE v_id uuid := pg_temp.begin_login();
BEGIN
  PERFORM pg_temp.answer(v_id, p_approved, p_remembered, p_session, p_claims, p_user);
  RETURN v_id;
END;
$$;
CREATE FUNCTION pg_temp.remembered(p_session text DEFAULT 'a', p_claims text DEFAULT 'c',
  p_user uuid DEFAULT NULL, p_client uuid DEFAULT NULL) RETURNS boolean LANGUAGE sql AS $$
  SELECT public.sso_consent_remembered(v.ws, c.id, coalesce(p_user, v.person), repeat(p_session, 64),
    c.policy_revision, repeat(p_claims, 64)) FROM rf v JOIN private.sso_clients c ON c.id = coalesce(p_client, v.client);
$$;

SELECT is(pg_temp.remembered(), false, 'nothing is remembered before an answer');
SELECT throws_ok($$SELECT pg_temp.decide(true, true)$$, '42501', 'sso_consent_required', 'nobody goes on without an earlier approval');

-- The earlier call form, without the new arguments, is never remembered.
CREATE TEMP TABLE plain AS SELECT t.id FROM rf, LATERAL public.sso_create_transaction(ws, client, 2, '_plain',
  repeat('1', 64), repeat('b', 64), NULL, 'https://sp.remember.test/acs', clock_timestamp() + interval '4 minutes', false) t;
SELECT is((public.sso_record_consent(p_ws_id => ws, p_client_id => client, p_transaction_id => plain.id,
  p_actor_id => person, p_browser_binding_hash => repeat('b', 64), p_session_binding_hash => repeat('a', 64),
  p_policy_revision => 2, p_approved => true)).remembered, false, 'a call without the new arguments still records an approval')
  FROM rf, plain;
SELECT is(pg_temp.remembered(), false, 'an approval without its values is not remembered');

CREATE TEMP TABLE first_login AS SELECT pg_temp.decide(true, false) id;
SELECT is(pg_temp.remembered(), true, 'an approval is remembered in its session');
SELECT is(pg_temp.remembered('d'), false, 'another session is asked');
SELECT is(pg_temp.remembered('a', 'd'), false, 'changed values are asked about');
SELECT is(pg_temp.remembered(p_user => peer), false, 'another person is asked') FROM rf;
SELECT is(pg_temp.remembered(p_client => other_client), false, 'another client is asked about') FROM rf;
SELECT is(public.sso_consent_remembered(ws, client, person, repeat('a', 64), 2, NULL), false, 'missing values are not a match') FROM rf;
SELECT is(public.sso_consent_remembered(ws, client, person, NULL, 2, repeat('c', 64)), false, 'a missing session is not a match') FROM rf;
SELECT throws_ok(format('SELECT pg_temp.decide(true, true, %L, %L)', s, c), '42501', 'sso_consent_required', label)
  FROM (VALUES ('d', 'c', 'recording checks the session itself'), ('a', 'd', 'recording checks the values itself')) v(s, c, label);
SELECT throws_ok($$SELECT pg_temp.decide(false, true)$$, '42501', 'sso_consent_required', 'a denial is never a remembered answer');
SELECT throws_ok($$SELECT pg_temp.decide(true, NULL)$$, '22023', 'sso_invalid_binding', 'an unclear answer is refused');

-- A refused continuation leaves its sign-in open, so the person can be asked.
CREATE TEMP TABLE asked AS SELECT pg_temp.begin_login() id;
SELECT throws_ok($$SELECT pg_temp.answer(id, true, true, 'a', 'd') FROM asked$$, '42501', 'sso_consent_required',
  'changed values are refused at the decision');
SELECT is((SELECT count(*)::integer FROM private.sso_disclosure_grants g, asked WHERE g.transaction_id = asked.id), 0,
  'the refusal keeps no receipt');
SELECT lives_ok($$SELECT pg_temp.answer(id, true, false) FROM asked$$, 'the same sign-in can still be approved');
SELECT throws_ok($$SELECT pg_temp.answer(id, true, true) FROM asked$$, 'PT409', 'sso_consent_recorded',
  'a sign-in with an answer takes no second one');

-- A remembered sign-in keeps its own receipt and passes the same later checks.
CREATE TEMP TABLE next_login AS SELECT pg_temp.decide(true, true) id;
SELECT is((SELECT g.approved AND g.remembered FROM private.sso_disclosure_grants g, next_login n WHERE g.transaction_id = n.id),
  true, 'a remembered sign-in has its own marked receipt');
SELECT is((SELECT array_agg(e.event_type ORDER BY e.event_type) FROM private.sso_audit_events e, next_login n WHERE e.transaction_id = n.id),
  ARRAY['consent.remembered', 'transaction.created'], 'a remembered sign-in is audited as such');
SELECT matches((public.sso_consume_transaction(ws, client, n.id, person, repeat('b', 64), repeat('a', 64), 2)).subject,
  '^[0-9a-f]{64}$', 'a remembered sign-in is consumed once') FROM rf, next_login n;
SELECT throws_ok($$SELECT public.sso_consume_transaction(ws, client, n.id, person, repeat('b', 64), repeat('a', 64), 2) FROM rf, next_login n$$,
  'PT409', 'sso_transaction_unavailable', 'and not twice');

-- The last answer counts.
SELECT pg_temp.decide(false, false);
SELECT is(pg_temp.remembered(), false, 'a denial ends the earlier approval');
SELECT throws_ok($$SELECT pg_temp.decide(true, true)$$, '42501', 'sso_consent_required', 'and the next sign-in is asked');
SELECT pg_temp.decide(true, false);
SELECT is(pg_temp.remembered(), true, 'a new approval counts again');
SELECT pg_temp.decide(true, false, 'a', 'd');
SELECT is(pg_temp.remembered('a', 'd'), true, 'approving new values remembers them');
SELECT is(pg_temp.remembered(), false, 'and no longer the values before them');
SELECT pg_temp.decide(true, false);

-- Anything a manager changes asks again.
SELECT public.sso_set_assignment(ws, client, manager, person, 1, false) FROM rf;
SELECT is(pg_temp.remembered(), false, 'a removed assignment ends it');
SELECT throws_ok($$SELECT pg_temp.decide(true, true)$$, '42501', 'sso_forbidden', 'and refuses the sign-in');
SELECT public.sso_assign_person(ws, manager, client, person, 2, 'person@remember.test') FROM rf;
SELECT is(pg_temp.remembered(), false, 'naming the person again does not bring it back');
SELECT pg_temp.decide(true, false, p_user => peer) FROM rf;
SELECT is(pg_temp.remembered(p_user => peer), true, 'the peer is remembered') FROM rf;
DELETE FROM private.sso_assignments a USING rf WHERE a.client_id = rf.client AND a.user_id = rf.peer;
INSERT INTO private.sso_assignments(ws_id, client_id, user_id, active, created_by, created_at)
  SELECT ws, client, peer, true, manager, clock_timestamp() FROM rf;
SELECT is((SELECT revision::integer FROM private.sso_assignments a, rf WHERE a.client_id = rf.client AND a.user_id = rf.peer), 1,
  'a renewed assignment starts at the same revision');
SELECT is(pg_temp.remembered(p_user => peer), false, 'a renewed assignment asks again') FROM rf;
SELECT pg_temp.decide(true, false);
SELECT is(pg_temp.remembered(), true, 'approved again before the client changes');
SELECT public.sso_save_saml_client(ws, manager, 2, 'one', ARRAY['remember.test'], 'urn:remember:one',
  'https://sp.remember.test/acs', 'unsigned', NULL, true, client) FROM rf;
SELECT is(pg_temp.remembered(), false, 'a changed client asks again');
SELECT pg_temp.decide(true, false);
SELECT is(pg_temp.remembered(), true, 'approved again before the client is disabled');
CREATE TEMP TABLE pending AS SELECT pg_temp.begin_login() id;
SELECT public.sso_set_client_enabled(ws, manager, client, 3, false) FROM rf;
SELECT throws_ok($$SELECT pg_temp.answer(id, true, true, p_revision => 3) FROM pending$$, '42501', 'sso_forbidden',
  'a client disabled after the start refuses the decision');
SELECT public.sso_set_client_enabled(ws, manager, client, 4, true) FROM rf;
SELECT is(pg_temp.remembered(), false, 'enabling it again does not bring the approval back');

-- People read their receipts without what binds them to a session.
SELECT ok((SELECT count(*) > 0 AND bool_and(g.session_binding_hash IS NOT NULL AND g.claims_hash IS NOT NULL)
  FROM private.sso_disclosure_grants g, rf WHERE g.actor_id = rf.peer), 'the server keeps the session and the values');
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000009503', true);
SET LOCAL ROLE authenticated;
CREATE TEMP TABLE own AS SELECT * FROM public.sso_read_own_disclosures('00000000-0000-4000-8000-000000009511');
RESET ROLE;
SELECT ok((SELECT count(*) > 0 AND bool_and(session_binding_hash IS NULL AND claims_hash IS NULL) FROM own),
  'a person does not see the session binding or the hash');
SELECT is((SELECT count(*)::integer FROM own JOIN private.sso_disclosure_grants g USING (id, ws_id, client_id, transaction_id,
    actor_id, policy_revision, approved, attribute_names, created_at, assignment_revision, remembered)),
  (SELECT count(*)::integer FROM own), 'every other column is the stored one');

-- Receipts stay immutable and closed.
SELECT throws_ok($$UPDATE private.sso_disclosure_grants SET remembered = false$$, '42501', 'sso_append_only', 'a receipt cannot lose its mark');
SELECT ok(NOT has_function_privilege(r, f, 'EXECUTE'), r || ' cannot execute ' || f)
  FROM unnest(ARRAY['anon', 'authenticated', 'sso_signer']) r, unnest(ARRAY[
    'public.sso_consent_remembered(uuid,uuid,uuid,text,bigint,text)',
    'public.sso_record_consent(uuid,uuid,uuid,uuid,text,text,bigint,boolean,text,boolean)']) f;
SELECT ok(has_function_privilege('service_role', f, 'EXECUTE'), 'service_role can execute ' || f)
  FROM unnest(ARRAY[
    'public.sso_consent_remembered(uuid,uuid,uuid,text,bigint,text)',
    'public.sso_record_consent(uuid,uuid,uuid,uuid,text,text,bigint,boolean,text,boolean)']) f;
SELECT is(to_regprocedure('public.sso_record_consent(uuid,uuid,uuid,uuid,text,text,bigint,boolean)'), NULL::regprocedure,
  'one consent function is left, so calls by argument name are clear');
SELECT * FROM finish();
ROLLBACK;
