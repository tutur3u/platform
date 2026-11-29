BEGIN;

-- Both entry points share the same root permission check, atomic writes and audit.
CREATE FUNCTION public.set_workspace_external_project_binding_as_actor(

  p_destination_ws_id uuid,
  p_actor_id uuid,
  p_next_canonical_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_previous_canonical_id text;
BEGIN
  IF p_actor_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  IF NOT public.is_root_external_project_admin(p_actor_id) THEN
    RAISE EXCEPTION 'manage_external_projects permission required in root workspace';
  END IF;

  IF p_destination_ws_id = '00000000-0000-0000-0000-000000000000'::uuid THEN
    RAISE EXCEPTION 'Root workspace cannot be used as a destination external project workspace';
  END IF;

  IF p_next_canonical_id IS NOT NULL THEN
    PERFORM 1
    FROM public.canonical_external_projects cep
    WHERE cep.id = p_next_canonical_id
      AND cep.is_active = true;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Canonical external project is missing or inactive';
    END IF;
  END IF;

  SELECT ws.value
  INTO v_previous_canonical_id
  FROM public.workspace_secrets ws
  WHERE ws.ws_id = p_destination_ws_id
    AND ws.name = 'EXTERNAL_PROJECT_CANONICAL_ID'
  ORDER BY ws.created_at DESC
  LIMIT 1;

  DELETE FROM public.workspace_secrets
  WHERE ws_id = p_destination_ws_id
    AND name IN (
      'EXTERNAL_PROJECT_ENABLED',
      'EXTERNAL_PROJECT_CANONICAL_ID'
    );

  IF p_next_canonical_id IS NOT NULL THEN
    INSERT INTO public.workspace_secrets ("ws_id", "name", "value")
    VALUES
      (p_destination_ws_id, 'EXTERNAL_PROJECT_ENABLED', 'true'),
      (
        p_destination_ws_id,
        'EXTERNAL_PROJECT_CANONICAL_ID',
        p_next_canonical_id
      );
  END IF;

  -- Keep the first-class binding table in sync (dual-write).
  INSERT INTO public.workspace_external_project_bindings (
    "ws_id",
    "canonical_project_id",
    "is_enabled",
    "updated_by",
    "updated_at"
  )
  VALUES (
    p_destination_ws_id,
    p_next_canonical_id,
    p_next_canonical_id IS NOT NULL,
    p_actor_id,
    timezone('utc'::text, now())
  )
  ON CONFLICT (ws_id) DO UPDATE SET
    canonical_project_id = EXCLUDED.canonical_project_id,
    is_enabled = EXCLUDED.is_enabled,
    updated_by = EXCLUDED.updated_by,
    updated_at = EXCLUDED.updated_at;

  INSERT INTO public.workspace_external_project_binding_audits (
    "actor_user_id",
    "source_ws_id",
    "destination_ws_id",
    "previous_canonical_id",
    "next_canonical_id"
  )
  VALUES (
    p_actor_id,
    '00000000-0000-0000-0000-000000000000'::uuid,
    p_destination_ws_id,
    v_previous_canonical_id,
    p_next_canonical_id
  );

  RETURN jsonb_build_object(
    'destinationWorkspaceId',
    p_destination_ws_id,
    'canonicalId',
    p_next_canonical_id,
    'enabled',
    p_next_canonical_id IS NOT NULL
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_workspace_external_project_binding_as_actor(uuid, uuid, text)
FROM PUBLIC, anon, authenticated;
-- tuturuuu: reviewed(function-grant) service role only; rechecks the verified actor's root permission
GRANT EXECUTE ON FUNCTION public.set_workspace_external_project_binding_as_actor(uuid, uuid, text)
TO service_role;

CREATE OR REPLACE FUNCTION public.set_workspace_external_project_binding(
  p_destination_ws_id uuid,
  p_next_canonical_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT public.set_workspace_external_project_binding_as_actor(
    p_destination_ws_id, auth.uid(), p_next_canonical_id
  );
$$;

REVOKE ALL ON FUNCTION public.set_workspace_external_project_binding(uuid, text)
FROM PUBLIC, anon, authenticated;
-- tuturuuu: reviewed(function-grant): public.set_workspace_external_project_binding(uuid,text) review=SEC-HYDROGEN-EDUFEST-EPM-AUDIO-20261129-001
GRANT EXECUTE ON FUNCTION public.set_workspace_external_project_binding(uuid, text)
TO authenticated, service_role;

COMMIT;
