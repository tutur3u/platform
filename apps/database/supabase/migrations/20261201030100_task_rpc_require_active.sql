-- Task update RPCs accept p_require_active. When it is true, a task that is
-- trashed (deleted_at set) returns no row and is left unchanged; the default
-- false keeps editing trashed tasks, including restore, available.
--
-- The legacy body locks the task row before it reads the old values, so the
-- active check and the history diff see the row the UPDATE writes. A list
-- change also takes both boards' capacity advisory locks in board_id order
-- before the UPDATE; the capacity triggers otherwise lock the source board
-- first and the destination board later, so opposite-direction cross-board
-- moves could each hold one board and wait on the other.
--
-- The functions are dropped and created with the new trailing parameter
-- rather than overloaded: PostgREST refuses overloads that match the same
-- named arguments (PGRST203).

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- tuturuuu: reviewed(dynamic-sql-review): EXECUTEs a fixed catalog function definition with four literal substitutions, each checked for exactly one match, after md5 drift checks on the two wrapper bodies it drops.
DO $migration$
DECLARE
  definition text := pg_catalog.pg_get_functiondef(
    'public.update_task_with_relations_legacy_20260321(uuid,jsonb,uuid[],boolean,uuid[],boolean,uuid[],boolean,uuid)'::regprocedure
  );
  signature_tail constant text :=
    'p_actor_user_id uuid DEFAULT NULL::uuid)';
  old_task_declaration constant text :=
    '  v_old_task public.tasks%rowtype;';
  old_task_read constant text := $old$  SELECT * INTO v_old_task
  FROM public.tasks
  WHERE id = p_task_id;

  IF v_old_task IS NULL THEN
    RETURN;
  END IF;$old$;
  update_filter constant text := $old$  WHERE tasks.id = p_task_id
  RETURNING tasks.* INTO updated_task;$old$;
BEGIN
  IF (
    SELECT pg_catalog.md5(prosrc) FROM pg_catalog.pg_proc
    WHERE oid = 'public.update_task_with_relations(uuid,jsonb,uuid[],boolean,uuid[],boolean,uuid[],boolean,uuid)'::regprocedure
  ) IS DISTINCT FROM '564894696e1a0dabea68ee7112f776a5'
     OR (
    SELECT pg_catalog.md5(prosrc) FROM pg_catalog.pg_proc
    WHERE oid = 'public.update_task_fields_with_actor(uuid,jsonb,uuid)'::regprocedure
  ) IS DISTINCT FROM 'ae53d326838ab4e985781156bf55a699' THEN
    RAISE EXCEPTION 'TASK_UPDATE_WRAPPER_CONTRACT_DRIFT';
  END IF;

  IF cardinality(string_to_array(definition, signature_tail)) IS DISTINCT FROM 2
     OR cardinality(string_to_array(definition, old_task_declaration)) IS DISTINCT FROM 2
     OR cardinality(string_to_array(definition, old_task_read)) IS DISTINCT FROM 2
     OR cardinality(string_to_array(definition, update_filter)) IS DISTINCT FROM 2
     OR strpos(definition, 'p_require_active') > 0 THEN
    RAISE EXCEPTION 'TASK_UPDATE_REQUIRE_ACTIVE_CONTRACT_DRIFT';
  END IF;

  definition := replace(
    definition,
    signature_tail,
    'p_actor_user_id uuid DEFAULT NULL::uuid, p_require_active boolean DEFAULT false)'
  );

  definition := replace(definition, old_task_declaration, $declaration$  v_old_task public.tasks%rowtype;
  v_lock_board_id UUID;$declaration$);

  definition := replace(definition, old_task_read, $read$  SELECT * INTO v_old_task
  FROM public.tasks
  WHERE id = p_task_id
  FOR NO KEY UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF p_require_active AND v_old_task.deleted_at IS NOT NULL THEN
    RETURN;
  END IF;

  -- Lock every board a list change touches in one order, matching the key the
  -- capacity triggers use, before the UPDATE fires those triggers.
  IF p_task_updates ? 'list_id' AND jsonb_typeof(p_task_updates->'list_id') <> 'null' THEN
    FOR v_lock_board_id IN
      SELECT move_boards.board_id
      FROM (
        SELECT v_old_task.board_id AS board_id
        UNION
        SELECT task_lists.board_id
        FROM public.task_lists
        WHERE task_lists.id = (p_task_updates->>'list_id')::uuid
      ) AS move_boards
      WHERE move_boards.board_id IS NOT NULL
      ORDER BY move_boards.board_id
    LOOP
      PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended(v_lock_board_id::text, 72411)
      );
    END LOOP;
  END IF;$read$);

  definition := replace(definition, update_filter, $filter$  WHERE tasks.id = p_task_id
    AND (NOT p_require_active OR tasks.deleted_at IS NULL)
  RETURNING tasks.* INTO updated_task;$filter$);

  DROP FUNCTION public.update_task_fields_with_actor(uuid, jsonb, uuid);
  DROP FUNCTION public.update_task_with_relations(
    uuid, jsonb, uuid[], boolean, uuid[], boolean, uuid[], boolean, uuid
  );
  DROP FUNCTION public.update_task_with_relations_legacy_20260321(
    uuid, jsonb, uuid[], boolean, uuid[], boolean, uuid[], boolean, uuid
  );

  EXECUTE definition;
