-- What the first SAML pilot needs from the database:
--
-- 1. Approved addresses. A manager approves an address by naming a person with
--    the address on screen, or afterwards with sso_approve_email. Nothing else
--    does: this file approves nobody, so people named before it need a manager's
--    approval. If a person's Auth email changes, every sign-in is refused until
--    a manager approves the new address. An address belongs to
--    one person at a client for good: it is never handed to anyone else and
--    never used again after it is replaced. The address must also be in one of
--    the client's approved domains, compared exactly. Service providers match
--    people by email, so both rules hold for either NameID format.
-- 2. Email NameID, chosen per client; persistent stays the default. A named
--    person's pairwise subject is created with the assignment, so a request
--    without AllowCreate="true" succeeds for them and still creates nothing for
--    anyone else.
-- 3. Audited functions that register, promote and revoke a public signing
--    certificate. The database never holds a private key.
-- 4. Removal of old sign-in transactions, because anyone can start one.
--
-- Existing callers keep working: the save function's new argument defaults to
-- persistent, and the projections only gain keys.
-- Apply it at a quiet time: the foreign keys to auth.users hold a lock that
-- makes sign-ins wait until it commits, and lock_timeout ends it after five
-- seconds if it cannot get one.
-- Rollback: apps/database/rollbacks/20261223060093_sso_pilot_readiness.rollback.sql

set local lock_timeout = '5s';
set local statement_timeout = '60s';

ALTER TABLE private.sso_saml_clients
  DROP CONSTRAINT sso_saml_clients_name_id_format_check,
  ADD CONSTRAINT sso_saml_clients_name_id_format_check CHECK (name_id_format IN (
    'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent',
    'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress'));
ALTER TABLE private.sso_audit_events
  DROP CONSTRAINT sso_audit_events_event_type_check,
  ADD CONSTRAINT sso_audit_events_event_type_check CHECK (event_type IN ('client.created', 'client.updated',
    'assignment.updated', 'transaction.created', 'transaction.consumed',
    'consent.approved', 'consent.denied', 'issuance.failed', 'issuance.signed',
    'key.registered', 'key.promoted', 'key.retired', 'key.revoked', 'email.approved'));

