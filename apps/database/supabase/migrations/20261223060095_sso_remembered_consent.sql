-- One approval counts for the rest of its signed-in session. A later sign-in to
-- the same client in the same session goes on without asking, while everything
-- the person approved is unchanged:
--
-- - the client's policy revision, so its endpoints, NameID format and domains;
-- - the person's shared values, compared through a keyed hash the server makes;
-- - the person's assignment;
-- - their last answer: a denial in the session ends an earlier approval.
--
-- Signing out ends it, because the next session has another binding. Every
-- sign-in still writes its own receipt and audit event, and a remembered one is
-- marked as such. Assignment, address, membership and expiry checks are the same
-- on both paths.
--
-- Web never offers this for a request that forces authentication, and records an
-- approval of such a request without its values, so the next sign-in asks.
--
-- Receipts written before this file carry no session or values, so they are
-- never remembered. Existing callers keep working: the new arguments default to
-- "asked, and not to be remembered".
-- Rollback: apps/database/rollbacks/20261223060095_sso_remembered_consent.rollback.sql

set local lock_timeout = '5s';
set local statement_timeout = '60s';

ALTER TABLE private.sso_disclosure_grants
  ADD COLUMN session_binding_hash text CHECK (session_binding_hash ~ '^[0-9a-f]{64}$'),
  ADD COLUMN claims_hash text CHECK (claims_hash ~ '^[0-9a-f]{64}$'),
  ADD COLUMN assignment_revision bigint CHECK (assignment_revision > 0),
  ADD COLUMN remembered boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT sso_disclosure_remembered_check CHECK (NOT remembered OR (approved AND claims_hash IS NOT NULL));
CREATE INDEX sso_disclosure_session_idx ON private.sso_disclosure_grants(client_id, actor_id, session_binding_hash, created_at DESC)
  WHERE NOT remembered;

ALTER TABLE private.sso_audit_events
  DROP CONSTRAINT sso_audit_events_event_type_check,
  ADD CONSTRAINT sso_audit_events_event_type_check CHECK (event_type IN ('client.created', 'client.updated',
    'assignment.updated', 'transaction.created', 'transaction.consumed',
    'consent.approved', 'consent.denied', 'consent.remembered', 'issuance.failed', 'issuance.signed',
    'key.registered', 'key.promoted', 'key.retired', 'key.revoked', 'email.approved'));

