-- Persists graded Meet activity results (live assessment, Quiz Arena, live
-- game) after the realtime room ends, so hosts can review, mark and release
-- them and each learner can read their own released results.
--
--   * The tables live in private with no direct table privileges for any
--     client role, service_role included. RLS is enabled as defense in
--     depth: meeting managers (the host or an active workspace admin) read
--     every row of their meeting, and an account reads only its own rows
--     once they are released. AI feedback sits in its own
--     table that only managers can read, so a learner policy can never expose
--     it.
--   * All reads and writes go through SECURITY DEFINER RPCs in private that
--     only service_role may execute. The realtime worker records results;
--     apps pass the signed-in actor to the read, mark, release and AI
--     feedback RPCs, which check it.
--   * Worker writes are bounded and idempotent. One call carries at most one
--     attempt (128 participants x 20 items). A row changes only when the
--     write's source_seq is newer than the stored one, so retries and
--     reordered deliveries are no-ops. A final snapshot seals the attempt:
--     later worker writes for it return without writing, which is the
--     durable stop fence, and the result trigger refuses new rows for a
--     sealed attempt from any writer. A meeting holds at most 200 attempts
--     and 10000 result rows.
--   * Hosts mark and release from the app only after the attempt is sealed,
--     so app writes and room writes never race on the same row.
--   * Deleting an account deletes the rows that name it and the AI drafts on
--     them; guest rows and other accounts' rows stay, and actor ids it left on
--     other rows are cleared. Worker writes skip rows for a deleted account,
--     so a delayed write cannot restore them.
--   * Lock order, shared by every writer: the actor's or named accounts'
--     Auth rows (FOR KEY SHARE), then meeting, attempt, result and AI draft.
--     A writer that needs a later level never waits on an earlier one while
--     holding it. The Auth lock makes an account deletion wait for a write
--     that names the account, so its erasure sees that write. Foreign-key
--     actions follow the same order: deleting a meeting cascades meeting →
--     attempt → result → AI draft, and the set-null detach from a deleted
--     activity instance or releasing user locks only the attempt row and
--     takes no meeting lock.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create table private.meet_activity_attempts (
  id uuid primary key default gen_random_uuid(),
  ws_id uuid not null references public.workspaces (id) on delete cascade,
  meeting_id uuid not null references public.workspace_meetings (id) on delete cascade,
  activity_instance_id uuid references private.meet_activity_instances (id) on delete set null,
  activity_kind text not null,
  attempt_id uuid not null,
  title text not null,
  item_count smallint not null default 0,
  finalized_at timestamptz,
  released_at timestamptz,
  released_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint meet_activity_attempts_kind_check
    check (activity_kind in ('live-assessment', 'quiz', 'live-game')),
  constraint meet_activity_attempts_title_check
    check (char_length(btrim(title)) between 1 and 120),
  constraint meet_activity_attempts_item_count_check
    check (item_count between 0 and 50),
  constraint meet_activity_attempts_meeting_attempt_key
    unique (meeting_id, attempt_id)
);

comment on table private.meet_activity_attempts is
  'One graded Meet activity attempt per meeting: what ran, whether its results are sealed, and whether they are released to learners.';

create index meet_activity_attempts_ws_idx
  on private.meet_activity_attempts (ws_id, created_at desc);

create index meet_activity_attempts_instance_idx
  on private.meet_activity_attempts (activity_instance_id)
  where activity_instance_id is not null;

create index meet_activity_attempts_released_by_idx
  on private.meet_activity_attempts (released_by)
  where released_by is not null;

