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
 ('00000000-0000-4000-8000-000000009301', 'manager@pilot.test', now()),
 ('00000000-0000-4000-8000-000000009302', 'person@pilot.test', now()),
 ('00000000-0000-4000-8000-000000009303', 'later@pilot.test', NULL),
 ('00000000-0000-4000-8000-000000009304', 'person@sub.pilot.test', now()),
 ('00000000-0000-4000-8000-000000009305', 'person@pilot.test.evil.test', now()),
 ('00000000-0000-4000-8000-000000009306', 'person@notpilot.test', now()),
 ('00000000-0000-4000-8000-000000009307', 'unnamed@pilot.test', now()),
 ('00000000-0000-4000-8000-000000009309', 'unseen@pilot.test', now());
reset role;
SET LOCAL search_path = public, extensions;
INSERT INTO public.users(id) SELECT id FROM auth.users WHERE id::text LIKE '%00930_' ON CONFLICT DO NOTHING;
INSERT INTO public.workspaces(id, name, personal, creator_id) VALUES
 ('00000000-0000-4000-8000-000000009311', 'SSO pilot fixture', false, '00000000-0000-4000-8000-000000009301');
INSERT INTO public.workspace_members(ws_id, user_id, type)
 SELECT '00000000-0000-4000-8000-000000009311', id, 'MEMBER' FROM auth.users
  WHERE id::text LIKE '%00930_' AND id <> '00000000-0000-4000-8000-000000009301';
UPDATE public.workspace_default_permissions SET enabled = false
  WHERE ws_id = '00000000-0000-4000-8000-000000009311';
CREATE TEMP TABLE pf AS SELECT
 '00000000-0000-4000-8000-000000009311'::uuid ws,
 '00000000-0000-4000-8000-000000009301'::uuid manager,
 '00000000-0000-4000-8000-000000009302'::uuid person,
 '00000000-0000-4000-8000-000000009303'::uuid later,
 '00000000-0000-4000-8000-000000009309'::uuid unseen,
 NULL::uuid client;

-- Client profile: an opaque entity ID, the default format and the email choice.
UPDATE pf SET client = (SELECT (public.sso_save_saml_client(ws, manager, 0, 'Pilot', ARRAY['pilot.test'],
  'aBcD1234efGH', 'https://sp.pilot.test/acs/aBcD1234efGH', 'unsigned')->>'id')::uuid FROM pf);
SELECT is((SELECT name_id_format FROM private.sso_saml_clients s, pf WHERE s.client_id = pf.client),
  'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent', 'persistent is the default NameID format');
SELECT throws_ok($$SELECT public.sso_save_saml_client(ws, manager, 1, 'Pilot', ARRAY['pilot.test'], 'aBcD1234efGH',
  'https://sp.pilot.test/acs/aBcD1234efGH', 'unsigned', NULL, false, client,
  'urn:oasis:names:tc:SAML:2.0:nameid-format:transient') FROM pf$$, '23514', NULL, 'any other NameID format is refused');
SELECT is((public.sso_save_saml_client(ws, manager, 1, 'Pilot', ARRAY['pilot.test'], 'aBcD1234efGH',
  'https://sp.pilot.test/acs/aBcD1234efGH', 'unsigned', NULL, false, client,
  'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress')->>'revision')::integer, 2,
  'a manager can choose email NameID for one client') FROM pf;
SELECT is((public.sso_set_client_enabled(ws, manager, client, 2, true)->>'revision')::integer, 3, 'pilot client enabled') FROM pf;

-- p_allow_create is false throughout: assignment alone must be enough.
CREATE FUNCTION pg_temp.approve_login(p_label text, p_user uuid) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v pf; v_id uuid; v_revision bigint;
BEGIN
  SELECT * INTO v FROM pf;
  SELECT policy_revision INTO v_revision FROM private.sso_clients WHERE id = v.client;
  v_id := (public.sso_create_transaction(v.ws, v.client, v_revision, p_label,
    encode(extensions.digest(p_label, 'sha256'), 'hex'), repeat('b', 64), NULL,
    'https://sp.pilot.test/acs/aBcD1234efGH', clock_timestamp() + interval '4 minutes', false)).id;
  PERFORM public.sso_record_consent(v.ws, v.client, v_id, p_user, repeat('b', 64), repeat('e', 64), v_revision, true);
  RETURN v_id;