-- Rows outlive the person (user_id becomes NULL) so the address stays taken.
-- The rollback keeps this table, so it may already exist.
CREATE TABLE IF NOT EXISTS private.sso_approved_emails (
  ws_id uuid NOT NULL,
  client_id uuid NOT NULL,
  email text NOT NULL CHECK (email = lower(email) AND length(email) BETWEEN 3 AND 320),
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'retired')),
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  approved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  retired_at timestamptz,
  CHECK ((status = 'retired') = (retired_at IS NOT NULL)),
  PRIMARY KEY (ws_id, client_id, email),
  FOREIGN KEY (ws_id, client_id) REFERENCES private.sso_clients(ws_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS sso_one_active_email ON private.sso_approved_emails(ws_id, client_id, user_id)
  WHERE status = 'active';
CREATE INDEX IF NOT EXISTS sso_approved_emails_user_idx ON private.sso_approved_emails(user_id);
CREATE INDEX IF NOT EXISTS sso_approved_emails_approver_idx ON private.sso_approved_emails(approved_by);
ALTER TABLE private.sso_approved_emails ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.sso_approved_emails FORCE ROW LEVEL SECURITY;
REVOKE ALL ON private.sso_approved_emails FROM PUBLIC, anon, authenticated, service_role;

-- True only when the person's current, confirmed Auth email is their approved
-- address and its domain equals one of the client's approved domains. Auth sets
-- is_sso_user only for accounts from an inbound SAML connection, and those are
-- refused. Google, Microsoft, Apple and GitHub accounts are not refused, although
-- their provider vouched for the address.
-- tuturuuu: no-grant (internal)
CREATE FUNCTION private.sso_email_approved(p_ws_id uuid, p_client_id uuid, p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM auth.users u
    JOIN private.sso_approved_emails e ON e.ws_id = p_ws_id AND e.client_id = p_client_id
      AND e.user_id = u.id AND e.status = 'active' AND e.email = lower(u.email)
    JOIN private.sso_clients c ON c.ws_id = p_ws_id AND c.id = p_client_id
      AND substring(e.email FROM '@([^@]+)$') = ANY(c.approved_email_domains)
    WHERE u.id = p_user_id AND u.email_confirmed_at IS NOT NULL AND u.is_sso_user IS NOT TRUE);
$$;

-- Runs inside the consuming transaction, so a refusal also undoes the consume
-- and no caller can approve a sign-in around it.
-- tuturuuu: no-grant (trigger)
CREATE FUNCTION private.sso_require_approved_email() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF private.sso_email_approved(NEW.ws_id, NEW.client_id, NEW.actor_id) IS NOT TRUE THEN
    RAISE EXCEPTION USING errcode = '42501', message = 'sso_email_review_required';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sso_require_approved_email BEFORE UPDATE OF outcome ON private.sso_transactions
  FOR EACH ROW WHEN (NEW.outcome = 'approved' AND OLD.outcome IS DISTINCT FROM 'approved')
  EXECUTE FUNCTION private.sso_require_approved_email();

-- Anyone can start a sign-in while a client is enabled, and nothing uses a
-- transaction after it expires: a request older than five minutes is refused, and
-- receipts and audit events keep the ID without the row. Each start therefore
-- removes up to two that expired over a day ago. It also adds one, so after a burst
-- the table shrinks by one row per later start: 100,000 old rows need about
-- 100,000 more starts. This limits growth; it does not clear a burst. SKIP LOCKED
-- keeps a start from waiting for another. now() is stable, so the index on
-- expires_at ends the search at the first newer row; clock_timestamp() is volatile
-- and would read the whole table whenever fewer than two old rows are left.
-- tuturuuu: no-grant (trigger)
CREATE FUNCTION private.sso_remove_old_transactions() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  DELETE FROM private.sso_transactions WHERE id = ANY(ARRAY(
    SELECT t.id FROM private.sso_transactions t WHERE t.expires_at < now() - interval '1 day'
      ORDER BY t.expires_at LIMIT 2 FOR UPDATE SKIP LOCKED));
  RETURN NULL;
END;
$$;
CREATE TRIGGER sso_remove_old_transactions AFTER INSERT ON private.sso_transactions
  FOR EACH STATEMENT EXECUTE FUNCTION private.sso_remove_old_transactions();

-- Creates the subject only. An assignment names a person, not an address, so
-- it approves none.
-- tuturuuu: no-grant (trigger)
CREATE FUNCTION private.sso_prepare_assigned_person() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO private.sso_subjects(ws_id, client_id, user_id)
    VALUES(NEW.ws_id, NEW.client_id, NEW.user_id)
    ON CONFLICT (ws_id, client_id, user_id) DO NOTHING;
  RETURN NULL;
END;
$$;
CREATE TRIGGER sso_prepare_assigned_person AFTER INSERT OR UPDATE OF active ON private.sso_assignments
  FOR EACH ROW WHEN (NEW.active) EXECUTE FUNCTION private.sso_prepare_assigned_person();
INSERT INTO private.sso_subjects(ws_id, client_id, user_id)
  SELECT a.ws_id, a.client_id, a.user_id FROM private.sso_assignments a WHERE a.active
  ON CONFLICT (ws_id, client_id, user_id) DO NOTHING;
REVOKE ALL ON FUNCTION private.sso_email_approved(uuid, uuid, uuid),
  private.sso_require_approved_email(), private.sso_prepare_assigned_person(),
  private.sso_remove_old_transactions()
  FROM PUBLIC, anon, authenticated, service_role;

-- Replaced rather than overloaded: two candidates would make calls by argument
-- name ambiguous.
DROP FUNCTION public.sso_save_saml_client(uuid, uuid, bigint, text, text[], text, text, text, text, boolean, uuid);
CREATE FUNCTION public.sso_save_saml_client(p_ws_id uuid, p_actor_id uuid,
  p_expected_revision bigint, p_display_name text,
  p_approved_email_domains text[], p_entity_id text, p_acs_url text,
  p_request_signing_mode text, p_sp_certificate text DEFAULT NULL, p_enabled boolean DEFAULT false, p_client_id uuid DEFAULT NULL,
  p_name_id_format text DEFAULT 'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE v_client private.sso_clients;
BEGIN
  IF p_request_signing_mode IS NULL OR p_request_signing_mode NOT IN ('unsigned', 'required') THEN
    RAISE EXCEPTION USING errcode = '22023', message = 'sso_invalid_profile';
  END IF;
  SELECT * INTO v_client FROM public.sso_manage_client(p_ws_id, p_actor_id,
    p_client_id, p_expected_revision, p_display_name, p_approved_email_domains,
    p_entity_id, ARRAY[p_acs_url], p_enabled);
  UPDATE private.sso_saml_clients SET request_signing_mode = p_request_signing_mode,
    sp_certificate = p_sp_certificate, name_id_format = p_name_id_format WHERE ws_id = p_ws_id AND client_id = v_client.id;
  RETURN jsonb_build_object('id', v_client.id, 'revision', v_client.policy_revision);
END;
$$;
REVOKE ALL ON FUNCTION public.sso_save_saml_client(uuid, uuid, bigint, text, text[], text, text, text, text, boolean, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sso_save_saml_client(uuid, uuid, bigint, text, text[], text, text, text, text, boolean, uuid, text)
  TO service_role;

CREATE OR REPLACE FUNCTION public.sso_issuance_snapshot(p_client_id uuid, p_actor_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object(
    'client', to_jsonb(c), 'saml', to_jsonb(s), 'key', to_jsonb(k),
    'member', EXISTS (SELECT 1 FROM public.workspace_members m WHERE m.ws_id = c.ws_id
      AND m.user_id = p_actor_id AND m.type = 'MEMBER'),
    'assigned', EXISTS (SELECT 1 FROM private.sso_assignments a WHERE a.ws_id = c.ws_id
      AND a.client_id = c.id AND a.user_id = p_actor_id AND a.active),
    'email_approved', private.sso_email_approved(c.ws_id, c.id, p_actor_id))
  FROM private.sso_clients c
  JOIN public.workspaces w ON w.id = c.ws_id AND NOT w.personal AND w.deleted IS NOT TRUE
  JOIN private.sso_saml_clients s ON s.ws_id = c.ws_id AND s.client_id = c.id
  JOIN private.sso_signing_keys k ON k.ws_id = c.ws_id AND k.client_id = c.id
    AND k.status = 'active' AND k.not_before <= clock_timestamp() AND k.not_after > clock_timestamp()
  WHERE c.id = p_client_id AND c.enabled;
$$;

CREATE OR REPLACE FUNCTION public.sso_management_detail(p_ws_id uuid, p_actor_id uuid, p_client_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM private.sso_assert_manager(p_ws_id, p_actor_id);
  PERFORM 1 FROM private.sso_clients WHERE ws_id = p_ws_id AND id = p_client_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING errcode = '42501', message = 'sso_forbidden';
  END IF;
  RETURN jsonb_build_object(
    'members', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'userId', m.user_id, 'displayName', u.display_name,
      -- Only a confirmed address: it is what sso_assign_person accepts.
      'email', CASE WHEN i.email_confirmed_at IS NOT NULL THEN lower(i.email) END,
      'active', COALESCE(a.active, false), 'revision', COALESCE(a.revision, 0))
      ORDER BY m.user_id) FROM public.workspace_members m
      LEFT JOIN public.users u ON u.id = m.user_id
      LEFT JOIN auth.users i ON i.id = m.user_id
      LEFT JOIN private.sso_assignments a ON a.ws_id = m.ws_id
        AND a.client_id = p_client_id AND a.user_id = m.user_id
      WHERE m.ws_id = p_ws_id AND m.type = 'MEMBER'), '[]'::jsonb),
    'keys', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'kid', k.kid, 'status', k.status, 'revision', k.revision, 'publicCertificate', k.public_certificate,
      'notBefore', k.not_before, 'notAfter', k.not_after, 'createdAt', k.created_at,
      'activatedAt', k.activated_at, 'retiredAt', k.retired_at, 'revokedAt', k.revoked_at)
      ORDER BY k.created_at DESC) FROM private.sso_signing_keys k
      WHERE k.ws_id = p_ws_id AND k.client_id = p_client_id), '[]'::jsonb),
    'audit', COALESCE((SELECT jsonb_agg(to_jsonb(e) ORDER BY e."createdAt" DESC) FROM (
      SELECT id, event_type AS "eventType", policy_revision AS revision, created_at AS "createdAt"
      FROM private.sso_audit_events WHERE ws_id = p_ws_id AND client_id = p_client_id
      ORDER BY created_at DESC, id DESC LIMIT 50) e), '[]'::jsonb),
    'emailReviews', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'userId', a.user_id, 'approvedEmail', b.email, 'currentEmail', lower(u.email),
      'revision', COALESCE(b.revision, 0),
      'approvable', u.email IS NOT NULL AND u.email_confirmed_at IS NOT NULL
        AND substring(lower(u.email) FROM '@([^@]+)$') = ANY(c.approved_email_domains)
        AND NOT EXISTS (SELECT 1 FROM private.sso_approved_emails x WHERE x.ws_id = p_ws_id
          AND x.client_id = p_client_id AND x.email = lower(u.email)))
      ORDER BY a.user_id) FROM private.sso_assignments a
      JOIN private.sso_clients c ON c.ws_id = a.ws_id AND c.id = a.client_id
      JOIN auth.users u ON u.id = a.user_id
      LEFT JOIN private.sso_approved_emails b ON b.ws_id = a.ws_id AND b.client_id = a.client_id
        AND b.user_id = a.user_id AND b.status = 'active'
      WHERE a.ws_id = p_ws_id AND a.client_id = p_client_id AND a.active
        AND NOT private.sso_email_approved(a.ws_id, a.client_id, a.user_id)),
      '[]'::jsonb));