create table private.meet_activity_results (
  id uuid primary key default gen_random_uuid(),
  attempt_ref uuid not null references private.meet_activity_attempts (id) on delete cascade,
  ws_id uuid not null references public.workspaces (id) on delete cascade,
  meeting_id uuid not null references public.workspace_meetings (id) on delete cascade,
  item_id uuid not null,
  item_position smallint not null,
  item_kind text not null,
  item_prompt text not null,
  participant_alias uuid not null,
  account_id uuid references public.users (id) on delete cascade,
  participant_name text,
  answer text,
  choice smallint,
  correct boolean,
  revision integer not null default 0,
  score numeric(5, 2),
  feedback text,
  graded_by uuid references public.users (id) on delete set null,
  graded_at timestamptz,
  released_at timestamptz,
  source_seq bigint not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint meet_activity_results_item_key
    unique (attempt_ref, item_id, participant_alias),
  constraint meet_activity_results_position_check
    check (item_position between 0 and 49),
  constraint meet_activity_results_item_kind_check
    check (item_kind in ('short', 'long', 'choice', 'round')),
  constraint meet_activity_results_prompt_check
    check (char_length(btrim(item_prompt)) between 1 and 240),
  constraint meet_activity_results_name_check
    check (participant_name is null or char_length(participant_name) <= 120),
  constraint meet_activity_results_answer_check
    check (answer is null or char_length(answer) <= 2000),
  constraint meet_activity_results_choice_check
    check (choice is null or choice between 0 and 5),
  constraint meet_activity_results_revision_check
    check (revision >= 0),
  constraint meet_activity_results_score_check
    check (score is null or score between 0 and 100),
  constraint meet_activity_results_feedback_check
    check (feedback is null or char_length(feedback) <= 400),
  constraint meet_activity_results_graded_check
    check ((score is null) = (graded_at is null) and (feedback is null or score is not null)),
  constraint meet_activity_results_source_seq_check
    check (source_seq >= 0)
);

comment on table private.meet_activity_results is
  'Per participant and item results of a graded Meet activity attempt. participant_alias is the room participant id; account_id is set for signed-in participants.';

create index meet_activity_results_meeting_idx
  on private.meet_activity_results (meeting_id, attempt_ref);

create index meet_activity_results_account_idx
  on private.meet_activity_results (account_id, meeting_id)
  where account_id is not null;

create index meet_activity_results_ws_idx
  on private.meet_activity_results (ws_id);

create index meet_activity_results_graded_by_idx
  on private.meet_activity_results (graded_by)
  where graded_by is not null;

create table private.meet_activity_result_ai_feedback (
  result_id uuid primary key references private.meet_activity_results (id) on delete cascade,
  feedback text not null,
  result_revision integer not null,
  generated_by uuid references public.users (id) on delete set null,
  generated_at timestamptz not null default now(),
  constraint meet_activity_result_ai_feedback_text_check
    check (char_length(btrim(feedback)) between 1 and 1000),
  constraint meet_activity_result_ai_feedback_revision_check
    check (result_revision >= 0)
);

create index meet_activity_result_ai_feedback_generated_by_idx
  on private.meet_activity_result_ai_feedback (generated_by)
  where generated_by is not null;

comment on table private.meet_activity_result_ai_feedback is
  'Draft AI feedback for a Meet activity result. Managers only; a learner sees feedback only after a host copies it into the released result.';

alter table private.meet_activity_attempts enable row level security;
alter table private.meet_activity_results enable row level security;
alter table private.meet_activity_result_ai_feedback enable row level security;

-- No role writes these tables directly, service_role included: every write
-- goes through the private SECURITY DEFINER RPCs, which own the lock order,
-- the seal, the erasure fence and the caps.
revoke all on table private.meet_activity_attempts
  from public, anon, authenticated, service_role;
revoke all on table private.meet_activity_results
  from public, anon, authenticated, service_role;
revoke all on table private.meet_activity_result_ai_feedback
  from public, anon, authenticated, service_role;

create policy meet_activity_attempts_manager_select
  on private.meet_activity_attempts for select to authenticated
  using (
    public.is_org_member((select auth.uid()), ws_id)
    and exists (
      select 1 from public.workspace_meetings m
      where m.id = meeting_id
        and (
          m.creator_id = (select auth.uid())
          or public.has_workspace_permission(m.ws_id, (select auth.uid()), 'admin')
        )
    )
  );

