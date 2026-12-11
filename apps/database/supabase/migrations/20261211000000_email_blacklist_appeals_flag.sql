-- Workspace suppression appeals: the email_blacklist_appeals flag, kept on the server.
-- Rollback: apps/database/rollbacks/20261211000000_email_blacklist_appeals_flag.rollback.sql
-- Sorts before 20261211000100_email_blacklist_appeals.sql, whose checks call
-- private.email_appeal_enabled.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Config tier, so the value is never stored as an encrypted credential, and not
-- client-visible, so the secrets list masks it.
INSERT INTO private.workspace_secret_name_tiers (priority, kind, match, tier, client_visible, value_type)
VALUES (360, 'exact', 'email_blacklist_appeals', 'config', false, 'boolean');

-- Custody: the one secret row per workspace that holds the flag, recorded when
-- it is created after this migration. A row under this name that predates the
-- migration is not the flag: it is never read as the flag, its value cannot be
-- changed under this name, and the rollback leaves it in place.
CREATE TABLE private.email_appeal_flag_rows (
  secret_id uuid PRIMARY KEY REFERENCES public.workspace_secrets(id) ON DELETE CASCADE,
  ws_id uuid NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE private.email_appeal_flag_rows ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.email_appeal_flag_rows FROM PUBLIC, anon, authenticated;
GRANT SELECT ON private.email_appeal_flag_rows TO service_role;

-- Every write to the flag row stores 'true' or 'false'. A workspace gets one flag
-- row: a second insert fails, as does any write that would make an earlier row
-- under this name the flag, so every writer changes the row that is read.
CREATE FUNCTION private.email_appeal_flag_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE v_owned boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- The lock the shared config writer takes for this workspace and name.
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.ws_id::text || ':email_blacklist_appeals', 0));
    IF EXISTS (SELECT 1 FROM private.email_appeal_flag_rows WHERE ws_id = NEW.ws_id) THEN
      RAISE EXCEPTION 'email_appeal_flag_exists' USING ERRCODE = '23505';
    END IF;
  ELSE
    v_owned := EXISTS (SELECT 1 FROM private.email_appeal_flag_rows WHERE secret_id = OLD.id);
    IF NOT v_owned AND OLD.name = 'email_blacklist_appeals' THEN
      IF NEW.name = 'email_blacklist_appeals' AND NEW.value IS DISTINCT FROM OLD.value THEN
        RAISE EXCEPTION 'email_appeal_flag_legacy_row' USING ERRCODE = '55000';
      END IF;
      RETURN NEW;
    END IF;
    IF NOT v_owned THEN RAISE EXCEPTION 'email_appeal_flag_rename' USING ERRCODE = '55000'; END IF;
    IF NEW.name IS DISTINCT FROM OLD.name OR NEW.ws_id IS DISTINCT FROM OLD.ws_id THEN
      RAISE EXCEPTION 'email_appeal_flag_row_fixed' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF NEW.value IS NULL OR NEW.value NOT IN ('true','false') THEN
    RAISE EXCEPTION 'email_appeal_flag_boolean' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION private.email_appeal_flag_record() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  INSERT INTO private.email_appeal_flag_rows(secret_id, ws_id) VALUES (NEW.id, NEW.ws_id);
  RETURN NEW;
END;
$$;

CREATE TRIGGER email_appeal_flag_insert BEFORE INSERT ON public.workspace_secrets
  FOR EACH ROW WHEN (NEW.name = 'email_blacklist_appeals') EXECUTE FUNCTION private.email_appeal_flag_guard();
CREATE TRIGGER email_appeal_flag_update BEFORE UPDATE ON public.workspace_secrets
  FOR EACH ROW WHEN (OLD.name = 'email_blacklist_appeals' OR NEW.name = 'email_blacklist_appeals')
  EXECUTE FUNCTION private.email_appeal_flag_guard();
CREATE TRIGGER email_appeal_flag_record AFTER INSERT ON public.workspace_secrets
  FOR EACH ROW WHEN (NEW.name = 'email_blacklist_appeals') EXECUTE FUNCTION private.email_appeal_flag_record();

-- Signed-in Data API clients never see or write a row under this name, including
-- root members who manage workspace secrets. anon has no permissive policy on the
-- table, so it sees no rows at all. Server code uses the service role.
CREATE POLICY email_appeal_flag_server_only ON public.workspace_secrets AS RESTRICTIVE
  FOR ALL TO authenticated
  USING (name IS DISTINCT FROM 'email_blacklist_appeals')
  WITH CHECK (name IS DISTINCT FROM 'email_blacklist_appeals');

CREATE FUNCTION private.email_appeal_enabled(p_ws_id uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $$ SELECT coalesce((SELECT s.value = 'true' FROM private.email_appeal_flag_rows f
  JOIN public.workspace_secrets s ON s.id = f.secret_id AND s.ws_id = f.ws_id AND s.name = 'email_blacklist_appeals'
  WHERE f.ws_id = p_ws_id),false) $$;

-- The web asks the same question, so it cannot disagree with the database checks.
CREATE FUNCTION public.email_appeal_is_enabled(p_ws_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$ SELECT private.email_appeal_enabled(p_ws_id) $$;

REVOKE ALL ON FUNCTION private.email_appeal_flag_guard(), private.email_appeal_flag_record(), private.email_appeal_enabled(uuid) FROM PUBLIC, anon, authenticated, service_role;
-- tuturuuu: no-grant (internal)
REVOKE ALL ON FUNCTION public.email_appeal_is_enabled(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.email_appeal_is_enabled(uuid) TO service_role;
COMMIT;
