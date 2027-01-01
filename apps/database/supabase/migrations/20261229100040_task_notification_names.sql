-- A task notification shows a person's full name only between two members of
-- the workspace. Otherwise it shows the public profile, or a neutral text when
-- the profile has no name. The name is resolved for each recipient.
-- The task history functions return the public profile name; the routes that
-- read them resolve the names of members themselves.
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create function private.task_actor_display_name(
  p_actor_user_id uuid,
  p_ws_id uuid,
  p_recipient_user_id uuid
)
returns text
language sql
stable
set search_path = ''
as $$
  with full_members as (
    select member.user_id
    from public.workspace_members member
    where member.ws_id = p_ws_id
      and member.user_id in (p_actor_user_id, p_recipient_user_id)
      and member.type = 'MEMBER'
  )
  select case
    when p_actor_user_id in (select user_id from full_members)
      and p_recipient_user_id in (select user_id from full_members)
      then public.get_task_actor_display_name(p_actor_user_id)
    else coalesce(
      (
        select coalesce(
          nullif(btrim(person.display_name), ''),
          nullif(btrim(person.handle), '')
        )
        from public.users person
        where person.id = p_actor_user_id
      ),
      case
        when p_ws_id is null then 'Someone'
        when p_actor_user_id in (select user_id from full_members)
          then 'A member of the workspace'
        else 'Someone outside the workspace'
      end
    )
  end
$$;

comment on function private.task_actor_display_name(uuid, uuid, uuid) is
'The name a task notification shows its recipient for the person who changed the task. Two members of the workspace see full names, everybody else sees the public profile.';

revoke all on function private.task_actor_display_name(uuid, uuid, uuid)
from public, anon, authenticated;
-- tuturuuu: reviewed(function-grant): private.task_actor_display_name(uuid,uuid,uuid) review=20261229100040
grant execute on function private.task_actor_display_name(uuid, uuid, uuid)
to service_role;

-- The functions below resolve the name only for an explicit actor without a
-- session of their own, which is how the servers call them. Their first call
-- has no recipient yet; each notification then resolves the name again.
-- tuturuuu: reviewed(dynamic-sql-review): EXECUTEs three fixed catalog function definitions with fixed substitutions, each checked for its exact number of matches.
do $migration$
declare
  target regprocedure;
  definition text;
  details constant text :=
    'SELECT * INTO v_task_details FROM public.get_task_details(p_task_id);';
  old_call constant text := 'public.get_task_actor_display_name(v_actor_id)';
  new_call constant text :=
    'private.task_actor_display_name(v_actor_id, v_task_details.ws_id, NULL)';
  notification constant text :=
    '(\n +)PERFORM public\.create_notification\((\n +p_ws_id := v_task_details\.ws_id,\n +p_user_id := )(v_assignee_id|v_notify_user_id),';
  named_notification constant text :=
    '\1v_updater_name := private.task_actor_display_name(v_actor_id, v_task_details.ws_id, \3);\1PERFORM public.create_notification(\2\3,';
  old_data constant text := 'p_data := v_notification_data,';
  new_data constant text :=
    'p_data := v_notification_data || jsonb_build_object(''updated_by_name'', v_updater_name),';
  notifications integer;
  shared_data integer;
begin
  for target, notifications, shared_data in values
    ('public.update_task_with_relations_legacy_20260321(uuid,jsonb,uuid[],boolean,uuid[],boolean,uuid[],boolean,uuid,boolean)'::regprocedure, 5, 1),
    ('public.add_task_label_with_actor(uuid,uuid,uuid)'::regprocedure, 1, 0),
    ('public.link_task_project_with_actor(uuid,uuid,uuid)'::regprocedure, 1, 0)
  loop
    definition := pg_catalog.pg_get_functiondef(target);
    if cardinality(string_to_array(definition, old_call)) is distinct from 2
      or cardinality(string_to_array(definition, details)) is distinct from 2
      or strpos(definition, details) > strpos(definition, old_call)
      or cardinality(string_to_array(definition, 'create_notification(')) is distinct from notifications + 1
      or regexp_count(definition, notification) is distinct from notifications
      or cardinality(string_to_array(definition, old_data)) is distinct from shared_data + 1 then
      raise exception 'TASK_ACTOR_NAME_CONTRACT_DRIFT: %', target;
    end if;
    execute regexp_replace(
      replace(replace(definition, old_call, new_call), old_data, new_data),
      notification, named_notification, 'g'
    );
  end loop;
end;
$migration$;

-- tuturuuu: reviewed(dynamic-sql-review): EXECUTEs two fixed catalog function definitions with two literal substitutions each, checked for exactly one match.
do $migration$
declare
  target regprocedure;
  definition text;
  old_name constant text :=
    'COALESCE(u.display_name, upd.full_name, upd.email) AS user_display_name';
  new_name constant text :=
    'COALESCE(NULLIF(btrim(u.display_name), ''''), NULLIF(btrim(u.handle), '''')) AS user_display_name';
  old_join constant text :=
    'LEFT JOIN public.user_private_details upd ON eh.changed_by = upd.user_id';
begin
  foreach target in array array[
    'public.get_task_history(uuid,uuid,integer,integer,text,text)'::regprocedure,
    'public.get_workspace_task_history(uuid,integer,integer,text,text,uuid,text,timestamptz,timestamptz)'::regprocedure
  ] loop
    definition := pg_catalog.pg_get_functiondef(target);
    if cardinality(string_to_array(definition, old_name)) is distinct from 2
      or cardinality(string_to_array(definition, old_join)) is distinct from 2 then
      raise exception 'TASK_HISTORY_NAME_CONTRACT_DRIFT: %', target;
    end if;
    execute replace(replace(definition, old_name, new_name), old_join, '');
  end loop;
end;
$migration$;
