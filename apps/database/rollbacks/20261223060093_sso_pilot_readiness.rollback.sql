-- Rollback of 20261223060093_sso_pilot_readiness.sql.
-- Turn the SAML flag off first. Clients on email NameID are disabled and set
-- to persistent, because the earlier schema allows nothing else. While rolled
-- back, no address is checked. The approved-address table stays, unused, so
-- approvals and used addresses survive a reapply; the migration itself approves
-- nobody. Registered keys, created subjects and audit events
-- stay: they are valid under the earlier schema, and the audit table is
-- append-only, so its wider event list stays too.
-- Run it at a quiet time: it locks the SSO tables, and lock_timeout ends it
-- after five seconds if it cannot get them. The statements that block every
-- reader of a table come last, so that lock is held only until the commit.

set local lock_timeout = '5s';
set local statement_timeout = '60s';

DROP FUNCTION public.sso_change_signing_key(uuid, uuid, uuid, text, bigint, text);
DROP FUNCTION public.sso_register_signing_key(uuid, uuid, uuid, text, text, timestamptz, timestamptz);
DROP FUNCTION public.sso_assign_person(uuid, uuid, uuid, uuid, bigint, text);
DROP FUNCTION public.sso_approve_email(uuid, uuid, uuid, uuid, bigint, text);
DROP FUNCTION public.sso_save_saml_client(uuid, uuid, bigint, text, text[], text, text, text, text, boolean, uuid, text);
CREATE FUNCTION public.sso_save_saml_client(p_ws_id uuid, p_actor_id uuid,
  p_expected_revision bigint, p_display_name text,
  p_approved_email_domains text[], p_entity_id text, p_acs_url text,
  p_request_signing_mode text, p_sp_certificate text DEFAULT NULL, p_enabled boolean DEFAULT false, p_client_id uuid DEFAULT NULL)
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
    sp_certificate = p_sp_certificate WHERE ws_id = p_ws_id AND client_id = v_client.id;
  RETURN jsonb_build_object('id', v_client.id, 'revision', v_client.policy_revision);
END;
$$;
REVOKE ALL ON FUNCTION public.sso_save_saml_client(uuid, uuid, bigint, text, text[], text, text, text, text, boolean, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sso_save_saml_client(uuid, uuid, bigint, text, text[], text, text, text, text, boolean, uuid)
  TO service_role;
CREATE OR REPLACE FUNCTION public.sso_issuance_snapshot(p_client_id uuid, p_actor_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object(
    'client', to_jsonb(c), 'saml', to_jsonb(s), 'key', to_jsonb(k),
    'member', EXISTS (SELECT 1 FROM public.workspace_members m WHERE m.ws_id = c.ws_id
      AND m.user_id = p_actor_id AND m.type = 'MEMBER'),
    'assigned', EXISTS (SELECT 1 FROM private.sso_assignments a WHERE a.ws_id = c.ws_id
      AND a.client_id = c.id AND a.user_id = p_actor_id AND a.active))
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
      'active', COALESCE(a.active, false), 'revision', COALESCE(a.revision, 0))
      ORDER BY m.user_id) FROM public.workspace_members m
      LEFT JOIN public.users u ON u.id = m.user_id
      LEFT JOIN private.sso_assignments a ON a.ws_id = m.ws_id
        AND a.client_id = p_client_id AND a.user_id = m.user_id
      WHERE m.ws_id = p_ws_id AND m.type = 'MEMBER'), '[]'::jsonb),
    'keys', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'kid', k.kid, 'status', k.status, 'publicCertificate', k.public_certificate,
      'notBefore', k.not_before, 'notAfter', k.not_after, 'createdAt', k.created_at,
      'activatedAt', k.activated_at, 'retiredAt', k.retired_at, 'revokedAt', k.revoked_at)
      ORDER BY k.created_at DESC) FROM private.sso_signing_keys k
      WHERE k.ws_id = p_ws_id AND k.client_id = p_client_id), '[]'::jsonb),
    'audit', COALESCE((SELECT jsonb_agg(to_jsonb(e) ORDER BY e."createdAt" DESC) FROM (
      SELECT id, event_type AS "eventType", policy_revision AS revision, created_at AS "createdAt"
      FROM private.sso_audit_events WHERE ws_id = p_ws_id AND client_id = p_client_id
      ORDER BY created_at DESC, id DESC LIMIT 50) e), '[]'::jsonb));
END;
$$;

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
    'kid', k.kid)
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
    AND NOT EXISTS (SELECT 1 FROM private.sso_audit_events e
      WHERE e.ws_id = t.ws_id AND e.client_id = t.client_id AND e.transaction_id = t.id
        AND e.event_type IN ('issuance.signed', 'issuance.failed'));
$$;
REVOKE ALL ON FUNCTION public.sso_issuance_snapshot(uuid, uuid),
  public.sso_management_detail(uuid, uuid, uuid),
  public.sso_signer_confirm_transaction(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sso_issuance_snapshot(uuid, uuid),
  public.sso_management_detail(uuid, uuid, uuid) TO service_role;
-- tuturuuu: reviewed(function-grant): public.sso_signer_confirm_transaction(uuid,uuid,text) review=sso-pilot-20261224
GRANT EXECUTE ON FUNCTION public.sso_signer_confirm_transaction(uuid, uuid, text) TO sso_signer;

UPDATE private.sso_clients c SET enabled = false, policy_revision = c.policy_revision + 1,
  updated_at = clock_timestamp()
  FROM private.sso_saml_clients s WHERE s.ws_id = c.ws_id AND s.client_id = c.id
    AND s.name_id_format <> 'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent';
UPDATE private.sso_saml_clients
  SET name_id_format = 'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent'
  WHERE name_id_format <> 'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent';

-- Strong locks from here to the end.
DROP TRIGGER sso_prepare_assigned_person ON private.sso_assignments;
DROP FUNCTION private.sso_prepare_assigned_person();
DROP TRIGGER sso_remove_old_transactions ON private.sso_transactions;
DROP FUNCTION private.sso_remove_old_transactions();
DROP TRIGGER sso_require_approved_email ON private.sso_transactions;
DROP FUNCTION private.sso_require_approved_email();
DROP FUNCTION private.sso_email_approved(uuid, uuid, uuid);
ALTER TABLE private.sso_saml_clients
  DROP CONSTRAINT sso_saml_clients_name_id_format_check,
  ADD CONSTRAINT sso_saml_clients_name_id_format_check
    CHECK (name_id_format = 'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent');