END;
$$;
CREATE FUNCTION pg_temp.login(p_label text, p_user uuid) RETURNS text LANGUAGE sql AS $$
  SELECT (public.sso_consume_transaction(v.ws, v.client, pg_temp.approve_login(p_label, p_user), p_user,
    repeat('b', 64), repeat('e', 64), c.policy_revision)).subject
  FROM pf v JOIN private.sso_clients c ON c.id = v.client;
$$;
CREATE FUNCTION pg_temp.approved(p_user uuid) RETURNS boolean LANGUAGE sql AS $$
  SELECT private.sso_email_approved(ws, client, p_user) FROM pf;
$$;

-- Names a person the way the settings page does: with the address it shows.
CREATE FUNCTION pg_temp.name_person(p_ws uuid, p_actor uuid, p_client uuid, p_user uuid, p_revision bigint DEFAULT 0)
RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.sso_assign_person(p_ws, p_actor, p_client, p_user, p_revision,
    (SELECT lower(email) FROM auth.users WHERE id = p_user));
$$;

-- Naming a person approves the address the manager saw, and no other.
SELECT throws_ok($$SELECT pg_temp.login('_unnamed', '00000000-0000-4000-8000-000000009307')$$,
  '42501', 'sso_forbidden', 'a member nobody named is refused');
SELECT throws_ok(format($$SELECT public.sso_assign_person(ws, manager, client, %L, 0, %L) FROM pf$$, u, e),
  'PT409', 'sso_revision_conflict', label)
  FROM (VALUES ('00000000-0000-4000-8000-000000009302', 'other@pilot.test', 'naming a person with another address is refused'),
    ('00000000-0000-4000-8000-000000009302', NULL, 'naming a person without an address is refused'),
    ('00000000-0000-4000-8000-000000009303', 'later@pilot.test', 'naming a person with an unconfirmed address is refused')) v(u, e, label);
SELECT throws_ok($$SELECT public.sso_assign_person(ws, person, client, person, 0, 'person@pilot.test') FROM pf$$,
  '42501', 'sso_forbidden', 'only a manager names a person');
SELECT is((SELECT count(*)::integer FROM private.sso_assignments a, pf WHERE a.client_id = pf.client)
  + (SELECT count(*)::integer FROM private.sso_approved_emails e, pf WHERE e.client_id = pf.client), 0,
  'a refused naming stores neither the person nor an address');
SELECT pg_temp.name_person(ws, manager, client, person) FROM pf;
SELECT is((SELECT e.email || ':' || (e.approved_by = pf.manager) FROM private.sso_approved_emails e, pf WHERE e.client_id = pf.client),
  'person@pilot.test:true', 'naming a person approves the address the manager saw');
SELECT is((SELECT count(*)::integer FROM private.sso_subjects s, pf WHERE s.client_id = pf.client), 1,
  'naming a person creates their subject and nobody else''s');
SELECT matches(pg_temp.login('_first', person), '^[0-9a-f]{64}$',
  'a named person signs in the first time without AllowCreate') FROM pf;
SELECT is((public.sso_issuance_snapshot(client, person)->>'email_approved'), NULL,
  'no snapshot without an active signing key') FROM pf;

-- An assignment written without an address approves none.
SELECT public.sso_set_assignment(ws, client, manager, unseen, 0, true) FROM pf;
SELECT is(pg_temp.approved(unseen), false, 'an assignment alone approves no address') FROM pf;
SELECT throws_ok($$SELECT pg_temp.login('_unseen', unseen) FROM pf$$, '42501', 'sso_email_review_required',
  'an address no manager saw is refused');
SELECT is(r - 'userId', '{"approvedEmail":null,"currentEmail":"unseen@pilot.test","revision":0,"approvable":true}'::jsonb,
  'the address waits for a review') FROM pf, LATERAL jsonb_array_elements(
    public.sso_management_detail(ws, manager, client)->'emailReviews') r WHERE r->>'userId' = unseen::text;

-- A member of the workspace whom nobody named has no address to approve.
SELECT throws_ok($$SELECT public.sso_approve_email(ws, manager, client,
  '00000000-0000-4000-8000-000000009307', 0, 'unnamed@pilot.test') FROM pf$$,
  '42501', 'sso_forbidden', 'an address is not approved for someone not named');