END;
$$;

-- The signer checks the approved address and reads the NameID format itself, so
-- a web Worker with stale or wrong data cannot have a changed address or another
-- format signed. It is no defence against a holder of the service-role key, who
-- can change Auth accounts and call the management functions. What still binds
-- such a caller is the signer's own key map (service provider, endpoint and email
-- domains), its daily budget and its stop fence.
CREATE OR REPLACE FUNCTION public.sso_signer_confirm_transaction(p_transaction_id uuid,
  p_client_id uuid, p_kid text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object(
    'client_id', c.id,
    'acs_url', t.acs_url,
    'sp_entity_id', s.entity_id,
    'in_response_to', t.in_response_to,
    'subject', j.subject,
    'email', u.email,
    'given_name', u.raw_user_meta_data->>'given_name',
    'family_name', u.raw_user_meta_data->>'family_name',
    'kid', k.kid,
    'name_id_format', s.name_id_format)
  FROM private.sso_transactions t
  JOIN private.sso_clients c ON c.ws_id = t.ws_id AND c.id = t.client_id
    AND c.enabled AND c.protocol = 'saml' AND c.policy_revision = t.policy_revision
  JOIN public.workspaces w ON w.id = c.ws_id AND NOT w.personal AND w.deleted IS NOT TRUE
  JOIN private.sso_saml_clients s ON s.ws_id = c.ws_id AND s.client_id = c.id
    AND t.acs_url = ANY(s.acs_urls)
  JOIN public.workspace_members m ON m.ws_id = t.ws_id AND m.user_id = t.actor_id
    AND m.type = 'MEMBER'
  JOIN private.sso_assignments a ON a.ws_id = t.ws_id AND a.client_id = t.client_id
    AND a.user_id = t.actor_id AND a.active
  JOIN private.sso_subjects j ON j.ws_id = t.ws_id AND j.client_id = t.client_id
    AND j.user_id = t.actor_id
  JOIN auth.users u ON u.id = t.actor_id
  JOIN private.sso_signing_keys k ON k.ws_id = c.ws_id AND k.client_id = c.id
    AND k.status = 'active' AND k.kid = p_kid
    AND k.not_before <= clock_timestamp() AND k.not_after > clock_timestamp()
  WHERE t.id = p_transaction_id AND t.client_id = p_client_id
    AND t.outcome = 'approved' AND t.consumed_at IS NOT NULL
    AND t.consumed_at > clock_timestamp() - interval '5 seconds'
    AND t.expires_at > clock_timestamp()
    AND u.email IS NOT NULL AND u.email_confirmed_at IS NOT NULL
    AND u.is_anonymous IS NOT TRUE AND u.deleted_at IS NULL
    AND (u.banned_until IS NULL OR u.banned_until <= clock_timestamp())
    AND jsonb_typeof(u.raw_user_meta_data->'given_name') = 'string'
    AND jsonb_typeof(u.raw_user_meta_data->'family_name') = 'string'
    AND private.sso_email_approved(t.ws_id, t.client_id, t.actor_id)
    AND NOT EXISTS (SELECT 1 FROM private.sso_audit_events e
      WHERE e.ws_id = t.ws_id AND e.client_id = t.client_id AND e.transaction_id = t.id
        AND e.event_type IN ('issuance.signed', 'issuance.failed'));
$$;

-- Replacing a function keeps its rights. They are stated again for the reader and
-- for the SQL guards, which read each file alone.
REVOKE ALL ON FUNCTION public.sso_issuance_snapshot(uuid, uuid),
  public.sso_management_detail(uuid, uuid, uuid),
  public.sso_signer_confirm_transaction(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sso_issuance_snapshot(uuid, uuid),
  public.sso_management_detail(uuid, uuid, uuid) TO service_role;
-- tuturuuu: reviewed(function-grant): public.sso_signer_confirm_transaction(uuid,uuid,text) review=sso-pilot-20261224
GRANT EXECUTE ON FUNCTION public.sso_signer_confirm_transaction(uuid, uuid, text) TO sso_signer;

-- Names a person and approves the address the manager saw. Any other address, an
-- unconfirmed one or one outside the approved domains refuses the whole change. ON CONFLICT keeps an earlier
-- approval and leaves a used address with its owner; the person then needs
-- sso_approve_email.
CREATE FUNCTION public.sso_assign_person(p_ws_id uuid, p_actor_id uuid, p_client_id uuid,
  p_user_id uuid, p_expected_revision bigint, p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  -- Checks the manager, locks the client and checks membership and revision.
  PERFORM public.sso_set_assignment(p_ws_id, p_client_id, p_actor_id, p_user_id, p_expected_revision, true);
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_user_id
    AND lower(u.email) = p_email AND u.email_confirmed_at IS NOT NULL) THEN
    RAISE EXCEPTION USING errcode = '40001', message = 'sso_revision_conflict';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM private.sso_clients c WHERE c.ws_id = p_ws_id AND c.id = p_client_id
    AND substring(p_email FROM '@([^@]+)$') = ANY(c.approved_email_domains)) THEN
    RAISE EXCEPTION USING errcode = '22023', message = 'sso_email_not_approvable';
  END IF;
  INSERT INTO private.sso_approved_emails(ws_id, client_id, email, user_id, approved_by)
    VALUES(p_ws_id, p_client_id, p_email, p_user_id, p_actor_id) ON CONFLICT DO NOTHING;
  IF FOUND THEN
    PERFORM private.sso_audit(p_ws_id, p_client_id, p_actor_id, NULL, 'email.approved', c.policy_revision)
      FROM private.sso_clients c WHERE c.ws_id = p_ws_id AND c.id = p_client_id;
  END IF;
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- Approves a named person's current address after a change, or when naming them
-- approved none. The caller names the address it reviewed, so a second change
-- after the review is not approved. Revision 0 means the person
-- has no approved address yet.
CREATE FUNCTION public.sso_approve_email(p_ws_id uuid, p_actor_id uuid, p_client_id uuid,
  p_user_id uuid, p_expected_revision bigint, p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE v_client private.sso_clients; v_revision bigint;
BEGIN
  PERFORM private.sso_assert_manager(p_ws_id, p_actor_id);
  SELECT c.* INTO v_client FROM private.sso_clients c
    WHERE c.ws_id = p_ws_id AND c.id = p_client_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING errcode = '42501', message = 'sso_forbidden';
  END IF;
  PERFORM private.sso_assert_assigned(p_ws_id, p_client_id, p_user_id);
  IF p_email IS NULL OR p_expected_revision IS NULL
    OR substring(p_email FROM '@([^@]+)$') = ANY(v_client.approved_email_domains) IS NOT TRUE
    OR EXISTS (SELECT 1 FROM private.sso_approved_emails e WHERE e.ws_id = p_ws_id
      AND e.client_id = p_client_id AND e.email = p_email) THEN
    RAISE EXCEPTION USING errcode = '22023', message = 'sso_email_not_approvable';
  END IF;
  SELECT e.revision INTO v_revision FROM private.sso_approved_emails e WHERE e.ws_id = p_ws_id
    AND e.client_id = p_client_id AND e.user_id = p_user_id AND e.status = 'active';
  IF COALESCE(v_revision, 0) <> p_expected_revision OR NOT EXISTS (SELECT 1 FROM auth.users u
    WHERE u.id = p_user_id AND lower(u.email) = p_email AND u.email_confirmed_at IS NOT NULL) THEN
    RAISE EXCEPTION USING errcode = '40001', message = 'sso_revision_conflict';
  END IF;
  UPDATE private.sso_approved_emails e SET status = 'retired', retired_at = clock_timestamp(),
    revision = e.revision + 1 WHERE e.ws_id = p_ws_id AND e.client_id = p_client_id
      AND e.user_id = p_user_id AND e.status = 'active';
  INSERT INTO private.sso_approved_emails(ws_id, client_id, email, user_id, approved_by)
    VALUES(p_ws_id, p_client_id, p_email, p_user_id, p_actor_id);
  PERFORM private.sso_audit(p_ws_id, p_client_id, p_actor_id, NULL, 'email.approved', v_client.policy_revision);
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- Metadata publishes the active certificate and at most two others, and fails
-- closed on more, so registration stops at that limit.
CREATE FUNCTION public.sso_register_signing_key(p_ws_id uuid, p_actor_id uuid, p_client_id uuid,
  p_kid text, p_public_certificate text, p_not_before timestamptz, p_not_after timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE v_policy_revision bigint; v_key private.sso_signing_keys;
BEGIN
  PERFORM private.sso_assert_manager(p_ws_id, p_actor_id);
  SELECT c.policy_revision INTO v_policy_revision FROM private.sso_clients c
    WHERE c.ws_id = p_ws_id AND c.id = p_client_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING errcode = '42501', message = 'sso_forbidden';
  END IF;
  IF p_kid IS NULL OR p_kid !~ '^[a-z0-9-]{1,63}$' OR p_not_after IS NULL
    OR p_not_after <= clock_timestamp() THEN
    RAISE EXCEPTION USING errcode = '22023', message = 'sso_invalid_key';
  END IF;
  IF (SELECT count(*) FROM private.sso_signing_keys k WHERE k.ws_id = p_ws_id
    AND k.client_id = p_client_id AND (k.status = 'pending' OR (k.status = 'retiring'
      AND k.retired_at > clock_timestamp() - interval '1 day'))) >= 2 THEN
    RAISE EXCEPTION USING errcode = '40001', message = 'sso_too_many_keys';
  END IF;
  INSERT INTO private.sso_signing_keys(ws_id, client_id, kid, public_certificate, not_before, not_after)
    VALUES(p_ws_id, p_client_id, p_kid, p_public_certificate, p_not_before, p_not_after)
    RETURNING * INTO v_key;
  PERFORM private.sso_audit(p_ws_id, p_client_id, p_actor_id, NULL, 'key.registered', v_policy_revision);
  RETURN jsonb_build_object('kid', v_key.kid, 'status', v_key.status, 'revision', v_key.revision);
END;
$$;

-- 'promote' makes a pending key the signing key and retires the one it
-- replaces. 'revoke' ends trust in a key; revoking the active key stops every
-- sign-in for the client until another key is promoted.
CREATE FUNCTION public.sso_change_signing_key(p_ws_id uuid, p_actor_id uuid, p_client_id uuid,
  p_kid text, p_expected_revision bigint, p_action text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE v_policy_revision bigint; v_key private.sso_signing_keys;
BEGIN
  PERFORM private.sso_assert_manager(p_ws_id, p_actor_id);
  SELECT c.policy_revision INTO v_policy_revision FROM private.sso_clients c
    WHERE c.ws_id = p_ws_id AND c.id = p_client_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING errcode = '42501', message = 'sso_forbidden';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('promote', 'revoke') THEN
    RAISE EXCEPTION USING errcode = '22023', message = 'sso_invalid_key';
  END IF;
  SELECT k.* INTO v_key FROM private.sso_signing_keys k WHERE k.ws_id = p_ws_id
    AND k.client_id = p_client_id AND k.kid = p_kid AND k.revision = p_expected_revision FOR UPDATE;
  IF NOT FOUND OR v_key.status = 'revoked' OR (p_action = 'promote' AND v_key.status <> 'pending') THEN
    RAISE EXCEPTION USING errcode = '40001', message = 'sso_revision_conflict';
  END IF;
  IF p_action = 'promote' THEN
    IF v_key.not_before > clock_timestamp() OR v_key.not_after <= clock_timestamp() THEN
      RAISE EXCEPTION USING errcode = '22023', message = 'sso_invalid_key';
    END IF;
    UPDATE private.sso_signing_keys k SET status = 'retiring', retired_at = clock_timestamp(),
      revision = k.revision + 1
      WHERE k.ws_id = p_ws_id AND k.client_id = p_client_id AND k.status = 'active';
    IF FOUND THEN
      PERFORM private.sso_audit(p_ws_id, p_client_id, p_actor_id, NULL, 'key.retired', v_policy_revision);
    END IF;
    UPDATE private.sso_signing_keys k SET status = 'active', activated_at = clock_timestamp(),
      revision = k.revision + 1 WHERE k.id = v_key.id RETURNING k.* INTO v_key;
    PERFORM private.sso_audit(p_ws_id, p_client_id, p_actor_id, NULL, 'key.promoted', v_policy_revision);
  ELSE
    UPDATE private.sso_signing_keys k SET status = 'revoked', revoked_at = clock_timestamp(),
      revision = k.revision + 1 WHERE k.id = v_key.id RETURNING k.* INTO v_key;
    PERFORM private.sso_audit(p_ws_id, p_client_id, p_actor_id, NULL, 'key.revoked', v_policy_revision);
  END IF;
  RETURN jsonb_build_object('kid', v_key.kid, 'status', v_key.status, 'revision', v_key.revision);
END;
$$;
REVOKE ALL ON FUNCTION public.sso_assign_person(uuid, uuid, uuid, uuid, bigint, text),
  public.sso_approve_email(uuid, uuid, uuid, uuid, bigint, text),
  public.sso_register_signing_key(uuid, uuid, uuid, text, text, timestamptz, timestamptz),
  public.sso_change_signing_key(uuid, uuid, uuid, text, bigint, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sso_assign_person(uuid, uuid, uuid, uuid, bigint, text),
  public.sso_approve_email(uuid, uuid, uuid, uuid, bigint, text),
  public.sso_register_signing_key(uuid, uuid, uuid, text, text, timestamptz, timestamptz),
  public.sso_change_signing_key(uuid, uuid, uuid, text, bigint, text) TO service_role;