-- Reads the last answer the person gave in this session, never a remembered
-- receipt. A removed and renewed assignment starts at revision 1 again, so its
-- creation time counts too.
CREATE FUNCTION public.sso_consent_remembered(p_ws_id uuid, p_client_id uuid, p_actor_id uuid,
  p_session_binding_hash text, p_policy_revision bigint, p_claims_hash text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT COALESCE((SELECT g.approved AND g.policy_revision = p_policy_revision AND g.claims_hash = p_claims_hash
      AND EXISTS (SELECT 1 FROM private.sso_assignments a WHERE a.ws_id = g.ws_id AND a.client_id = g.client_id
        AND a.user_id = g.actor_id AND a.active AND a.revision = g.assignment_revision AND a.created_at <= g.created_at)
    FROM private.sso_disclosure_grants g
    WHERE g.ws_id = p_ws_id AND g.client_id = p_client_id AND g.actor_id = p_actor_id
      AND g.session_binding_hash = p_session_binding_hash AND NOT g.remembered
    ORDER BY g.created_at DESC LIMIT 1), false);
$$;

-- Replaced rather than overloaded: two candidates would make calls by argument
-- name ambiguous.
DROP FUNCTION public.sso_record_consent(uuid, uuid, uuid, uuid, text, text, bigint, boolean);
CREATE FUNCTION public.sso_record_consent(p_ws_id uuid, p_client_id uuid, p_transaction_id uuid,
  p_actor_id uuid, p_browser_binding_hash text, p_session_binding_hash text,
  p_policy_revision bigint, p_approved boolean, p_claims_hash text DEFAULT NULL, p_remembered boolean DEFAULT false)
RETURNS private.sso_disclosure_grants LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE v_transaction private.sso_transactions; v_grant private.sso_disclosure_grants;
BEGIN
  PERFORM private.sso_lock_client(p_ws_id, p_client_id, p_policy_revision);
  PERFORM private.sso_assert_assigned(p_ws_id, p_client_id, p_actor_id);
  v_transaction := private.sso_lock_transaction(p_ws_id, p_client_id, p_transaction_id, p_browser_binding_hash, p_policy_revision);
  IF v_transaction.actor_id IS NOT NULL THEN
    RAISE EXCEPTION USING errcode = 'PT409', message = 'sso_consent_recorded';
  END IF;
  IF p_session_binding_hash IS NULL OR p_session_binding_hash !~ '^[0-9a-f]{64}$'
    OR p_approved IS NULL OR p_remembered IS NULL THEN
    RAISE EXCEPTION USING errcode = '22023', message = 'sso_invalid_binding';
  END IF;
  IF v_transaction.starter_binding_hash IS NOT NULL
    AND v_transaction.starter_binding_hash IS DISTINCT FROM p_session_binding_hash THEN
    RAISE EXCEPTION USING errcode = '42501', message = 'sso_session_changed';
  END IF;
  -- The caller says that nobody was asked; only an earlier answer allows that.
  IF p_remembered AND (NOT p_approved OR public.sso_consent_remembered(p_ws_id, p_client_id, p_actor_id,
    p_session_binding_hash, p_policy_revision, p_claims_hash) IS NOT TRUE) THEN
    RAISE EXCEPTION USING errcode = '42501', message = 'sso_consent_required';
  END IF;
  INSERT INTO private.sso_disclosure_grants(ws_id, client_id, transaction_id, actor_id, policy_revision, approved,
    session_binding_hash, claims_hash, assignment_revision, remembered, created_at)
    SELECT p_ws_id, p_client_id, p_transaction_id, p_actor_id, p_policy_revision, p_approved,
      p_session_binding_hash, p_claims_hash, a.revision, p_remembered, clock_timestamp()
    FROM private.sso_assignments a
    WHERE a.ws_id = p_ws_id AND a.client_id = p_client_id AND a.user_id = p_actor_id
    RETURNING * INTO STRICT v_grant;
  UPDATE private.sso_transactions SET starter_binding_hash = p_session_binding_hash, actor_id = p_actor_id, session_binding_hash = p_session_binding_hash,
    consumed_at = CASE WHEN NOT p_approved THEN clock_timestamp() END,
    outcome = CASE WHEN NOT p_approved THEN 'denied' END
    WHERE ws_id = p_ws_id AND client_id = p_client_id AND id = p_transaction_id;
  PERFORM private.sso_audit(p_ws_id, p_client_id, p_actor_id, p_transaction_id,
    CASE WHEN p_remembered THEN 'consent.remembered' WHEN p_approved THEN 'consent.approved' ELSE 'consent.denied' END,
    p_policy_revision);
  RETURN v_grant;
END;
$$;

-- People read their own receipts. The session binding and the hash of the shared
-- values stay on the server, so those two columns are always empty here.
CREATE OR REPLACE FUNCTION public.sso_read_own_disclosures(p_ws_id uuid)
RETURNS SETOF private.sso_disclosure_grants LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT g.id, g.ws_id, g.client_id, g.transaction_id, g.actor_id, g.policy_revision, g.approved,
      g.attribute_names, g.created_at, NULL::text, NULL::text, g.assignment_revision, g.remembered
    FROM private.sso_disclosure_grants g
    WHERE g.ws_id = p_ws_id AND g.actor_id = (SELECT auth.uid()) ORDER BY g.created_at DESC LIMIT 100;
$$;

REVOKE ALL ON FUNCTION public.sso_read_own_disclosures(uuid) FROM PUBLIC, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): public.sso_read_own_disclosures(uuid) review=sso-remembered-20261224
GRANT EXECUTE ON FUNCTION public.sso_read_own_disclosures(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.sso_consent_remembered(uuid, uuid, uuid, text, bigint, text),
  public.sso_record_consent(uuid, uuid, uuid, uuid, text, text, bigint, boolean, text, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sso_consent_remembered(uuid, uuid, uuid, text, bigint, text),
  public.sso_record_consent(uuid, uuid, uuid, uuid, text, text, bigint, boolean, text, boolean)
  TO service_role;