SELECT is((SELECT count(*)::integer FROM private.sso_approved_emails WHERE email = 'unnamed@pilot.test'), 0,
  'the refusal stores no address');

-- Exact domain only.
SELECT throws_ok(format($$SELECT pg_temp.name_person(ws, manager, client, %L) FROM pf$$, u), '22023',
  'sso_email_not_approvable', 'naming refuses ' || label)
  FROM (VALUES ('00000000-0000-4000-8000-000000009304', 'a subdomain address'),
    ('00000000-0000-4000-8000-000000009305', 'an address that only starts with the domain'),
    ('00000000-0000-4000-8000-000000009306', 'an address that only ends with the domain')) v(u, label);
SELECT is((SELECT count(*)::integer FROM private.sso_assignments WHERE user_id::text ~ '930[456]$')
  + (SELECT count(*)::integer FROM private.sso_approved_emails WHERE user_id::text ~ '930[456]$'), 0,
  'a refused domain stores neither the person nor the address');
-- Rows written around the naming function are refused at sign-in as well.
SELECT public.sso_set_assignment(ws, client, manager, u, 0, true) FROM pf, unnest(ARRAY[
  '00000000-0000-4000-8000-000000009304', '00000000-0000-4000-8000-000000009305',
  '00000000-0000-4000-8000-000000009306']::uuid[]) u;
SELECT throws_ok($$SELECT public.sso_approve_email(ws, manager, client,
  '00000000-0000-4000-8000-000000009304', 0, 'person@sub.pilot.test') FROM pf$$,
  '22023', 'sso_email_not_approvable', 'a manager cannot approve an address outside the domain');
INSERT INTO private.sso_approved_emails(ws_id, client_id, email, user_id, approved_by)
  SELECT ws, client, u.email, u.id, manager FROM pf, auth.users u WHERE u.id::text ~ '930[456]$';
SELECT throws_ok(format($$SELECT pg_temp.login('_domain%s', '%s')$$, n, u), '42501', 'sso_email_review_required', label)
  FROM (VALUES (1, '00000000-0000-4000-8000-000000009304', 'a subdomain address is refused'),
    (2, '00000000-0000-4000-8000-000000009305', 'an address that only starts with the domain is refused'),
    (3, '00000000-0000-4000-8000-000000009306', 'an address that only ends with the domain is refused')) v(n, u, label);

-- Unconfirmed address at assignment.
SELECT public.sso_set_assignment(ws, client, manager, later, 0, true) FROM pf;
SELECT is((SELECT m->'email' FROM pf, LATERAL jsonb_array_elements(public.sso_management_detail(ws, manager, client)->'members') m
  WHERE m->>'userId' = later::text), 'null'::jsonb, 'the roster does not show an unconfirmed address');
SELECT throws_ok($$SELECT pg_temp.login('_unconfirmed', later) FROM pf$$, '42501', 'sso_email_review_required',
  'an unconfirmed address is refused');
SELECT throws_ok($$SELECT public.sso_approve_email(ws, manager, client, later, 0, 'later@pilot.test') FROM pf$$,
  'PT409', 'sso_revision_conflict', 'an unconfirmed address cannot be approved');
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
UPDATE auth.users SET email_confirmed_at = now() WHERE id = '00000000-0000-4000-8000-000000009303';
reset role;
SET LOCAL search_path = public, extensions;
SELECT is(pg_temp.approved(later), false, 'confirming later still needs a manager') FROM pf;
SELECT public.sso_approve_email(ws, manager, client, later, 0, 'later@pilot.test') FROM pf;
SELECT is(pg_temp.approved(later), true, 'a manager approves the confirmed address') FROM pf;

-- The clean-up removes a finished sign-in's transaction only. Its receipt and
-- audit events stay, and the removed transaction cannot be used again. A request
-- that old is refused before a transaction is created.
CREATE TEMP TABLE finished AS SELECT pg_temp.approve_login('_finished', later) id FROM pf;
SELECT public.sso_consume_transaction(ws, client, id, later, repeat('b', 64), repeat('e', 64), 3) FROM pf, finished;
CREATE FUNCTION pg_temp.history() RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(h, ' ' ORDER BY h) FROM (
    SELECT e.event_type || ':' || e.id FROM private.sso_audit_events e, finished f WHERE e.transaction_id = f.id
    UNION ALL SELECT 'receipt:' || g.id FROM private.sso_disclosure_grants g, finished f WHERE g.transaction_id = f.id) v(h);
