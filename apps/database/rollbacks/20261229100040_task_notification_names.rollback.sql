-- Returns the five functions to their versions before 20261229100040
-- and removes the name function. Prefer a forward repair. Run it in one
-- transaction (psql -1); it stops if a function has another version or if
-- something else calls the name function.
set local lock_timeout = '5s';
-- tuturuuu: reviewed(dynamic-sql-review): EXECUTEs three fixed catalog function definitions with fixed substitutions, each checked for its exact number of matches.
do $migration$
declare
  target regprocedure;
  definition text;
  named constant text :=
    'v_updater_name := private\.task_actor_display_name\(v_actor_id, v_task_details\.ws_id, (v_assignee_id|v_notify_user_id)\);\n +';
  new_call constant text := 'private.task_actor_display_name(v_actor_id, v_task_details.ws_id, NULL)';
  notifications integer;
begin
  for target, notifications in values
    ('public.update_task_with_relations_legacy_20260321(uuid,jsonb,uuid[],boolean,uuid[],boolean,uuid[],boolean,uuid,boolean)'::regprocedure, 5),
    ('public.add_task_label_with_actor(uuid,uuid,uuid)'::regprocedure, 1),
    ('public.link_task_project_with_actor(uuid,uuid,uuid)'::regprocedure, 1)
  loop
    definition := pg_catalog.pg_get_functiondef(target);
    if cardinality(string_to_array(definition, new_call)) is distinct from 2
      or regexp_count(definition, named) is distinct from notifications then
      raise exception 'WAY_BACK_DRIFT: %', target;
    end if;
    execute regexp_replace(
      replace(replace(definition, new_call, 'public.get_task_actor_display_name(v_actor_id)'),
        'p_data := v_notification_data || jsonb_build_object(''updated_by_name'', v_updater_name),',
        'p_data := v_notification_data,'),
      named, '', 'g');
  end loop;
end;
$migration$;
-- tuturuuu: reviewed(dynamic-sql-review): EXECUTEs two fixed catalog function definitions with fixed substitutions, each checked for its exact number of matches.
do $migration$
declare
  target regprocedure;
  definition text;
  new_name constant text :=
    'COALESCE(NULLIF(btrim(u.display_name), ''''), NULLIF(btrim(u.handle), '''')) AS user_display_name';
  last_join constant text := 'LEFT JOIN public.users u ON eh.changed_by = u.id
    ;';
begin
  foreach target in array array[
    'public.get_task_history(uuid,uuid,integer,integer,text,text)'::regprocedure,
    'public.get_workspace_task_history(uuid,integer,integer,text,text,uuid,text,timestamptz,timestamptz)'::regprocedure
  ] loop
    definition := pg_catalog.pg_get_functiondef(target);
    if cardinality(string_to_array(definition, new_name)) is distinct from 2
      or cardinality(string_to_array(definition, last_join)) is distinct from 2 then
      raise exception 'WAY_BACK_DRIFT: %', target;
    end if;
    execute replace(replace(definition, new_name,
      'COALESCE(u.display_name, upd.full_name, upd.email) AS user_display_name'),
      last_join, 'LEFT JOIN public.users u ON eh.changed_by = u.id
    LEFT JOIN public.user_private_details upd ON eh.changed_by = upd.user_id;');
  end loop;
  if exists (select 1 from pg_proc where prosrc like '%private.task_actor_display_name(%') then
    raise exception 'WAY_BACK_OTHER_CALLER';
  end if;
end;
$migration$;
drop function private.task_actor_display_name(uuid, uuid, uuid);
