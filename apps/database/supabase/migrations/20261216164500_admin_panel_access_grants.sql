-- Scoped Admin panel access: section grants for staff and auditors, plus an
-- append-only audit log of grants, revokes, page views and refused writes.
-- Only the Admin server reads or writes these tables, through the service role;
-- browser roles have no table or function access.
-- Rollback: apps/database/rollbacks/20261216164500_admin_panel_access_grants.rollback.sql
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TABLE private.admin_panel_access_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL CHECK (
    email = lower(btrim(email))
    AND length(email) <= 320
    AND email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  ),
  -- Bound when the grantee's account exists with this confirmed email, or on
  -- their first Admin request after confirming it.
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  role text NOT NULL CHECK (role IN ('staff', 'auditor', 'custom')),
  -- Section ids come from the Admin section catalog
  -- (apps/admin/src/lib/admin-access/sections.ts); a new section needs both.
  sections text[] NOT NULL CHECK (
    cardinality(sections) BETWEEN 1 AND 16
    AND array_position(sections, NULL) IS NULL
    AND sections <@ ARRAY['deployments', 'billing', 'audit_logs', 'changelog']::text[]
  ),
  can_write boolean NOT NULL DEFAULT false,
  expires_at timestamptz,
  note text CHECK (note IS NULL OR length(note) <= 500),
  granted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  revoked_at timestamptz,
  revoked_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT admin_panel_access_auditor_read_only
    CHECK (role <> 'auditor' OR NOT can_write),
  CONSTRAINT admin_panel_access_expiry_after_creation
    CHECK (expires_at IS NULL OR expires_at > created_at)
);
CREATE UNIQUE INDEX admin_panel_access_grants_active_email
  ON private.admin_panel_access_grants (email) WHERE revoked_at IS NULL;
CREATE INDEX admin_panel_access_grants_active_user
  ON private.admin_panel_access_grants (user_id) WHERE revoked_at IS NULL;
CREATE INDEX admin_panel_access_grants_created
  ON private.admin_panel_access_grants (created_at DESC);
ALTER TABLE private.admin_panel_access_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.admin_panel_access_grants FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON private.admin_panel_access_grants TO service_role;

CREATE TABLE private.admin_panel_access_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (
    action IN ('grant', 'revoke', 'page_view', 'page_denied', 'write_denied', 'invite_sent')
  ),
  grant_id uuid REFERENCES private.admin_panel_access_grants(id) ON DELETE SET NULL,
  section text CHECK (section IS NULL OR length(section) <= 64),
  -- Pathname only: query strings can carry tokens and are never recorded.
  path text CHECK (path IS NULL OR (length(path) <= 512 AND strpos(path, '?') = 0)),
  details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (
    jsonb_typeof(details) = 'object' AND pg_column_size(details) <= 4096
  )
);
CREATE INDEX admin_panel_access_audit_time
  ON private.admin_panel_access_audit (occurred_at DESC);
CREATE INDEX admin_panel_access_audit_actor_time
  ON private.admin_panel_access_audit (actor_id, occurred_at DESC);
CREATE INDEX admin_panel_access_audit_grant
  ON private.admin_panel_access_audit (grant_id) WHERE grant_id IS NOT NULL;
ALTER TABLE private.admin_panel_access_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.admin_panel_access_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON private.admin_panel_access_audit TO service_role;