create policy meet_activity_results_manager_select
  on private.meet_activity_results for select to authenticated
  using (
    public.is_org_member((select auth.uid()), ws_id)
    and exists (
      select 1 from public.workspace_meetings m
      where m.id = meeting_id
        and (
          m.creator_id = (select auth.uid())
          or public.has_workspace_permission(m.ws_id, (select auth.uid()), 'admin')
        )
    )
  );

create policy meet_activity_results_own_released_select
  on private.meet_activity_results for select to authenticated
  using (account_id = (select auth.uid()) and released_at is not null);

create policy meet_activity_result_ai_feedback_manager_select
  on private.meet_activity_result_ai_feedback for select to authenticated
  using (
    exists (
      select 1
      from private.meet_activity_results r
      join public.workspace_meetings m on m.id = r.meeting_id
      where r.id = result_id
        and public.is_org_member((select auth.uid()), r.ws_id)
        and (
          m.creator_id = (select auth.uid())
          or public.has_workspace_permission(m.ws_id, (select auth.uid()), 'admin')
        )
    )
  );

-- Keeps attempts bound to their meeting's workspace and immutable scope.
-- tuturuuu: no-grant (trigger)
create function private.guard_meet_activity_attempt_scope()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_ws_id uuid;
begin
  -- A foreign-key set-null (activity instance or releasing user deleted)
  -- reaches this trigger already holding the attempt row, so it must not
  -- then wait on the meeting. Such a detach only clears a reference: scope,
  -- seal and release state stay as they were, so it needs no meeting check.
  -- Any update that changes another column takes the full path below.
  if tg_op = 'UPDATE'
    and (pg_catalog.to_jsonb(new) - 'activity_instance_id' - 'released_by' - 'updated_at')
      = (pg_catalog.to_jsonb(old) - 'activity_instance_id' - 'released_by' - 'updated_at')
    and (new.activity_instance_id is null
      or new.activity_instance_id is not distinct from old.activity_instance_id)
    and (new.released_by is null or new.released_by is not distinct from old.released_by)
  then
    new.updated_at := pg_catalog.now();
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if new.ws_id is distinct from old.ws_id
      or new.meeting_id is distinct from old.meeting_id
      or new.attempt_id is distinct from old.attempt_id
      or new.activity_kind is distinct from old.activity_kind
    then
      raise exception 'Activity attempt scope is immutable' using errcode = '55000';
    end if;
    if old.finalized_at is not null and new.finalized_at is null then
      raise exception 'A sealed activity attempt cannot reopen' using errcode = '55000';
    end if;
    new.updated_at := pg_catalog.now();
  end if;

  select m.ws_id into v_ws_id
  from public.workspace_meetings m
  where m.id = new.meeting_id
  for share;

  if v_ws_id is distinct from new.ws_id then
    raise exception 'Activity attempt meeting must match its workspace' using errcode = '23514';
  end if;

  if new.activity_instance_id is not null and not exists (
    select 1 from private.meet_activity_instances i
    where i.id = new.activity_instance_id
      and i.ws_id = new.ws_id
      and i.activity_kind = new.activity_kind
  ) then
    raise exception 'Activity attempt instance must match its workspace and kind'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

revoke all on function private.guard_meet_activity_attempt_scope()
  from public, anon, authenticated, service_role;

create trigger guard_meet_activity_attempt_scope
  before insert or update on private.meet_activity_attempts
  for each row execute function private.guard_meet_activity_attempt_scope();