$$;
CREATE TEMP TABLE finished_history AS SELECT pg_temp.history() h;
SELECT matches(h, '^consent.approved:\S+ receipt:\S+ transaction.consumed:\S+ transaction.created:\S+$',
  'a finished sign-in has a receipt and three audit events') FROM finished_history;
UPDATE private.sso_transactions SET created_at = created_at - interval '2 days', expires_at = expires_at - interval '2 days',
  consumed_at = consumed_at - interval '2 days' WHERE id = (SELECT id FROM finished);
SELECT pg_temp.approve_login('_after_finished', later) FROM pf;
SELECT is((SELECT count(*)::integer FROM private.sso_transactions t, finished f WHERE t.id = f.id), 0,
  'the clean-up removes the finished transaction');
SELECT is(pg_temp.history(), h, 'its receipt and audit events stay unchanged') FROM finished_history;
SELECT throws_ok($$SELECT public.sso_consume_transaction(ws, client, id, later, repeat('b', 64), repeat('e', 64), 3)
  FROM pf, finished$$, '42501', 'sso_forbidden', 'a removed transaction cannot be used again');

-- An account from an inbound SAML connection is refused.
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
UPDATE auth.users SET is_sso_user = true WHERE id = '00000000-0000-4000-8000-000000009303';
reset role;
SET LOCAL search_path = public, extensions;
SELECT is(pg_temp.approved(later), false, 'an account from an inbound SAML connection is not approved') FROM pf;
SELECT throws_ok($$SELECT pg_temp.login('_inbound', later) FROM pf$$, '42501', 'sso_email_review_required',
  'an account from an inbound SAML connection is refused');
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
UPDATE auth.users SET is_sso_user = false WHERE id = '00000000-0000-4000-8000-000000009303';
reset role;
SET LOCAL search_path = public, extensions;

-- A changed address stays blocked until a manager approves that exact address.
CREATE TEMP TABLE pending_login AS SELECT pg_temp.approve_login('_pending', person) id FROM pf;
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
UPDATE auth.users SET email = 'renamed@pilot.test' WHERE id = '00000000-0000-4000-8000-000000009302';
reset role;
SET LOCAL search_path = public, extensions;
SELECT throws_ok($$SELECT public.sso_consume_transaction(v.ws, v.client, p.id, v.person, repeat('b', 64),
  repeat('e', 64), 3) FROM pf v, pending_login p$$, '42501', 'sso_email_review_required',
  'an address changed after consent is refused');
SELECT is((SELECT consumed_at FROM private.sso_transactions WHERE id = (SELECT id FROM pending_login)), NULL::timestamptz,
  'the refusal consumes nothing');
SELECT public.sso_set_assignment(ws, client, manager, person, 1, false) FROM pf;
SELECT pg_temp.name_person(ws, manager, client, person, 2) FROM pf;
SELECT is(pg_temp.approved(person), false, 'naming the person again does not approve the new address') FROM pf;
SELECT is(r - 'userId', '{"approvedEmail":"person@pilot.test","currentEmail":"renamed@pilot.test","revision":1,"approvable":true}'::jsonb,
  'the review lists both addresses') FROM pf, LATERAL jsonb_array_elements(
    public.sso_management_detail(ws, manager, client)->'emailReviews') r WHERE r->>'userId' = person::text;
SELECT throws_ok($$SELECT public.sso_approve_email(ws, person, client, person, 1, 'renamed@pilot.test') FROM pf$$,
  '42501', 'sso_forbidden', 'the person cannot approve their own change without the permission');
SELECT throws_ok($$SELECT public.sso_approve_email(ws, manager, client, person, 1, 'other@pilot.test') FROM pf$$,
  'PT409', 'sso_revision_conflict', 'only the current address can be approved');
SELECT throws_ok($$SELECT public.sso_approve_email(ws, manager, client, person, 9, 'renamed@pilot.test') FROM pf$$,
  'PT409', 'sso_revision_conflict', 'a stale review is refused');