-- Grants are immutable apart from binding the account, revoking, and the
-- account link clearing on erasure (which also revokes, so a later account
-- with the same address does not inherit access).
CREATE FUNCTION private.admin_panel_access_grants_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'admin panel access grants are revoked, never deleted'
      USING ERRCODE = '42501';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.email IS DISTINCT FROM OLD.email
    OR NEW.role IS DISTINCT FROM OLD.role
    OR NEW.sections IS DISTINCT FROM OLD.sections
    OR NEW.can_write IS DISTINCT FROM OLD.can_write
    OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
    OR NEW.note IS DISTINCT FROM OLD.note
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR (NEW.granted_by IS DISTINCT FROM OLD.granted_by AND NEW.granted_by IS NOT NULL)
    OR (OLD.user_id IS NOT NULL AND NEW.user_id IS NOT NULL AND NEW.user_id <> OLD.user_id)
    OR (OLD.user_id IS NULL AND NEW.user_id IS NOT NULL AND OLD.revoked_at IS NOT NULL)
    OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at)
    OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_by IS NOT NULL
        AND NEW.revoked_by IS DISTINCT FROM OLD.revoked_by)
    OR (OLD.revoked_at IS NULL AND NEW.revoked_at IS NULL
        AND NEW.revoked_by IS DISTINCT FROM OLD.revoked_by)
  THEN
    RAISE EXCEPTION 'admin panel access grants are immutable; revoke and grant again'
      USING ERRCODE = '42501';
  END IF;
  IF OLD.user_id IS NOT NULL AND NEW.user_id IS NULL AND NEW.revoked_at IS NULL THEN
    NEW.revoked_at := clock_timestamp();
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.admin_panel_access_grants_guard() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER admin_panel_access_grants_guard
  BEFORE UPDATE OR DELETE ON private.admin_panel_access_grants
  FOR EACH ROW EXECUTE FUNCTION private.admin_panel_access_grants_guard();
CREATE TRIGGER admin_panel_access_grants_no_truncate
  BEFORE TRUNCATE ON private.admin_panel_access_grants
  FOR EACH STATEMENT EXECUTE FUNCTION private.admin_panel_access_grants_guard();

CREATE FUNCTION private.admin_panel_access_audit_append_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'admin panel access audit is append-only' USING ERRCODE = '42501';
  END IF;
  -- Account erasure clears the actor link and keeps the event.
  IF NEW.id = OLD.id
    AND NEW.occurred_at = OLD.occurred_at
    AND NEW.action = OLD.action
    AND NEW.section IS NOT DISTINCT FROM OLD.section
    AND NEW.path IS NOT DISTINCT FROM OLD.path
    AND NEW.details = OLD.details
    AND (NEW.actor_id IS NOT DISTINCT FROM OLD.actor_id OR NEW.actor_id IS NULL)
    AND (NEW.grant_id IS NOT DISTINCT FROM OLD.grant_id OR NEW.grant_id IS NULL)
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'admin panel access audit is append-only' USING ERRCODE = '42501';
END;
$$;
REVOKE ALL ON FUNCTION private.admin_panel_access_audit_append_only() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER admin_panel_access_audit_append_only
  BEFORE UPDATE OR DELETE ON private.admin_panel_access_audit
  FOR EACH ROW EXECUTE FUNCTION private.admin_panel_access_audit_append_only();
CREATE TRIGGER admin_panel_access_audit_no_truncate
  BEFORE TRUNCATE ON private.admin_panel_access_audit
  FOR EACH STATEMENT EXECUTE FUNCTION private.admin_panel_access_audit_append_only();

-- Active grants for a live account. Binds unbound, unexpired grants whose
-- address matches the account's confirmed email first, so a grant made before
-- sign-up takes effect on the grantee's first request.
CREATE FUNCTION private.admin_panel_active_grants(p_user_id uuid)
RETURNS SETOF private.admin_panel_access_grants
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_email text;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN;
  END IF;

  SELECT lower(btrim(u.email)) INTO v_email
  FROM auth.users u
  WHERE u.id = p_user_id
    AND u.email_confirmed_at IS NOT NULL
    AND u.deleted_at IS NULL;

  IF v_email IS NOT NULL THEN
    UPDATE private.admin_panel_access_grants g
    SET user_id = p_user_id
    WHERE g.user_id IS NULL
      AND g.revoked_at IS NULL
      AND (g.expires_at IS NULL OR g.expires_at > clock_timestamp())
      AND g.email = v_email;
  END IF;

  RETURN QUERY
  SELECT g.*
  FROM private.admin_panel_access_grants g
  JOIN auth.users u ON u.id = g.user_id AND u.deleted_at IS NULL
  WHERE g.user_id = p_user_id
    AND g.revoked_at IS NULL
    AND (g.expires_at IS NULL OR g.expires_at > clock_timestamp())
  ORDER BY g.created_at DESC;
