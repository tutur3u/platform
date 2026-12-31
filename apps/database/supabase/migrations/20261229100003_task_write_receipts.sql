-- Tasks made, changed, moved, done, trashed or brought back without a connection,
-- and lists made, renamed, deleted or brought back, saved exactly once.
-- The route /tasks/api/v1/workspaces/<id>/tasks/offline/changes is the only
-- caller. Until this is applied the route answers 503 and never writes in
-- another way. The website and its functions stay as they are.
--
-- Everything happens in one transaction: access, receipt, lock, comparison,
-- write and outcome. A crash leaves none of it.
--
-- Making the table holds up writes to users and workspaces for a moment. Apply
-- it at a quiet time, and try again after a lock timeout. It can also be
-- applied again after the way back, which keeps the receipts.

begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

-- One row for each change that a person with access has sent. It holds a hash
-- and the outcome, never the text of a task or list. entry_id is one or the
-- other. It has no foreign key on purpose: a change that found its task gone
-- must stay final after the task is deleted for good.
create table if not exists private.task_write_receipts (
  user_id uuid not null references public.users(id) on delete cascade,
  change_id uuid not null,
  ws_id uuid not null references public.workspaces(id) on delete cascade,
  entry_id uuid not null,
  request_hash text not null
    constraint task_write_receipts_hash_format
    check (request_hash ~ '^[0-9a-f]{64}$'),
  -- Null only inside the transaction that claims the row.
  outcome text
    constraint task_write_receipts_outcome
    check (
      outcome in ('saved', 'conflict', 'not_valid', 'gone', 'name_taken')
    ),
  created_at timestamptz not null default now(),
  primary key (user_id, change_id)
);

comment on table private.task_write_receipts is
  'Outcome of every change of a task or list sent by the desktop app, so that a repeat writes nothing. Hash and outcome only, no content. Kept 120 days. Service role only.';

create index if not exists task_write_receipts_retention_idx
  on private.task_write_receipts (created_at);
create index if not exists task_write_receipts_ws_idx
  on private.task_write_receipts (ws_id);

alter table private.task_write_receipts enable row level security;
revoke all on table private.task_write_receipts
  from public, anon, authenticated, service_role;
grant select, insert, update (outcome) on table private.task_write_receipts
  to service_role;

-- One value of a field group in the form it is compared and hashed in: texts
-- trimmed as the update route does, dates as moments, done as yes or no.
-- Milliseconds, because JavaScript keeps no more, while the database keeps
-- microseconds. A date that does not exist is a wrong form too. "whole" is
-- everything the app shows of a task: what a new one is made of, and what
-- nobody else may have changed when one is deleted.
create or replace function private.task_change_value(p_field_group text, p_value jsonb)
returns jsonb
language plpgsql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  -- What String.prototype.trim() takes away.
  blank constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  -- Always with its zone. This also keeps out words such as "now".
  moment constant text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]{1,9})?)?(Z|[+-][0-9]{2}(:?[0-9]{2})?)$';
  uuid_form constant text := '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$';
  fields text[];
  field text;
  kind text;
  given text;
  made jsonb := '{}'::jsonb;
begin
  fields := case p_field_group
    when 'title' then array['title']
    when 'description' then array['description']
    when 'list' then array['list']
    when 'priority' then array['priority']
    when 'dates' then array['start', 'end']
    when 'estimate' then array['estimate']
    when 'done' then array['done']
    when 'trash' then array['trash']
    when 'whole' then array[
      'title', 'description', 'list', 'priority', 'start', 'end', 'estimate',
      'done'
    ]
  end;
  if fields is null
    or p_value is null
    or jsonb_typeof(p_value) is distinct from 'object'
    or not p_value ?& fields
    or p_value - fields <> '{}'::jsonb
  then
    raise exception 'TASK_CHANGE_FORM' using errcode = '22023';
  end if;

  foreach field in array fields loop
    kind := jsonb_typeof(p_value -> field);
    given := p_value ->> field;
    if kind = 'null' and field not in ('title', 'list', 'done', 'trash') then
      made := made || jsonb_build_object(field, null);
    elsif field = 'title' and kind = 'string' then
      made := made || jsonb_build_object(field, btrim(given, blank));
    elsif field = 'description' and kind = 'string' then
      made := made
        || jsonb_build_object(field, nullif(btrim(given, blank), ''));
    elsif field = 'list' and kind = 'string' and given ~ uuid_form then
      made := made || jsonb_build_object(field, lower(given));
    elsif field = 'priority'
      and given in ('low', 'normal', 'high', 'critical') then
      made := made || jsonb_build_object(field, given);
    elsif field in ('start', 'end')
      and kind = 'string' and given ~ moment then
      made := made || jsonb_build_object(
        field, floor(extract(epoch from given::timestamptz) * 1000)::bigint
      );
    elsif field = 'estimate' and kind = 'number' and given ~ '^[0-8]$' then
      made := made || jsonb_build_object(field, given::integer);
    -- Done twice is done, whenever that was.
    elsif field = 'done' and kind = 'null' then
      made := made || jsonb_build_object(field, false);
    elsif field = 'done' and kind = 'string' and given ~ moment
      and given::timestamptz is not null then
      made := made || jsonb_build_object(field, true);
    elsif field = 'trash' and kind = 'boolean' then
      made := made || jsonb_build_object(field, given::boolean);
    else
      raise exception 'TASK_CHANGE_FORM' using errcode = '22023';
    end if;
  end loop;
  return made;