-- Copies the attempt's workspace and meeting onto each result, refuses new
-- results for a sealed attempt, and keeps a result's identity immutable.
-- tuturuuu: no-grant (trigger)
create function private.guard_meet_activity_result_scope()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_finalized_at timestamptz;
begin
  if tg_op = 'UPDATE' then
    if new.attempt_ref is distinct from old.attempt_ref
      or new.item_id is distinct from old.item_id
      or new.participant_alias is distinct from old.participant_alias
      or new.ws_id is distinct from old.ws_id
      or new.meeting_id is distinct from old.meeting_id
    then
      raise exception 'Activity result identity is immutable' using errcode = '55000';
    end if;
    new.updated_at := pg_catalog.now();
    return new;
  end if;

  select a.ws_id, a.meeting_id, a.finalized_at
  into new.ws_id, new.meeting_id, v_finalized_at
  from private.meet_activity_attempts a
  where a.id = new.attempt_ref;

  if v_finalized_at is not null then
    raise exception 'A sealed activity attempt takes no new results' using errcode = '55000';
  end if;

  return new;
end;
$$;

revoke all on function private.guard_meet_activity_result_scope()
  from public, anon, authenticated, service_role;

create trigger guard_meet_activity_result_scope
  before insert or update on private.meet_activity_results
  for each row execute function private.guard_meet_activity_result_scope();

-- Rejects moving a meeting across workspaces while it holds results.
-- tuturuuu: no-grant (trigger)
create function private.guard_meet_activity_attempt_meeting_move()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if new.ws_id is distinct from old.ws_id then
    perform private.require_read_committed();

    if exists (
      select 1 from private.meet_activity_attempts a where a.meeting_id = old.id
    ) then
      raise exception 'A meeting with Meet activity results cannot change workspace'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.guard_meet_activity_attempt_meeting_move()
  from public, anon, authenticated, service_role;

create trigger guard_meet_activity_attempt_meeting_move
  before update of ws_id on public.workspace_meetings
  for each row execute function private.guard_meet_activity_attempt_meeting_move();

-- Account deletion removes the rows that name the account, so no answer,
-- mark or AI draft (which cascades) of the account outlives it. Rows of other
-- accounts and guest rows are never touched, even under a shared participant
-- id. Deleting from auth.users does not remove the public.users row, so the
-- account_id cascade alone is not enough. Rows the account graded, released
-- or drafted stay and lose the actor id. The write RPC locks each named Auth
-- row before writing, so a write racing this deletion commits first and is
-- erased here. Locks follow the order every RPC uses: meeting, attempt,
-- result, AI draft.
-- tuturuuu: no-grant (trigger)
create function private.erase_meet_activity_results_account()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_attempts uuid[];
begin
  select coalesce(array_agg(distinct x.id order by x.id), '{}')
  into v_attempts
  from (
    select r.attempt_ref as id from private.meet_activity_results r
    where r.account_id = old.id or r.graded_by = old.id
    union
    select r.attempt_ref from private.meet_activity_result_ai_feedback f
    join private.meet_activity_results r on r.id = f.result_id
    where f.generated_by = old.id
    union
    select a.id from private.meet_activity_attempts a where a.released_by = old.id
  ) x;

  if pg_catalog.cardinality(v_attempts) = 0 then
    return old;
  end if;

  perform 1 from public.workspace_meetings m
  where m.id in (
    select a.meeting_id from private.meet_activity_attempts a
    where a.id = any (v_attempts)
  )
  order by m.id
  for share;
  perform 1 from private.meet_activity_attempts a
  where a.id = any (v_attempts)
  order by a.id
  for update;

  delete from private.meet_activity_results where account_id = old.id;
  update private.meet_activity_results set graded_by = null
    where graded_by = old.id;
  update private.meet_activity_result_ai_feedback set generated_by = null
    where generated_by = old.id;
  update private.meet_activity_attempts set released_by = null
    where released_by = old.id;
  return old;
end;
$$;

revoke all on function private.erase_meet_activity_results_account()
  from public, anon, authenticated, service_role;

create trigger erase_meet_activity_results_account
  after delete on auth.users
  for each row execute function private.erase_meet_activity_results_account();

commit;