END;
$$;
REVOKE ALL ON FUNCTION private.admin_panel_active_grants(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.admin_panel_active_grants(uuid) TO service_role;

-- Creates a grant and its audit event atomically. The caller (the Admin
-- server) has already verified the actor is a root administrator. Expired
-- grants for the same address are revoked first, so they can be renewed.
CREATE FUNCTION private.admin_panel_grant_access(
  p_actor_id uuid,
  p_email text,
  p_role text,
  p_sections text[],
  p_can_write boolean,
  p_expires_at timestamptz,
  p_note text DEFAULT NULL
)
RETURNS private.admin_panel_access_grants
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_email text := lower(btrim(p_email));
  v_user_id uuid;
  v_grant private.admin_panel_access_grants;
BEGIN
  IF p_actor_id IS NULL THEN
    RAISE EXCEPTION 'actor required' USING ERRCODE = '22004';
  END IF;

  SELECT u.id INTO v_user_id
  FROM auth.users u
  WHERE lower(btrim(u.email)) = v_email
    AND u.email_confirmed_at IS NOT NULL
    AND u.deleted_at IS NULL
  ORDER BY u.created_at
  LIMIT 1;

  WITH expired AS (
    UPDATE private.admin_panel_access_grants g
    SET revoked_at = clock_timestamp(), revoked_by = p_actor_id
    WHERE g.email = v_email
      AND g.revoked_at IS NULL
      AND g.expires_at IS NOT NULL
      AND g.expires_at <= clock_timestamp()
    RETURNING g.id, g.email
  )
  INSERT INTO private.admin_panel_access_audit (actor_id, action, grant_id, details)
  SELECT p_actor_id, 'revoke', e.id,
    jsonb_build_object('email', e.email, 'outcome', 'expired')
  FROM expired e;

  INSERT INTO private.admin_panel_access_grants (
    email, user_id, role, sections, can_write, expires_at, note, granted_by
  )
  VALUES (
    v_email, v_user_id, p_role,
    ARRAY(SELECT DISTINCT s FROM unnest(p_sections) AS s ORDER BY s),
    coalesce(p_can_write, false), p_expires_at, nullif(btrim(p_note), ''),
    p_actor_id
  )
  RETURNING * INTO v_grant;

  INSERT INTO private.admin_panel_access_audit (actor_id, action, grant_id, details)
  VALUES (
    p_actor_id, 'grant', v_grant.id,
    jsonb_build_object(
      'email', v_grant.email,
      'role', v_grant.role,
      'sections', to_jsonb(v_grant.sections),
      'can_write', v_grant.can_write,
      'expires_at', v_grant.expires_at
    )
  );

  RETURN v_grant;
END;
$$;
REVOKE ALL ON FUNCTION private.admin_panel_grant_access(uuid, text, text, text[], boolean, timestamptz, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.admin_panel_grant_access(uuid, text, text, text[], boolean, timestamptz, text) TO service_role;

-- Revokes an active grant and records the event; returns NULL when the grant
-- is unknown or already revoked.
CREATE FUNCTION private.admin_panel_revoke_access(
  p_actor_id uuid,
  p_grant_id uuid
)
RETURNS private.admin_panel_access_grants
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_grant private.admin_panel_access_grants;
BEGIN
  IF p_actor_id IS NULL THEN
    RAISE EXCEPTION 'actor required' USING ERRCODE = '22004';
  END IF;

  UPDATE private.admin_panel_access_grants g
  SET revoked_at = clock_timestamp(), revoked_by = p_actor_id
  WHERE g.id = p_grant_id AND g.revoked_at IS NULL
  RETURNING * INTO v_grant;

  IF v_grant.id IS NULL THEN
    RETURN NULL;
  END IF;

  INSERT INTO private.admin_panel_access_audit (actor_id, action, grant_id, details)
  VALUES (p_actor_id, 'revoke', v_grant.id, jsonb_build_object('email', v_grant.email));

  RETURN v_grant;
END;
$$;
REVOKE ALL ON FUNCTION private.admin_panel_revoke_access(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.admin_panel_revoke_access(uuid, uuid) TO service_role;

COMMENT ON TABLE private.admin_panel_access_grants IS
  'Section-scoped Admin panel access for staff and auditors. Owner approval: D138.';
COMMENT ON TABLE private.admin_panel_access_audit IS
  'Append-only log of Admin access grants, revokes, page views and refused writes.';

COMMIT;
