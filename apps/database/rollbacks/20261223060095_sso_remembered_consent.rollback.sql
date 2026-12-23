-- Rollback of 20261223060095_sso_remembered_consent.sql.
-- Publish a Web version that asks on every sign-in first: one that sends the
-- new arguments cannot record consent after this file.
-- Receipts and audit events stay. The four receipt columns go, so a reapply
-- remembers nobody and everyone is asked again. The audit table is append-only,
-- so its wider event list stays too, and with it which sign-ins were remembered.
-- Run it before the rollbacks of 20261223060094 and 20261223060093: the first of
-- them would otherwise add a second sso_record_consent beside the one dropped here.
-- 20261223060093 states a shorter event list, so it cannot be reapplied once a
-- 'consent.remembered' event exists: add that event to its list first.
-- Run it at a quiet time: it locks the receipts table, and lock_timeout ends it
-- after five seconds if it cannot get it.

set local lock_timeout = '5s';
set local statement_timeout = '60s';

DROP FUNCTION public.sso_record_consent(uuid, uuid, uuid, uuid, text, text, bigint, boolean, text, boolean);
DROP FUNCTION public.sso_consent_remembered(uuid, uuid, uuid, text, bigint, text);
CREATE FUNCTION public.sso_record_consent(p_ws_id uuid, p_client_id uuid, p_transaction_id uuid,
  p_actor_id uuid, p_browser_binding_hash text, p_session_binding_hash text,
  p_policy_revision bigint, p_approved boolean) RETURNS private.sso_disclosure_grants
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE v_transaction private.sso_transactions; v_grant private.sso_disclosure_grants;
BEGIN
  PERFORM private.sso_lock_client(p_ws_id, p_client_id, p_policy_revision);
  PERFORM private.sso_assert_assigned(p_ws_id, p_client_id, p_actor_id);
  v_transaction := private.sso_lock_transaction(p_ws_id, p_client_id, p_transaction_id, p_browser_binding_hash, p_policy_revision);
  IF v_transaction.actor_id IS NOT NULL THEN
    RAISE EXCEPTION USING errcode = 'PT409', message = 'sso_consent_recorded';
  END IF;
  IF p_session_binding_hash IS NULL OR p_session_binding_hash !~ '^[0-9a-f]{64}$' OR p_approved IS NULL THEN
    RAISE EXCEPTION USING errcode = '22023', message = 'sso_invalid_binding';
  END IF;
  IF v_transaction.starter_binding_hash IS NOT NULL
    AND v_transaction.starter_binding_hash IS DISTINCT FROM p_session_binding_hash THEN
    RAISE EXCEPTION USING errcode = '42501', message = 'sso_session_changed';
  END IF;
  INSERT INTO private.sso_disclosure_grants(ws_id, client_id, transaction_id, actor_id, policy_revision, approved)
    VALUES(p_ws_id, p_client_id, p_transaction_id, p_actor_id, p_policy_revision, p_approved) RETURNING * INTO v_grant;
  UPDATE private.sso_transactions SET starter_binding_hash = p_session_binding_hash, actor_id = p_actor_id, session_binding_hash = p_session_binding_hash,
    consumed_at = CASE WHEN NOT p_approved THEN clock_timestamp() END,
    outcome = CASE WHEN NOT p_approved THEN 'denied' END
    WHERE ws_id = p_ws_id AND client_id = p_client_id AND id = p_transaction_id;
  PERFORM private.sso_audit(p_ws_id, p_client_id, p_actor_id, p_transaction_id,
    CASE WHEN p_approved THEN 'consent.approved' ELSE 'consent.denied' END, p_policy_revision);
  RETURN v_grant;
END;
$$;
REVOKE ALL ON FUNCTION public.sso_record_consent(uuid, uuid, uuid, uuid, text, text, bigint, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sso_record_consent(uuid, uuid, uuid, uuid, text, text, bigint, boolean)
  TO service_role;

ALTER TABLE private.sso_disclosure_grants
  DROP CONSTRAINT sso_disclosure_remembered_check,
  DROP COLUMN session_binding_hash,
  DROP COLUMN claims_hash,
  DROP COLUMN assignment_revision,
  DROP COLUMN remembered;

CREATE OR REPLACE FUNCTION public.sso_read_own_disclosures(p_ws_id uuid)
RETURNS SETOF private.sso_disclosure_grants LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT g.* FROM private.sso_disclosure_grants g
    WHERE g.ws_id = p_ws_id AND g.actor_id = (SELECT auth.uid()) ORDER BY g.created_at DESC LIMIT 100;
$$;
REVOKE ALL ON FUNCTION public.sso_read_own_disclosures(uuid) FROM PUBLIC, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): public.sso_read_own_disclosures(uuid) review=sso-remembered-20261224
GRANT EXECUTE ON FUNCTION public.sso_read_own_disclosures(uuid) TO authenticated;
