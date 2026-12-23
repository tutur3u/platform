-- Rollback of 20261223060094_sso_conflict_code.sql.
-- Turn the SAML flag off first. The web app understands both codes.
-- Run the rollback of 20261223060095 before it, if that migration is applied.
-- Run it before the rollback of 20261223060093, which drops four of them. That
-- rollback also works without this one. Whoever reapplies 20261223060093 must
-- reapply 20261223060094 after it.

set local lock_timeout = '5s';

-- tuturuuu: no-grant (internal)
CREATE OR REPLACE FUNCTION private.sso_lock_transaction(p_ws_id uuid, p_client_id uuid, p_transaction_id uuid,
  p_browser_binding_hash text, p_revision bigint) RETURNS private.sso_transactions
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE v_transaction private.sso_transactions;
BEGIN
  SELECT t.* INTO v_transaction FROM private.sso_transactions t
    WHERE t.ws_id = p_ws_id AND t.client_id = p_client_id AND t.id = p_transaction_id
      AND t.browser_binding_hash = p_browser_binding_hash AND t.policy_revision = p_revision FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING errcode = '42501', message = 'sso_forbidden';
  END IF;
  IF v_transaction.consumed_at IS NOT NULL OR v_transaction.expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION USING errcode = '40001', message = 'sso_transaction_unavailable';
  END IF;
  RETURN v_transaction;
END;
$$;

CREATE OR REPLACE FUNCTION public.sso_bind_transaction(p_ws_id uuid, p_client_id uuid, p_transaction_id uuid,
  p_actor_id uuid, p_browser_binding_hash text, p_session_binding_hash text, p_policy_revision bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE v_transaction private.sso_transactions;
BEGIN
  IF p_actor_id IS NULL OR p_session_binding_hash IS NULL OR p_session_binding_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION USING errcode = '22023', message = 'sso_invalid_binding';
  END IF;
  v_transaction := private.sso_lock_transaction(p_ws_id, p_client_id, p_transaction_id,
    p_browser_binding_hash, p_policy_revision);
  IF v_transaction.actor_id IS NOT NULL THEN
    RAISE EXCEPTION USING errcode = '40001', message = 'sso_consent_recorded';
  END IF;
  IF v_transaction.starter_binding_hash IS NOT NULL
    AND v_transaction.starter_binding_hash IS DISTINCT FROM p_session_binding_hash THEN
    PERFORM public.sso_reject_transaction(p_ws_id, p_client_id, p_transaction_id,
      p_browser_binding_hash, p_actor_id, p_policy_revision);
    RETURN false;
  END IF;
  UPDATE private.sso_transactions SET starter_binding_hash = p_session_binding_hash
    WHERE id = p_transaction_id AND ws_id = p_ws_id AND client_id = p_client_id;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.sso_record_consent(p_ws_id uuid, p_client_id uuid, p_transaction_id uuid,
  p_actor_id uuid, p_browser_binding_hash text, p_session_binding_hash text,
  p_policy_revision bigint, p_approved boolean) RETURNS private.sso_disclosure_grants
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE v_transaction private.sso_transactions; v_grant private.sso_disclosure_grants;
BEGIN
  PERFORM private.sso_lock_client(p_ws_id, p_client_id, p_policy_revision);
  PERFORM private.sso_assert_assigned(p_ws_id, p_client_id, p_actor_id);
  v_transaction := private.sso_lock_transaction(p_ws_id, p_client_id, p_transaction_id, p_browser_binding_hash, p_policy_revision);
  IF v_transaction.actor_id IS NOT NULL THEN
    RAISE EXCEPTION USING errcode = '40001', message = 'sso_consent_recorded';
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

CREATE OR REPLACE FUNCTION public.sso_finalize_issuance(p_ws_id uuid, p_client_id uuid, p_transaction_id uuid,
  p_actor_id uuid, p_policy_revision bigint, p_key_id uuid, p_key_revision bigint)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE v_transaction private.sso_transactions;
BEGIN
  PERFORM private.sso_lock_client(p_ws_id, p_client_id, p_policy_revision);
  PERFORM private.sso_assert_assigned(p_ws_id, p_client_id, p_actor_id);
  PERFORM 1 FROM private.sso_signing_keys k WHERE k.ws_id = p_ws_id AND k.client_id = p_client_id
    AND k.id = p_key_id AND k.revision = p_key_revision AND k.status = 'active'
    AND k.not_before <= clock_timestamp() AND k.not_after > clock_timestamp() FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION USING errcode = '42501', message = 'sso_forbidden'; END IF;
  SELECT t.* INTO v_transaction FROM private.sso_transactions t WHERE t.ws_id = p_ws_id
    AND t.client_id = p_client_id AND t.id = p_transaction_id AND t.actor_id = p_actor_id
    AND t.policy_revision = p_policy_revision AND t.outcome = 'approved'
    AND t.expires_at > clock_timestamp() AND t.consumed_at > clock_timestamp() - interval '5 seconds'
    FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT 1 FROM private.sso_audit_events a WHERE a.transaction_id = p_transaction_id
    AND a.ws_id = p_ws_id AND a.client_id = p_client_id AND a.event_type IN ('issuance.signed', 'issuance.failed')) THEN
    RAISE EXCEPTION USING errcode = '40001', message = 'sso_transaction_unavailable';
  END IF;
  RETURN public.sso_append_audit(p_ws_id, p_client_id, p_transaction_id, p_actor_id, 'issuance.signed', p_policy_revision);