END;
$migration$;

CREATE FUNCTION public.update_task_with_relations(
  p_task_id UUID,
  p_task_updates JSONB,
  p_assignee_ids UUID[] DEFAULT NULL,
  p_replace_assignees BOOLEAN DEFAULT FALSE,
  p_label_ids UUID[] DEFAULT NULL,
  p_replace_labels BOOLEAN DEFAULT FALSE,
  p_project_ids UUID[] DEFAULT NULL,
  p_replace_projects BOOLEAN DEFAULT FALSE,
  p_actor_user_id UUID DEFAULT NULL,
  p_require_active BOOLEAN DEFAULT FALSE
)
RETURNS SETOF public.tasks
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_updated_task public.tasks%rowtype;
  v_description_yjs_state SMALLINT[];
BEGIN
  SELECT *
  INTO v_updated_task
  FROM public.update_task_with_relations_legacy_20260321(
    p_task_id := p_task_id,
    p_task_updates := p_task_updates,
    p_assignee_ids := p_assignee_ids,
    p_replace_assignees := p_replace_assignees,
    p_label_ids := p_label_ids,
    p_replace_labels := p_replace_labels,
    p_project_ids := p_project_ids,
    p_replace_projects := p_replace_projects,
    p_actor_user_id := p_actor_user_id,
    p_require_active := p_require_active
  )
  LIMIT 1;

  IF v_updated_task IS NULL THEN
    RETURN;
  END IF;

  IF p_task_updates ? 'description_yjs_state'
    AND jsonb_typeof(p_task_updates->'description_yjs_state') <> 'null' THEN
    SELECT COALESCE(array_agg(value::smallint), ARRAY[]::smallint[])
    INTO v_description_yjs_state
    FROM jsonb_array_elements_text(p_task_updates->'description_yjs_state') AS value;
  END IF;

  IF p_task_updates ?| ARRAY['virtual_assignees', 'needs_user', 'needs_user_reason', 'task_resources']
    OR (p_task_updates ? 'description_yjs_state'
      AND v_updated_task.description_yjs_state IS DISTINCT FROM v_description_yjs_state) THEN
    UPDATE public.tasks
    SET virtual_assignees = CASE WHEN p_task_updates ? 'virtual_assignees'
          THEN NULLIF(p_task_updates->'virtual_assignees', 'null'::jsonb)
          ELSE virtual_assignees END,
        needs_user = CASE WHEN p_task_updates ? 'needs_user'
          THEN (p_task_updates->>'needs_user')::boolean ELSE needs_user END,
        needs_user_reason = CASE WHEN p_task_updates ? 'needs_user_reason'
          THEN p_task_updates->>'needs_user_reason' ELSE needs_user_reason END,
        task_resources = CASE WHEN p_task_updates ? 'task_resources'
          THEN NULLIF(p_task_updates->'task_resources', 'null'::jsonb)
          ELSE task_resources END,
        description_yjs_state = CASE WHEN p_task_updates ? 'description_yjs_state'
          THEN v_description_yjs_state ELSE description_yjs_state END
    WHERE id = p_task_id
    RETURNING * INTO v_updated_task;
  END IF;

  RETURN NEXT v_updated_task;
  RETURN;