SELECT public.sso_approve_email(ws, manager, client, person, 1, 'renamed@pilot.test') FROM pf;
SELECT is(pg_temp.login('_renamed', person), (SELECT subject FROM private.sso_subjects s WHERE s.client_id = pf.client
  AND s.user_id = pf.person), 'the approved change keeps the same subject') FROM pf;

-- Old addresses are never used again, by the same person or anyone else.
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
UPDATE auth.users SET email = 'person@pilot.test' WHERE id = '00000000-0000-4000-8000-000000009303';
reset role;
SET LOCAL search_path = public, extensions;
SELECT throws_ok($$SELECT public.sso_approve_email(ws, manager, client, later, 1, 'person@pilot.test') FROM pf$$,
  '22023', 'sso_email_not_approvable', 'a replaced address cannot go to another person');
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
DELETE FROM auth.users WHERE id = '00000000-0000-4000-8000-000000009302';
reset role;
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
 ('00000000-0000-4000-8000-000000009308', 'renamed@pilot.test', now());
reset role;
SET LOCAL search_path = public, extensions;
INSERT INTO public.users(id) VALUES ('00000000-0000-4000-8000-000000009308') ON CONFLICT DO NOTHING;
INSERT INTO public.workspace_members(ws_id, user_id, type)
  SELECT ws, '00000000-0000-4000-8000-000000009308', 'MEMBER' FROM pf;
SELECT pg_temp.name_person(ws, manager, client, '00000000-0000-4000-8000-000000009308') FROM pf;
SELECT throws_ok($$SELECT pg_temp.login('_recycled', '00000000-0000-4000-8000-000000009308')$$,
  '42501', 'sso_email_review_required', 'an address of a deleted account is not reused by a new account');

-- Each start removes at most two transactions that expired over a day ago. One
-- statement adds all four, so it removes two of them itself. The next start could
-- remove two more, so without the day's margin it would also take the recent one,
-- which the event log may still need for its last entry.
INSERT INTO private.sso_transactions(ws_id, client_id, request_id_hash, in_response_to, handle_hash,
    browser_binding_hash, acs_url, policy_revision, created_at, expires_at)
  SELECT ws, client, encode(extensions.digest(label, 'sha256'), 'hex'), label,
    encode(extensions.digest(label, 'sha256'), 'hex'), repeat('b', 64), 'https://sp.pilot.test/acs/aBcD1234efGH', 3,
    clock_timestamp() - age, clock_timestamp() - age + interval '4 minutes'
  FROM pf, (VALUES ('_old1', interval '5 days'), ('_old2', interval '4 days'), ('_old3', interval '3 days'),
    ('_recent', interval '23 hours')) v(label, age);
CREATE FUNCTION pg_temp.kept() RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(t.in_response_to, ' ' ORDER BY t.expires_at) FROM private.sso_transactions t, pf
    WHERE t.client_id = pf.client AND t.in_response_to ~ '^_(old|recent)';
$$;
SELECT is(pg_temp.kept(), '_old3 _recent', 'a start removes the two oldest transactions and no more');
SELECT pg_temp.approve_login('_cleanup', later) FROM pf;
SELECT is(pg_temp.kept(), '_recent', 'a later start removes the rest and keeps one that expired within a day');
-- With nothing old to remove, the search must stop at once instead of reading
-- every row. The query comes from the function itself, not from a copy.
INSERT INTO private.sso_transactions(ws_id, client_id, request_id_hash, in_response_to, handle_hash,
    browser_binding_hash, acs_url, policy_revision, created_at, expires_at)
  SELECT ws, client, encode(extensions.digest('_many' || n, 'sha256'), 'hex'), '_many' || n,
    encode(extensions.digest('_many' || n, 'sha256'), 'hex'), repeat('b', 64), 'https://sp.pilot.test/acs/aBcD1234efGH', 3,
    clock_timestamp(), clock_timestamp() + interval '4 minutes' FROM pf, generate_series(1, 5000) n;
ANALYZE private.sso_transactions;
CREATE FUNCTION pg_temp.cleanup_plan() RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_query text; v_line text; v_plan text := '';
BEGIN
  SELECT substring(p.prosrc FROM 'ARRAY\((.*SKIP LOCKED)\)') INTO STRICT v_query FROM pg_proc p
    WHERE p.oid = 'private.sso_remove_old_transactions()'::regprocedure;
  FOR v_line IN EXECUTE 'EXPLAIN (COSTS OFF) ' || v_query LOOP
    v_plan := v_plan || v_line || E'\n';
  END LOOP;
  RETURN v_plan;