END;
$$;

CREATE OR REPLACE FUNCTION public.sso_reject_transaction(p_ws_id uuid, p_client_id uuid, p_transaction_id uuid,
  p_browser_binding_hash text, p_actor_id uuid DEFAULT NULL, p_policy_revision bigint DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE private.sso_transactions SET consumed_at = clock_timestamp(), outcome = 'denied'
    WHERE ws_id = p_ws_id AND client_id = p_client_id AND id = p_transaction_id
      AND browser_binding_hash = p_browser_binding_hash AND policy_revision = p_policy_revision
      AND consumed_at IS NULL AND actor_id IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION USING errcode = '40001', message = 'sso_transaction_unavailable'; END IF;
  RETURN private.sso_audit(p_ws_id, p_client_id, p_actor_id, p_transaction_id, 'issuance.failed', p_policy_revision);
END;
$$;

CREATE OR REPLACE FUNCTION public.sso_manage_client(p_ws_id uuid, p_actor_id uuid,
  p_client_id uuid, p_expected_revision bigint, p_display_name text,
  p_approved_email_domains text[], p_entity_id text, p_acs_urls text[], p_enabled boolean DEFAULT false)
RETURNS private.sso_clients LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE v_client private.sso_clients;
BEGIN
  PERFORM private.sso_assert_manager(p_ws_id, p_actor_id);
  IF p_client_id IS NULL THEN
    IF p_expected_revision IS DISTINCT FROM 0 OR p_enabled IS DISTINCT FROM false THEN
      RAISE EXCEPTION USING errcode = '22023', message = 'sso_create_disabled';
    END IF;
    INSERT INTO private.sso_clients(ws_id, display_name, approved_email_domains, created_by)
      VALUES(p_ws_id, p_display_name, p_approved_email_domains, p_actor_id) RETURNING * INTO v_client;
    INSERT INTO private.sso_saml_clients(ws_id, client_id, entity_id, acs_urls)
      VALUES(p_ws_id, v_client.id, p_entity_id, p_acs_urls);
    PERFORM private.sso_audit(p_ws_id, v_client.id, p_actor_id, NULL, 'client.created', v_client.policy_revision);
  ELSE
    UPDATE private.sso_clients SET display_name = p_display_name, enabled = p_enabled,
      approved_email_domains = p_approved_email_domains, policy_revision = policy_revision + 1, updated_at = clock_timestamp()
      WHERE ws_id = p_ws_id AND id = p_client_id AND policy_revision = p_expected_revision RETURNING * INTO v_client;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING errcode = '40001', message = 'sso_revision_conflict';
    END IF;
    UPDATE private.sso_saml_clients SET entity_id = p_entity_id, acs_urls = p_acs_urls
      WHERE ws_id = p_ws_id AND client_id = p_client_id;
    PERFORM private.sso_audit(p_ws_id, v_client.id, p_actor_id, NULL, 'client.updated', v_client.policy_revision);
  END IF;
  RETURN v_client;
END;
$$;

CREATE OR REPLACE FUNCTION public.sso_set_assignment(p_ws_id uuid, p_client_id uuid,
  p_actor_id uuid, p_user_id uuid, p_expected_revision bigint, p_active boolean)
RETURNS private.sso_assignments LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE v_revision bigint; v_assignment private.sso_assignments;
BEGIN
  PERFORM private.sso_assert_manager(p_ws_id, p_actor_id);
  SELECT c.policy_revision INTO v_revision FROM private.sso_clients c
    WHERE c.ws_id = p_ws_id AND c.id = p_client_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING errcode = '42501', message = 'sso_forbidden';
  END IF;
  IF p_active IS TRUE THEN
    PERFORM 1 FROM public.workspace_members m WHERE m.ws_id = p_ws_id
      AND m.user_id = p_user_id AND m.type = 'MEMBER' FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING errcode = '42501', message = 'sso_forbidden';
    END IF;
  END IF;
  IF p_expected_revision = 0 THEN
    INSERT INTO private.sso_assignments(ws_id, client_id, user_id, active, created_by)
      VALUES(p_ws_id, p_client_id, p_user_id, p_active, p_actor_id) RETURNING * INTO v_assignment;
  ELSE
    UPDATE private.sso_assignments SET active = p_active, revision = revision + 1
      WHERE ws_id = p_ws_id AND client_id = p_client_id AND user_id = p_user_id
        AND revision = p_expected_revision RETURNING * INTO v_assignment;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING errcode = '40001', message = 'sso_revision_conflict';
    END IF;
  END IF;
  PERFORM private.sso_audit(p_ws_id, p_client_id, p_actor_id, NULL, 'assignment.updated', v_revision);
  RETURN v_assignment;
END;
$$;

CREATE OR REPLACE FUNCTION public.sso_set_client_enabled(p_ws_id uuid, p_actor_id uuid,
  p_client_id uuid, p_expected_revision bigint, p_enabled boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE v_client private.sso_clients;
BEGIN
  PERFORM private.sso_assert_manager(p_ws_id, p_actor_id);
  SELECT * INTO v_client FROM private.sso_clients
    WHERE ws_id=p_ws_id AND id=p_client_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING errcode = '42501', message = 'sso_forbidden';
  END IF;
  IF p_enabled AND NOT EXISTS (SELECT 1 FROM private.sso_saml_clients
    WHERE ws_id=p_ws_id AND client_id=p_client_id AND request_signing_mode IS NOT NULL) THEN
    RAISE EXCEPTION USING errcode = '22023', message = 'sso_invalid_profile';
  END IF;
  UPDATE private.sso_clients SET enabled=p_enabled, policy_revision=policy_revision+1,
    updated_at=clock_timestamp() WHERE ws_id=p_ws_id AND id=p_client_id
    AND policy_revision=p_expected_revision RETURNING * INTO v_client;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING errcode = '40001', message = 'sso_revision_conflict';
  END IF;
  PERFORM private.sso_audit(p_ws_id,p_client_id,p_actor_id,NULL,'client.updated',v_client.policy_revision);
  RETURN jsonb_build_object('id',v_client.id,'revision',v_client.policy_revision);
END;
$$;

CREATE OR REPLACE FUNCTION public.sso_assign_person(p_ws_id uuid, p_actor_id uuid, p_client_id uuid,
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

CREATE OR REPLACE FUNCTION public.sso_approve_email(p_ws_id uuid, p_actor_id uuid, p_client_id uuid,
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

CREATE OR REPLACE FUNCTION public.sso_register_signing_key(p_ws_id uuid, p_actor_id uuid, p_client_id uuid,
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

CREATE OR REPLACE FUNCTION public.sso_change_signing_key(p_ws_id uuid, p_actor_id uuid, p_client_id uuid,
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

REVOKE ALL ON FUNCTION private.sso_lock_transaction(uuid, uuid, uuid, text, bigint)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.sso_bind_transaction(uuid, uuid, uuid, uuid, text, text, bigint),
  public.sso_record_consent(uuid, uuid, uuid, uuid, text, text, bigint, boolean),
  public.sso_finalize_issuance(uuid, uuid, uuid, uuid, bigint, uuid, bigint),
  public.sso_reject_transaction(uuid, uuid, uuid, text, uuid, bigint),
  public.sso_manage_client(uuid, uuid, uuid, bigint, text, text[], text, text[], boolean),
  public.sso_set_assignment(uuid, uuid, uuid, uuid, bigint, boolean),
  public.sso_set_client_enabled(uuid, uuid, uuid, bigint, boolean),
  public.sso_assign_person(uuid, uuid, uuid, uuid, bigint, text),
  public.sso_approve_email(uuid, uuid, uuid, uuid, bigint, text),
  public.sso_register_signing_key(uuid, uuid, uuid, text, text, timestamptz, timestamptz),
  public.sso_change_signing_key(uuid, uuid, uuid, text, bigint, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sso_bind_transaction(uuid, uuid, uuid, uuid, text, text, bigint),
  public.sso_record_consent(uuid, uuid, uuid, uuid, text, text, bigint, boolean),
  public.sso_finalize_issuance(uuid, uuid, uuid, uuid, bigint, uuid, bigint),
  public.sso_reject_transaction(uuid, uuid, uuid, text, uuid, bigint),
  public.sso_manage_client(uuid, uuid, uuid, bigint, text, text[], text, text[], boolean),
  public.sso_set_assignment(uuid, uuid, uuid, uuid, bigint, boolean),
  public.sso_set_client_enabled(uuid, uuid, uuid, bigint, boolean),
  public.sso_assign_person(uuid, uuid, uuid, uuid, bigint, text),
  public.sso_approve_email(uuid, uuid, uuid, uuid, bigint, text),
  public.sso_register_signing_key(uuid, uuid, uuid, text, text, timestamptz, timestamptz),
  public.sso_change_signing_key(uuid, uuid, uuid, text, bigint, text)
  TO service_role;