END;
$$;

CREATE FUNCTION public.update_task_fields_with_actor(
  p_task_id UUID,
  p_task_updates JSONB,
  p_actor_user_id UUID DEFAULT NULL,
  p_require_active BOOLEAN DEFAULT FALSE
)
RETURNS SETOF public.tasks
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  SELECT *
  FROM public.update_task_with_relations(
    p_task_id := p_task_id,
    p_task_updates := p_task_updates,
    p_assignee_ids := NULL,
    p_replace_assignees := FALSE,
    p_label_ids := NULL,
    p_replace_labels := FALSE,
    p_project_ids := NULL,
    p_replace_projects := FALSE,
    p_actor_user_id := p_actor_user_id,
    p_require_active := p_require_active
  );
END;
$$;

COMMENT ON FUNCTION public.update_task_with_relations_legacy_20260321(
  uuid, jsonb, uuid[], boolean, uuid[], boolean, uuid[], boolean, uuid, boolean
) IS
'Updates a task, optionally replaces task relations, and propagates an explicit actor into task-history triggers during service-role writes. p_require_active skips trashed tasks.';

COMMENT ON FUNCTION public.update_task_with_relations(
  uuid, jsonb, uuid[], boolean, uuid[], boolean, uuid[], boolean, uuid, boolean
) IS
'Updates a task, optionally replaces task relations, propagates explicit actor context, and persists description_yjs_state payload parity. p_require_active skips trashed tasks.';

-- The task RPCs run with caller privileges and remain subject to table RLS.
REVOKE ALL ON FUNCTION public.update_task_with_relations_legacy_20260321(
  uuid, jsonb, uuid[], boolean, uuid[], boolean, uuid[], boolean, uuid, boolean
) FROM PUBLIC, anon, authenticated;

-- tuturuuu: reviewed(function-grant): public.update_task_with_relations_legacy_20260321(uuid,jsonb,uuid[],boolean,uuid[],boolean,uuid[],boolean,uuid,boolean) review=20261201030100
GRANT EXECUTE ON FUNCTION public.update_task_with_relations_legacy_20260321(
  uuid, jsonb, uuid[], boolean, uuid[], boolean, uuid[], boolean, uuid, boolean
) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.update_task_with_relations(
  uuid, jsonb, uuid[], boolean, uuid[], boolean, uuid[], boolean, uuid, boolean
) FROM PUBLIC, anon, authenticated;

-- tuturuuu: reviewed(function-grant): public.update_task_with_relations(uuid,jsonb,uuid[],boolean,uuid[],boolean,uuid[],boolean,uuid,boolean) review=20261201030100
GRANT EXECUTE ON FUNCTION public.update_task_with_relations(
  uuid, jsonb, uuid[], boolean, uuid[], boolean, uuid[], boolean, uuid, boolean
) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.update_task_fields_with_actor(
  uuid, jsonb, uuid, boolean
) FROM PUBLIC, anon, authenticated;

-- tuturuuu: reviewed(function-grant): public.update_task_fields_with_actor(uuid,jsonb,uuid,boolean) review=20261201030100
GRANT EXECUTE ON FUNCTION public.update_task_fields_with_actor(
  uuid, jsonb, uuid, boolean
) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