END;
$$;
SELECT matches(pg_temp.cleanup_plan(), 'Index Cond: \([^\n]*expires_at < ', 'the clean-up search is limited by the expiry index');
SELECT doesnt_match(pg_temp.cleanup_plan(), 'Seq Scan|Filter:', 'the clean-up search reads no unexpired rows');

-- Signing certificates.
CREATE FUNCTION pg_temp.cert(p text) RETURNS text LANGUAGE sql AS $$
  SELECT E'-----BEGIN CERTIFICATE-----\n' || p || E'\n-----END CERTIFICATE-----';
$$;
CREATE FUNCTION pg_temp.register(p_kid text, p_cert text, p_from interval DEFAULT '-1 hour') RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.sso_register_signing_key(ws, manager, client, p_kid, pg_temp.cert(p_cert),
    now() + p_from, now() + interval '30 days') FROM pf;
$$;
CREATE FUNCTION pg_temp.change(p_kid text, p_revision bigint, p_action text) RETURNS text LANGUAGE sql AS $$
  SELECT public.sso_change_signing_key(ws, manager, client, p_kid, p_revision, p_action)->>'status' FROM pf;
$$;
SELECT throws_ok($$SELECT public.sso_register_signing_key(ws, later, client, 'pilot-1', pg_temp.cert('AAAA'),
  now(), now() + interval '1 day') FROM pf$$, '42501', 'sso_forbidden', 'only a manager registers a key');
SELECT throws_ok($$SELECT pg_temp.register('Pilot_1', 'AAAA')$$, '22023', 'sso_invalid_key', 'kid must fit the signer''s form');
SELECT throws_ok($$SELECT public.sso_register_signing_key(ws, manager, client, 'pilot-1',
  E'-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----', now(), now() + interval '1 day') FROM pf$$,
  '23514', NULL, 'a private key is refused');
SELECT is(pg_temp.register('pilot-1', 'AAAA')->>'status', 'pending', 'a registered key does not sign');
SELECT is((SELECT public.sso_issuance_snapshot(client, later) FROM pf), NULL::jsonb, 'a pending key gives no snapshot');
SELECT is(pg_temp.change('pilot-1', 1, 'promote'), 'active', 'the first key is promoted');
SELECT is((SELECT public.sso_issuance_snapshot(client, later)->>'email_approved' FROM pf), 'false',
  'the snapshot reports an unapproved address');
SELECT is(pg_temp.register('pilot-2', 'BBBB')->>'status', 'pending', 'the next key is registered');
SELECT throws_ok($$SELECT pg_temp.change('pilot-2', 7, 'promote')$$, 'PT409', 'sso_revision_conflict', 'stale promotion is refused');
SELECT is(pg_temp.change('pilot-2', 1, 'promote'), 'active', 'the next key is promoted');
SELECT is((SELECT array_agg(k.kid || ':' || k.status ORDER BY k.kid) FROM private.sso_signing_keys k, pf
  WHERE k.client_id = pf.client), ARRAY['pilot-1:retiring', 'pilot-2:active'], 'promotion retires the key it replaces');
SELECT throws_ok($$SELECT pg_temp.change('pilot-1', 3, 'promote')$$, 'PT409', 'sso_revision_conflict', 'a retired key is not promoted again');
SELECT pg_temp.register('pilot-3', 'CCCC', '1 hour');
SELECT throws_ok($$SELECT pg_temp.change('pilot-3', 1, 'promote')$$, '22023', 'sso_invalid_key', 'a key is not promoted before it is valid');
SELECT throws_ok($$SELECT pg_temp.register('pilot-4', 'DDDD')$$, 'PT409', 'sso_too_many_keys', 'registration stops at the metadata limit');
SELECT is(pg_temp.change('pilot-2', 2, 'revoke'), 'revoked', 'the active key can be revoked');
SELECT is((SELECT public.sso_issuance_snapshot(client, later) FROM pf), NULL::jsonb, 'revoking the active key stops sign-in');
SELECT throws_ok($$SELECT pg_temp.change('pilot-2', 3, 'promote')$$, 'PT409', 'sso_revision_conflict', 'a revoked key stays revoked');
SELECT is((SELECT array_agg(DISTINCT event_type ORDER BY event_type) FROM private.sso_audit_events e, pf
  WHERE e.client_id = pf.client AND (e.event_type LIKE 'key.%' OR e.event_type LIKE 'email.%')),
  ARRAY['email.approved', 'key.promoted', 'key.registered', 'key.retired', 'key.revoked'], 'every change is audited');

