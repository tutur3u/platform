set local lock_timeout = '2s';
set local statement_timeout = '30s';

-- An archived playground keeps its files, runs and access by id. Archiving
-- only moves it out of the recent list and frees a slot under the per-account
-- limit of 20 active playgrounds, so creating a playground never fails at the
-- limit while an idle one can be archived.
alter table private.learn_playgrounds add column archived_at timestamptz;
create index learn_playgrounds_owner_active
  on private.learn_playgrounds (actor_id, updated_at)
  where archived_at is null;

-- Archives the owner's playgrounds unused for 14 days, then the least recently
-- used ones until `p_free` slots are open. Use is the latest save, checkpoint or
-- run. A playground with a queued or running job, and `p_keep`, stay active.
-- Callers hold the owner's advisory lock.
-- tuturuuu: no-grant (internal)
create function private.archive_idle_learn_playgrounds(
  p_actor_id uuid, p_free integer, p_keep uuid default null
) returns integer
language plpgsql set search_path = pg_catalog, pg_temp
as $$
declare v_archived integer;
begin
  with candidates as (
    select p.id,
      greatest(p.updated_at, coalesce((
        select max(r.created_at) from private.learn_playground_runs j
        join private.devbox_runs r on r.id = j.run_id
        where j.project_id = p.id), p.updated_at)) as used_at
    from private.learn_playgrounds p
    where p.actor_id = p_actor_id and p.archived_at is null
      and p.id is distinct from p_keep
      and not exists (
        select 1 from private.learn_playground_runs j
        join private.devbox_runs r on r.id = j.run_id
        where j.project_id = p.id
          and r.status in ('queued', 'running', 'cancel_requested'))
  ),
  active as (
    select count(*) as n from private.learn_playgrounds
    where actor_id = p_actor_id and archived_at is null
  ),
  ranked as (
    select c.id, c.used_at,
      row_number() over (order by c.used_at asc, c.id) as oldest
    from candidates c
  )
  update private.learn_playgrounds p set archived_at = now()
  from ranked, active
  where p.id = ranked.id
    and (ranked.used_at < now() - interval '14 days'
      or ranked.oldest <= active.n - (20 - p_free));
  get diagnostics v_archived = row_count;
  return v_archived;
end;
$$;
revoke all on function private.archive_idle_learn_playgrounds(uuid, integer, uuid)
from public, anon, authenticated, service_role;

create or replace function private.create_learn_playground(
  p_actor_id uuid, p_name text, p_language text, p_meeting_id uuid default null
) returns uuid
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
declare v_id uuid; v_ws uuid;
begin
  if not private.account_playgrounds_allowed(p_actor_id)
    and not private.meeting_programming_elevated(p_meeting_id, p_actor_id) then
    raise insufficient_privilege;
  end if;
  v_ws := private.account_personal_workspace(p_actor_id);
  if v_ws is null then
    raise exception 'Personal workspace missing' using errcode = 'P0002';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_actor_id::text, 21));
  perform private.archive_idle_learn_playgrounds(p_actor_id, 1);
  -- Only playgrounds with a queued or running job can still fill the limit.
  if (select count(*) from private.learn_playgrounds
      where actor_id = p_actor_id and archived_at is null) >= 20 then
    raise exception 'Project limit' using errcode = '22023';
  end if;
  insert into private.learn_playgrounds(actor_id, personal_ws_id, name, language)
  values (p_actor_id, v_ws, p_name, p_language)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function private.create_learn_playground(uuid, text, text, uuid)
from public, anon, authenticated;
grant execute on function private.create_learn_playground(uuid, text, text, uuid)
to service_role;

-- Returns an archived playground to the recent list as just used, archiving
-- the least recently used other one when the owner is at the limit.
create function private.restore_learn_playground(p_actor_id uuid, p_id uuid)
returns boolean
language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_actor_id::text, 21));
  if not exists (
    select 1 from private.learn_playgrounds
    where id = p_id and actor_id = p_actor_id
      and personal_ws_id = private.account_personal_workspace(p_actor_id)
  ) then
    raise exception 'Project missing' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from private.learn_playgrounds
    where id = p_id and archived_at is not null
  ) then
    perform private.archive_idle_learn_playgrounds(p_actor_id, 1, p_id);
    update private.learn_playgrounds set archived_at = null, updated_at = now()
    where id = p_id;
  end if;
  return true;
end;
$$;
revoke all on function private.restore_learn_playground(uuid, uuid)
from public, anon, authenticated;
grant execute on function private.restore_learn_playground(uuid, uuid)
to service_role;

-- Lists the owner's active playgrounds first, newest first, then archived ones
-- by most recent archive. `archived_at` rides along in each project.
create or replace function private.read_learn_playgrounds(
  p_actor_id uuid, p_id uuid default null
) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, pg_temp
as $$
declare v_ws uuid; v_result jsonb;
begin
  v_ws := private.account_personal_workspace(p_actor_id);
  if v_ws is null then
    raise exception 'Personal workspace missing' using errcode = 'P0002';
  end if;
  select coalesce(jsonb_agg(to_jsonb(project) order by project.archived_at is not null,
      project.archived_at desc, project.created_at desc), '[]'::jsonb)
  into v_result
  from (
    select p.*, (
      select jsonb_build_object('id', r.id, 'status', r.status)
      from private.learn_playground_runs j
      join private.devbox_runs r on r.id = j.run_id
      where j.project_id = p.id and j.operation in ('run', 'stop')
        and r.status in ('queued', 'running', 'cancel_requested')
      order by r.created_at desc limit 1
    ) as active_run
    from private.learn_playgrounds p
    where p.actor_id = p_actor_id and p.personal_ws_id = v_ws
      and (p_id is null or p.id = p_id)
    order by p.archived_at is not null, p.archived_at desc, p.created_at desc
    limit 100
  ) project;
  return jsonb_build_object(
    'personalWorkspaceId', v_ws,
    'allowed', private.account_playgrounds_allowed(p_actor_id),
    'projects', v_result
  );
end;
$$;
revoke all on function private.read_learn_playgrounds(uuid, uuid)
from public, anon, authenticated;
grant execute on function private.read_learn_playgrounds(uuid, uuid)
to service_role;