exception
  when invalid_datetime_format or datetime_field_overflow
    or invalid_time_zone_displacement_value then
    raise exception 'TASK_CHANGE_FORM' using errcode = '22023';
end;
$$;

revoke all on function private.task_change_value(text, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function private.task_change_value(text, jsonb)
  to service_role;

-- Main's own lock for this right: the member, the workspace and the grants stay
-- as they are until the change is through. It only answers yes or no, and waits
-- at most 3 seconds. Main keeps its function closed to everybody, so the server
-- role comes in through this one.
create or replace function private.lock_task_change_edit(
  p_ws_id uuid,
  p_actor_user_id uuid
)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  return private.task_recurrence_lock_member_edit(p_ws_id, p_actor_user_id);
end;
$$;

revoke all on function private.lock_task_change_edit(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.lock_task_change_edit(uuid, uuid)
  to service_role;

-- Outcomes that are stored and final:
--   saved      written now, or the task already had this value
--   conflict   somebody else changed this field group, or for a deletion
--              anything the app shows of the task; nothing written
--   not_valid  the board's rules, a full limit, a list that cannot take the
--              task, no list for what is done, or a taken ID do not allow it;
--              nothing written. A taken ID says nothing about whose it is.
--   gone       deleted, in the trash (also its list or board) or not in this
--              workspace, not told apart. For a new task: its list
-- Refusals, with nothing stored and nothing written:
--   no_access  no member of the workspace
--   no_edit    a member who may not edit tasks
-- Errors, with nothing stored and nothing written:
--   22023  wrong form
--   P0409  the ID was used for another request
--   55P03, 40P01, 40001, PT409  something else holds the task; the same request
--          can be sent again
--   22001, 23514  too large for main, such as a notification that would hold a
--          long description; does not pass by itself, so the caller stops
--          repeating it, keeps the text and tells the person
-- The caller takes the person from the checked session, never from the request.
--
-- Field groups, each with its earlier and its new value:
--   title, description, list, priority, dates, estimate, done
--   trash  to delete: earlier is the whole task, new is {"trash": true}
--          to bring back: {"trash": true} and {"trash": false}
--   new    earlier is null, new is the whole task
-- p_description_state is the state of the website's editor for the new
-- description. The caller makes it from the text, as every other route does. It
-- is not part of the request, so another version of the editor can still repeat
-- one.
-- After a deletion the caller takes the task off the calendars, also when the
-- outcome is a stored one: it can be done twice, and the first try may have
-- stopped in between.
create or replace function public.save_task_change_once(
  p_ws_id uuid,
  p_actor_user_id uuid,
  p_task_id uuid,
  p_change_id uuid,
  p_field_group text,
  p_before jsonb,
  p_after jsonb,
  p_description_state jsonb default null
)
returns table (outcome text, replayed boolean)
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
set lock_timeout = '5s'
as $$
declare
  v_before jsonb;
  v_after jsonb;
  v_now jsonb;
  v_hash text;
  v_receipt private.task_write_receipts%rowtype;
  v_task public.tasks%rowtype;
  v_board public.workspace_boards%rowtype;
  v_from public.task_lists%rowtype;
  v_to public.task_lists%rowtype;
  v_other public.task_lists%rowtype;
  v_is_done boolean;
  v_is_new boolean := p_field_group is not distinct from 'new';
  v_is_deletion boolean;
  -- What is compared: a deletion looks at the whole task.
  v_compared text;
  v_estimate integer;
  v_done_at timestamptz;
  v_state smallint[];
  v_first bigint;
  v_updates jsonb;
  v_outcome text;
begin
  if p_ws_id is null or p_actor_user_id is null or p_task_id is null
    or p_change_id is null
    or p_field_group is not distinct from 'whole'
  then
    raise exception 'TASK_CHANGE_FORM' using errcode = '22023';
  end if;
  v_after := private.task_change_value(
    case when v_is_new then 'whole' else p_field_group end, p_after
  );
  v_is_deletion := coalesce((v_after ->> 'trash')::boolean, false);
  v_compared := case when v_is_deletion then 'whole' else p_field_group end;
  if v_is_new then
    if p_before is not null and jsonb_typeof(p_before) <> 'null' then
      raise exception 'TASK_CHANGE_FORM' using errcode = '22023';
    end if;
  else
    v_before := private.task_change_value(v_compared, p_before);
  end if;
  if (v_after ? 'title'
      and char_length(v_after ->> 'title') not between 1 and 1024)
    or char_length(v_after ->> 'description') > 100000
    -- Bringing back what was not in the trash is no request.
    or (p_field_group = 'trash' and not v_is_deletion
      and v_before <> '{"trash": true}'::jsonb)
  then
    raise exception 'TASK_CHANGE_FORM' using errcode = '22023';
  end if;
  if p_description_state is not null
    and jsonb_typeof(p_description_state) <> 'null'
  then
    if v_after ->> 'description' is null
      or jsonb_typeof(p_description_state) <> 'array'
      or exists (
        select 1
        from jsonb_array_elements(p_description_state) as part(value)
        where jsonb_typeof(part.value) <> 'number'
          or part.value::text !~ '^([0-9]|[1-9][0-9]|1[0-9]{2}|2[0-4][0-9]|25[0-5])$'
      )
    then
      raise exception 'TASK_CHANGE_FORM' using errcode = '22023';
    end if;
    select array_agg(part.value::smallint order by part.place) into v_state
    from jsonb_array_elements_text(p_description_state)
      with ordinality as part(value, place);
  end if;

  -- Access before the receipt, so that a removed person learns no outcome. The
  -- locks make a removal wait until this change is through, or this change see
  -- the removal. The same goes for the right to edit.
  if not private.lock_task_change_edit(p_ws_id, p_actor_user_id) then
    perform 1
    from public.workspace_members member
    where member.ws_id = p_ws_id
      and member.user_id = p_actor_user_id
      and member.type = 'MEMBER'::public.workspace_member_type;
    return query
      select case when found then 'no_edit'::text else 'no_access' end, false;
    return;
  end if;
  if not public.is_org_member(p_actor_user_id, p_ws_id) then
    return query select 'no_access'::text, false;
    return;
  end if;

  v_done_at := (p_after ->> 'done')::timestamptz;
  v_hash := encode(
    sha256(
      convert_to(
        jsonb_build_object(
          'v', 1,
          'workspace', p_ws_id,
          'task', p_task_id,
          'group', p_field_group,
          'before', v_before,
          'after', v_after,
          'done_at', floor(extract(epoch from v_done_at) * 1000)::bigint
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  -- A second copy of the same request waits here until the first is through.
  insert into private.task_write_receipts (
    user_id, change_id, ws_id, entry_id, request_hash
  )
  values (p_actor_user_id, p_change_id, p_ws_id, p_task_id, v_hash)
  on conflict (user_id, change_id) do nothing;

  if not found then
    select receipt.* into strict v_receipt
    from private.task_write_receipts receipt
    where receipt.user_id = p_actor_user_id
      and receipt.change_id = p_change_id;
    if v_receipt.request_hash <> v_hash then
      raise exception 'TASK_CHANGE_ID_REUSED' using errcode = 'P0409';
    end if;
    if v_receipt.outcome is null then
      raise exception 'TASK_CHANGE_RECEIPT_WITHOUT_OUTCOME';
    end if;
    return query select v_receipt.outcome, true;
    return;
  end if;

  if not v_is_new then
    -- The workspace first, without a lock, so that nobody can hold up or time
    -- a task of a workspace they are not in. Not in one query with the lock: a
    -- task that is being moved at this moment would drop out of it. Where it is
    -- after the wait is compared again below.
    perform 1
    from public.tasks task
    join public.task_lists list on list.id = task.list_id
    join public.workspace_boards board on board.id = list.board_id
    where task.id = p_task_id
      and board.ws_id = p_ws_id;
    if found then
      select task.* into v_task
      from public.tasks task
      where task.id = p_task_id
      for no key update;
    end if;
    if v_task.id is null then
      null;
    elsif p_field_group = 'trash' and not v_is_deletion then
      -- Coming back, it counts again as a task of its list. The lock keeps the
      -- list from being deleted as an empty one at the same moment.
      select list.* into v_from
      from public.task_lists list
      where list.id = v_task.list_id
        and list.deleted is not true
      for share;
    elsif v_task.deleted_at is null or p_field_group = 'trash' then
      select list.* into v_from
      from public.task_lists list
      where list.id = v_task.list_id
        and list.deleted is not true;
    end if;
  end if;

  -- Where the task shall be. The lock keeps the list from being deleted before
  -- the task is in it.
  if v_after ? 'list' then
    select list.* into v_to
    from public.task_lists list
    join public.workspace_boards board on board.id = list.board_id
    where list.id = (v_after ->> 'list')::uuid
      and list.deleted is not true
      and board.ws_id = p_ws_id
      and board.deleted_at is null
    for share of list;
  end if;

  select board.* into v_board
  from public.workspace_boards board
  where board.id = case when v_is_new then v_to.board_id else v_from.board_id end
    and board.ws_id = p_ws_id
    and board.deleted_at is null;

  if v_board.id is not null and not v_is_new then
    v_now := private.task_change_value(
      v_compared,
      case v_compared
        when 'title' then jsonb_build_object('title', v_task.name)
        when 'description' then
          jsonb_build_object('description', v_task.description)
        when 'list' then jsonb_build_object('list', v_task.list_id)
        when 'priority' then jsonb_build_object('priority', v_task.priority)
        when 'dates' then jsonb_build_object(
          'start', v_task.start_date, 'end', v_task.end_date
        )
        when 'estimate' then
          jsonb_build_object('estimate', v_task.estimation_points)
        when 'done' then jsonb_build_object(
          'done', coalesce(v_task.completed_at, v_task.closed_at)
        )
        when 'trash' then
          jsonb_build_object('trash', v_task.deleted_at is not null)
        when 'whole' then jsonb_build_object(
          'title', v_task.name,
          'description', v_task.description,
          'list', v_task.list_id,
          'priority', v_task.priority,
          'start', v_task.start_date,
          'end', v_task.end_date,
          'estimate', v_task.estimation_points,
          'done', coalesce(v_task.completed_at, v_task.closed_at)
        )
      end
    );
  end if;
  v_estimate := (v_after ->> 'estimate')::integer;

  -- The list says whether a task is done: main's trigger sets the dates by the
  -- kind of the list at every write, and takes off those that don't fit. So a
  -- tick moves the task, as on the website: to the first list for what is done,
  -- else to the first closed one. An open one again goes back to where it was,
  -- if it can, else to the first list for open tasks.
  v_is_done := (v_after ->> 'done')::boolean;
  if v_board.id is not null and (
    (p_field_group = 'done' and v_now <> v_after)
    or (v_is_new and v_is_done and v_to.status not in ('done', 'closed'))
  ) then
    select list.* into v_other
    from public.task_lists list
    where list.board_id = v_board.id
      and list.deleted is not true
      and list.archived is not true
      and list.status <> 'documents'
      and (list.status in ('done', 'closed')) = v_is_done
    order by
      list.id = v_from.id desc nulls last,
      not v_is_done and list.id::text = (
        select history.old_value #>> '{}'
        from public.task_history history
        where history.task_id = p_task_id
          and history.field_name = 'list_id'
          and history.new_value #>> '{}' = v_from.id::text
        order by history.changed_at desc
        limit 1
      ) desc nulls last,
      list.status = 'done' desc,
      list.position nulls last,
      list.id
    limit 1
    for share;
    -- A board may have no such list. A new task is then saved as an open one.
    if found then
      v_to := v_other;
    end if;
  end if;

  if v_board.id is null then
    v_outcome := 'gone';
  elsif (v_is_deletion and v_task.deleted_at is not null)
    or (not v_is_deletion and v_now = v_after)
  then
    v_outcome := 'saved';
  elsif not v_is_new and v_now <> v_before then
    v_outcome := 'conflict';
  elsif (p_field_group = 'estimate' or v_estimate is not null) and (
    v_board.estimation_type is null
    or (v_estimate = 0 and not v_board.allow_zero_estimates)
    or v_estimate > case when v_board.extended_estimation then 8 else 5 end
  ) then
    v_outcome := 'not_valid';
  elsif (p_field_group = 'list' and (v_to.id is null or v_to.archived is true))
    or (p_field_group = 'done' and v_to.id is null)
  then
    v_outcome := 'not_valid';
  else
    -- The moment the person ticked it, as far as that can be true. Only if
    -- there is one: greatest and least pass over a null.
    if v_done_at is not null then
      v_done_at := least(greatest(v_done_at, v_task.created_at), now());
    end if;
    begin
      if v_is_new then
        -- On top of its list, as on the website.
        select min(place.sort_key) into v_first
        from (
          select task.sort_key
          from public.tasks task
          where task.list_id = v_to.id and task.deleted_at is null
          union all
          select override.personal_sort_key
          from public.task_user_overrides override
          where override.user_id = p_actor_user_id
            and override.personal_board_id = v_to.board_id
            and override.personal_list_id = v_to.id
        ) as place(sort_key);
        -- The trigger takes off the date that does not fit the list.
        insert into public.tasks (
          id, name, description, description_yjs_state, creator_id, list_id,
          priority, start_date, end_date, estimation_points, sort_key,
          completed, completed_at, closed_at
        )
        values (
          p_task_id,
          v_after ->> 'title',
          v_after ->> 'description',
          v_state,
          p_actor_user_id,
          v_to.id,
          (v_after ->> 'priority')::public.task_priority,
          (p_after ->> 'start')::timestamptz,
          (p_after ->> 'end')::timestamptz,
          v_estimate,
          case when v_first is null then 1000000000 when v_first > 1 then v_first / 2
            else v_first - 1 end,
          v_done_at is not null,
          v_done_at,
          v_done_at
        )
        on conflict (id) do nothing;
        v_outcome := case when found then 'saved' else 'not_valid' end;
      else
        v_updates := case p_field_group
          when 'title' then jsonb_build_object('name', v_after -> 'title')
          when 'description' then jsonb_build_object(
            'description', v_after -> 'description',
            'description_yjs_state', to_jsonb(v_state)
          )
          when 'priority' then
            jsonb_build_object('priority', v_after -> 'priority')
          -- Only the date that is another one, as the website sends it. The
          -- other keeps its microseconds and gets no line in the history.
          when 'dates' then
            case when v_after -> 'start' = v_now -> 'start' then '{}'::jsonb
              else jsonb_build_object('start_date', p_after -> 'start')
            end
            || case when v_after -> 'end' = v_now -> 'end' then '{}'::jsonb
              else jsonb_build_object('end_date', p_after -> 'end')
            end
          when 'estimate' then
            jsonb_build_object('estimation_points', v_after -> 'estimate')
          when 'done' then jsonb_build_object(
            'list_id', v_to.id,
            'completed', v_done_at is not null,
            'completed_at', v_done_at,
            'closed_at', v_done_at
          )
          when 'trash' then jsonb_build_object(
            'deleted_at', case when v_is_deletion then now() end
          )
          -- This can finish a task or open it again. The trigger sees to it.
          when 'list' then jsonb_build_object('list_id', v_after -> 'list')
        end;
        perform 1
        from public.update_task_with_relations(
          p_task_id := p_task_id,
          p_task_updates := v_updates,
          p_actor_user_id := p_actor_user_id,
          p_require_active := v_task.deleted_at is null
        );
        if not found then
          raise exception 'TASK_CHANGE_NOT_WRITTEN';
        end if;
        v_outcome := 'saved';
      end if;
    exception
      -- A hard limit of the board is full, or a repeated task has as many open
      -- copies as it may. That is an answer, so it is stored like one;
      -- otherwise a late copy could be saved once there is room.
      when raise_exception or sqlstate 'PT409' then
        if sqlerrm not in (
          'TASK_CAPACITY_EXCEEDED', 'TASK_RECURRENCE_OPEN_CAPACITY'
        ) then
          raise;
        end if;
        v_outcome := 'not_valid';
    end;
  end if;

  update private.task_write_receipts receipt
  set outcome = v_outcome
  where receipt.user_id = p_actor_user_id
    and receipt.change_id = p_change_id;
  if not found then
    raise exception 'TASK_CHANGE_RECEIPT_LOST';
  end if;

  return query select v_outcome, false;
end;
$$;

comment on function public.save_task_change_once(
  uuid, uuid, uuid, uuid, text, jsonb, jsonb, jsonb
) is
  'Saves one offline change of a task, a new one included, exactly once: checks access, claims the receipt, locks the task, compares the earlier value, writes and stores the outcome. Changes go through update_task_with_relations.';

revoke all on function public.save_task_change_once(
  uuid, uuid, uuid, uuid, text, jsonb, jsonb, jsonb
) from public, anon, authenticated;
-- tuturuuu: reviewed(function-grant): public.save_task_change_once(uuid,uuid,uuid,uuid,text,jsonb,jsonb,jsonb) review=service-role-offline-task-changes
grant execute on function public.save_task_change_once(
  uuid, uuid, uuid, uuid, text, jsonb, jsonb, jsonb
) to service_role;

-- The same for a list of tasks, one value of a field group: "name", "look" for
-- its kind and colour, "trash", "whole" for everything the app shows of it, and
-- "new", which also says on which board.
create or replace function private.task_list_change_value(p_field_group text, p_value jsonb)
returns jsonb
language plpgsql
immutable
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  blank constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  uuid_form constant text := '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$';
  fields text[];
  field text;
  kind text;
  given text;
  made jsonb := '{}'::jsonb;
begin
  fields := case p_field_group
    when 'name' then array['name']
    when 'look' then array['status', 'colour']
    when 'trash' then array['trash']
    when 'whole' then array['name', 'status', 'colour']
    when 'new' then array['board', 'name', 'status', 'colour']
  end;
  if fields is null
    or p_value is null
    or jsonb_typeof(p_value) is distinct from 'object'
    or not p_value ?& fields
    or p_value - fields <> '{}'::jsonb
  then
    raise exception 'TASK_CHANGE_FORM' using errcode = '22023';
  end if;

  foreach field in array fields loop
    kind := jsonb_typeof(p_value -> field);
    given := p_value ->> field;
    if field = 'name' and kind = 'string' then
      made := made || jsonb_build_object(field, btrim(given, blank));
    elsif field = 'board' and kind = 'string' and given ~ uuid_form then
      made := made || jsonb_build_object(field, lower(given));
    elsif field = 'status' and kind = 'string' and given in (
      'not_started', 'active', 'review', 'done', 'closed', 'documents'
    ) then
      made := made || jsonb_build_object(field, given);
    elsif field = 'colour' and kind = 'string' and given in (
      'GRAY', 'RED', 'BLUE', 'GREEN', 'YELLOW', 'ORANGE', 'PURPLE', 'PINK',
      'INDIGO', 'CYAN'
    ) then
      made := made || jsonb_build_object(field, given);
    elsif field = 'trash' and kind = 'boolean' then
      made := made || jsonb_build_object(field, given::boolean);
    else
      raise exception 'TASK_CHANGE_FORM' using errcode = '22023';
    end if;
  end loop;
  return made;
end;
$$;

revoke all on function private.task_list_change_value(text, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function private.task_list_change_value(text, jsonb)
  to service_role;

-- One change of a list, saved exactly once. Access, receipts, outcomes and
-- errors are those of save_task_change_once above, and the change IDs are
-- shared: one ID never stands for a task and a list.
--
-- Field groups, each with its earlier and its new value:
--   name, look
--   trash  to delete: earlier is the whole list, new is {"trash": true}
--          to bring back: {"trash": true} and {"trash": false}
--   new    earlier is null, new is the whole list and its board
-- A list with a task that is not in the trash is not deleted: "conflict". The
-- app sends its deleted tasks first, each compared by itself, so what is left
-- is one that the person has not seen or that somebody has changed.
-- A name that another list of the board has is "name_taken", an outcome of its
-- own, so that the app can ask for another one. The website refuses it too.
create or replace function public.save_task_list_change_once(
  p_ws_id uuid,
  p_actor_user_id uuid,
  p_list_id uuid,
  p_change_id uuid,
  p_field_group text,
  p_before jsonb,
  p_after jsonb
)
returns table (outcome text, replayed boolean)
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
set lock_timeout = '5s'
as $$
declare
  v_before jsonb;
  v_after jsonb;
  v_now jsonb;
  v_hash text;
  v_receipt private.task_write_receipts%rowtype;
  v_list public.task_lists%rowtype;
  v_board_id uuid;
  v_is_new boolean := p_field_group is not distinct from 'new';
  v_is_deletion boolean;
  v_constraint text;
  v_outcome text;
begin
  if p_ws_id is null or p_actor_user_id is null or p_list_id is null
    or p_change_id is null
    or p_field_group is not distinct from 'whole'
  then
    raise exception 'TASK_CHANGE_FORM' using errcode = '22023';
  end if;
  v_after := private.task_list_change_value(p_field_group, p_after);
  v_is_deletion := coalesce((v_after ->> 'trash')::boolean, false);
  if v_is_new then
    if p_before is not null and jsonb_typeof(p_before) <> 'null' then
      raise exception 'TASK_CHANGE_FORM' using errcode = '22023';
    end if;
  else
    v_before := private.task_list_change_value(
      case when v_is_deletion then 'whole' else p_field_group end, p_before
    );
  end if;
  if (v_after ? 'name'
      and char_length(v_after ->> 'name') not between 1 and 128)
    or (p_field_group = 'trash' and not v_is_deletion
      and v_before <> '{"trash": true}'::jsonb)
  then
    raise exception 'TASK_CHANGE_FORM' using errcode = '22023';
  end if;

  -- Access before the receipt, in the same way and order as for a task.
  if not private.lock_task_change_edit(p_ws_id, p_actor_user_id) then
    perform 1
    from public.workspace_members member
    where member.ws_id = p_ws_id
      and member.user_id = p_actor_user_id
      and member.type = 'MEMBER'::public.workspace_member_type;
    return query
      select case when found then 'no_edit'::text else 'no_access' end, false;
    return;
  end if;
  if not public.is_org_member(p_actor_user_id, p_ws_id) then
    return query select 'no_access'::text, false;
    return;
  end if;

  v_hash := encode(
    sha256(
      convert_to(
        jsonb_build_object(
          'v', 1,
          'workspace', p_ws_id,
          -- For a task this is called "task", so the two never look the same.
          'task_list', p_list_id,
          'group', p_field_group,
          'before', v_before,
          'after', v_after
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  insert into private.task_write_receipts (
    user_id, change_id, ws_id, entry_id, request_hash
  )
  values (p_actor_user_id, p_change_id, p_ws_id, p_list_id, v_hash)
  on conflict (user_id, change_id) do nothing;

  if not found then
    select receipt.* into strict v_receipt
    from private.task_write_receipts receipt
    where receipt.user_id = p_actor_user_id
      and receipt.change_id = p_change_id;
    if v_receipt.request_hash <> v_hash then
      raise exception 'TASK_CHANGE_ID_REUSED' using errcode = 'P0409';
    end if;
    if v_receipt.outcome is null then
      raise exception 'TASK_CHANGE_RECEIPT_WITHOUT_OUTCOME';
    end if;
    return query select v_receipt.outcome, true;
    return;
  end if;

  if v_is_new then
    -- The website makes a list under this lock, which keeps the places apart.
    select board.id into v_board_id
    from public.workspace_boards board
    where board.id = (v_after ->> 'board')::uuid
      and board.ws_id = p_ws_id
      and board.deleted_at is null
    for update;
  else
    -- The workspace first, without a lock, as for a task.
    perform 1
    from public.task_lists list
    join public.workspace_boards board on board.id = list.board_id
    where list.id = p_list_id
      and board.ws_id = p_ws_id;
    -- To delete it, the strongest lock: whoever is putting a task into it is
    -- waited for, and nobody can put one in until this is through.
    if not found then
      null;
    elsif v_is_deletion then
      select list.* into v_list
      from public.task_lists list
      where list.id = p_list_id
      for update;
    else
      select list.* into v_list
      from public.task_lists list
      where list.id = p_list_id
      for no key update;
    end if;
    if v_list.deleted is not true or p_field_group = 'trash' then
      select board.id into v_board_id
      from public.workspace_boards board
      where board.id = v_list.board_id
        and board.ws_id = p_ws_id
        and board.deleted_at is null;
    end if;
    -- Old lists may hold no name, or a colour that is none. The app shows such
    -- a colour as gray, and says so in the earlier value.
    v_now := case
      when p_field_group = 'trash' and not v_is_deletion then
        jsonb_build_object('trash', v_list.deleted is true)
      else (
        select jsonb_object_agg(part.key, part.value)
        from jsonb_each(
          jsonb_build_object(
            'name', private.task_list_change_value(
              'name', jsonb_build_object('name', coalesce(v_list.name, ''))
            ) -> 'name',
            'status', coalesce(v_list.status::text, 'not_started'),
            'colour', case when upper(v_list.color) in (
              'GRAY', 'RED', 'BLUE', 'GREEN', 'YELLOW', 'ORANGE', 'PURPLE',
              'PINK', 'INDIGO', 'CYAN'
            ) then upper(v_list.color) else 'GRAY' end
          )
        ) as part(key, value)
        where v_before ? part.key
      )
    end;
  end if;

  if v_board_id is null then
    v_outcome := 'gone';
  elsif (v_is_deletion and v_list.deleted is true)
    or (not v_is_new and not v_is_deletion and v_now = v_after)
  then
    v_outcome := 'saved';
  elsif not v_is_new and v_now <> v_before then
    v_outcome := 'conflict';
  elsif v_is_deletion and exists (
    select 1
    from public.tasks task
    where task.list_id = p_list_id
      and task.deleted_at is null
  ) then
    v_outcome := 'conflict';
  else
    begin
      if v_is_new then
        insert into public.task_lists (
          id, board_id, name, status, color, position, deleted, creator_id
        )
        values (
          p_list_id,
          v_board_id,
          v_after ->> 'name',
          (v_after ->> 'status')::public.task_board_status,
          v_after ->> 'colour',
          (
            select coalesce(max(other.position), 0) + 1
            from public.task_lists other
            where other.board_id = v_board_id
              and other.deleted = false
          ),
          false,
          p_actor_user_id
        )
        on conflict (id) do nothing;
        v_outcome := case when found then 'saved' else 'not_valid' end;
      else
        update public.task_lists list
        set name = case when p_field_group = 'name'
            then v_after ->> 'name' else list.name end,
          status = case when p_field_group = 'look'
            then (v_after ->> 'status')::public.task_board_status
            else list.status end,
          color = case when p_field_group = 'look'
            then v_after ->> 'colour' else list.color end,
          deleted = case when p_field_group = 'trash'
            then v_is_deletion else list.deleted end
        where list.id = p_list_id;
        if not found then
          raise exception 'TASK_CHANGE_NOT_WRITTEN';
        end if;
        v_outcome := 'saved';
      end if;
    exception
      when unique_violation then
        get stacked diagnostics v_constraint = constraint_name;
        if v_constraint is distinct from
          'idx_task_lists_unique_board_normalized_name'
        then
          raise;
        end if;
        v_outcome := 'name_taken';
      -- Its repeated tasks would be open again, and there are too many of them.
      when sqlstate 'PT409' then
        if sqlerrm not in (
          'TASK_RECURRENCE_OPEN_CAPACITY',
          'TASK_RECURRENCE_LIST_RECLASSIFICATION_LIMIT'
        ) then
          raise;
        end if;
        v_outcome := 'not_valid';
    end;
  end if;

  update private.task_write_receipts receipt
  set outcome = v_outcome
  where receipt.user_id = p_actor_user_id
    and receipt.change_id = p_change_id;
  if not found then
    raise exception 'TASK_CHANGE_RECEIPT_LOST';
  end if;

  return query select v_outcome, false;
end;
$$;

comment on function public.save_task_list_change_once(
  uuid, uuid, uuid, uuid, text, jsonb, jsonb
) is
  'Saves one offline change of a task list, a new one included, exactly once: checks access, claims the receipt, locks the list, compares the earlier value, writes and stores the outcome. A list that still holds a task is not deleted.';

revoke all on function public.save_task_list_change_once(
  uuid, uuid, uuid, uuid, text, jsonb, jsonb
) from public, anon, authenticated;
-- tuturuuu: reviewed(function-grant): public.save_task_list_change_once(uuid,uuid,uuid,uuid,text,jsonb,jsonb) review=service-role-offline-task-changes
grant execute on function public.save_task_list_change_once(
  uuid, uuid, uuid, uuid, text, jsonb, jsonb
) to service_role;

-- Deletes at most p_limit receipts older than 120 days. After that the same
-- change would count as a new one. So before this runs for the first time, the
-- app and the route must refuse to repeat a change 90 days after its first try.
-- Meant for a job of its own every ten minutes; no pg_cron schedule is added.
-- The job sets its statement_timeout itself, before the call: set on the
-- function, it would not hold for the call that is already running.
create or replace function private.prune_task_write_receipts(p_limit integer default 1000)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
set lock_timeout = '1s'
as $$
declare
  v_deleted integer;
begin
  if p_limit is null or p_limit not between 1 and 1000 then
    raise exception 'p_limit must be between 1 and 1000' using errcode = '22023';
  end if;

  with expired as (
    select receipt.user_id, receipt.change_id
    from private.task_write_receipts receipt
    where receipt.created_at < transaction_timestamp() - interval '120 days'
    order by receipt.created_at
    limit p_limit
    for update skip locked
  )
  delete from private.task_write_receipts receipt
  using expired
  where receipt.user_id = expired.user_id
    and receipt.change_id = expired.change_id;
  get diagnostics v_deleted = row_count;

  return jsonb_build_object('deleted', v_deleted);
end;
$$;

revoke all on function private.prune_task_write_receipts(integer)
  from public, anon, authenticated;
grant execute on function private.prune_task_write_receipts(integer)
  to service_role;

notify pgrst, 'reload schema';

commit;