-- Privileges.
SELECT ok(NOT has_function_privilege(r, f, 'EXECUTE'), r || ' cannot execute ' || f)
  FROM unnest(ARRAY['anon', 'authenticated', 'sso_signer']) r, unnest(ARRAY[
    'public.sso_approve_email(uuid,uuid,uuid,uuid,bigint,text)',
    'public.sso_assign_person(uuid,uuid,uuid,uuid,bigint,text)',
    'public.sso_register_signing_key(uuid,uuid,uuid,text,text,timestamptz,timestamptz)',
    'public.sso_change_signing_key(uuid,uuid,uuid,text,bigint,text)',
    'public.sso_save_saml_client(uuid,uuid,bigint,text,text[],text,text,text,text,boolean,uuid,text)']) f;
SELECT ok(NOT has_table_privilege(r, 'private.sso_approved_emails', 'SELECT,INSERT,UPDATE,DELETE'),
  r || ' has no direct approved_emails access') FROM unnest(ARRAY['anon', 'authenticated', 'service_role', 'sso_signer']) r;
SELECT ok(NOT has_function_privilege(r, 'private.sso_remove_old_transactions()', 'EXECUTE'),
  r || ' cannot execute the transaction clean-up') FROM unnest(ARRAY['anon', 'authenticated', 'service_role', 'sso_signer']) r;
SELECT ok(NOT has_function_privilege(r, 'private.sso_email_approved(uuid,uuid,uuid)', 'EXECUTE'),
  r || ' cannot execute the address check') FROM unnest(ARRAY['anon', 'authenticated', 'service_role', 'sso_signer']) r;
-- PT409 is the only conflict code.
SELECT is((SELECT count(*)::integer FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname IN ('public', 'private') AND p.proname LIKE 'sso\_%'
    AND p.prosrc ~* '40001|40P01|serialization_failure|deadlock_detected'),
  0, 'no SSO function uses another conflict code');
CREATE TEMP TABLE conflict_functions(signature text PRIMARY KEY);
INSERT INTO conflict_functions VALUES
  ('private.sso_lock_transaction(uuid,uuid,uuid,text,bigint)'),
  ('public.sso_bind_transaction(uuid,uuid,uuid,uuid,text,text,bigint)'),
  ('public.sso_record_consent(uuid,uuid,uuid,uuid,text,text,bigint,boolean,text,boolean)'),
  ('public.sso_finalize_issuance(uuid,uuid,uuid,uuid,bigint,uuid,bigint)'),
  ('public.sso_reject_transaction(uuid,uuid,uuid,text,uuid,bigint)'),
  ('public.sso_manage_client(uuid,uuid,uuid,bigint,text,text[],text,text[],boolean)'),
  ('public.sso_set_assignment(uuid,uuid,uuid,uuid,bigint,boolean)'),
  ('public.sso_set_client_enabled(uuid,uuid,uuid,bigint,boolean)'),
  ('public.sso_assign_person(uuid,uuid,uuid,uuid,bigint,text)'),
  ('public.sso_approve_email(uuid,uuid,uuid,uuid,bigint,text)'),
  ('public.sso_register_signing_key(uuid,uuid,uuid,text,text,timestamptz,timestamptz)'),
  ('public.sso_change_signing_key(uuid,uuid,uuid,text,bigint,text)');
SELECT ok((SELECT p.prosrc LIKE '%PT409%' AND p.prosecdef AND p.proconfig = ARRAY['search_path=pg_catalog, pg_temp']
    AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
    AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
    AND has_function_privilege('service_role', p.oid, 'EXECUTE') = (c.signature LIKE 'public.%')
  FROM pg_proc p WHERE p.oid = to_regprocedure(c.signature)),
  c.signature || ' answers a conflict with PT409 and keeps its rights and search path')
  FROM conflict_functions c ORDER BY c.signature;
SELECT * FROM finish();
ROLLBACK;
