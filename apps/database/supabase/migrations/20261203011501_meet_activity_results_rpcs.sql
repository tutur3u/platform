-- Service-only RPCs over private.meet_activity_attempts and
-- private.meet_activity_results (20261203011500).
--
--   * record_meet_activity_results: the realtime worker's only write. One
--     call per grade event or final snapshot, at most one attempt and 2560
--     rows. Rows apply only when their source_seq is newer than the stored
--     one. A sealed attempt returns without writing (the stop fence).
--   * list_meet_activity_results: managers get every attempt, result and AI
--     draft for the meeting; any other actor gets only their own released
--     rows, without class counts or AI drafts.
--   * release_meet_activity_attempt, grade_meet_activity_result and
--     save_meet_activity_result_ai_feedback: manager actions on sealed
--     attempts. Grades and AI drafts name the answer revision they read.
--   * Error codes: 22023 invalid input (permanent for the worker), 42501
--     denied, P0002 missing, 55000 wrong state, 40001 stale revision, 54000
--     cap reached.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create function private.record_meet_activity_results(
  p_meeting_id uuid,
  p_activity_kind text,
  p_attempt_id uuid,
  p_activity_instance_id uuid,
  p_title text,
  p_item_count integer,
  p_released boolean,
  p_final boolean,
  p_rows jsonb
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_ws_id uuid;
  v_title text := btrim(coalesce(p_title, ''));
  v_attempt private.meet_activity_attempts;
  v_rows integer;
  v_distinct integer;
  v_new integer;
  v_total integer;
  v_applied integer := 0;
  v_account uuid;
  v_gone uuid[] := '{}';
begin
  if p_meeting_id is null
    or p_attempt_id is null
    or p_activity_kind is null
    or p_activity_kind not in ('live-assessment', 'quiz', 'live-game')
    or char_length(v_title) not between 1 and 120
    or p_item_count is null
    or p_item_count not between 0 and 50
    or p_released is null
    or p_final is null
    or p_rows is null
    or jsonb_typeof(p_rows) <> 'array'
  then
    raise exception 'Invalid activity results write' using errcode = '22023';
  end if;

  v_rows := jsonb_array_length(p_rows);
  if v_rows > 2560 then
    raise exception 'Too many activity results in one write' using errcode = '54000';
  end if;

  -- Reject a malformed batch as a whole with one permanent error code, so a
  -- worker never retries a write that can never apply.
  begin
    select count(*)::integer, count(distinct (x."itemId", x."participantId"))::integer
    into v_rows, v_distinct
    from jsonb_to_recordset(p_rows) as x(
      "itemId" uuid, "position" integer, "itemKind" text, "prompt" text,
      "participantId" uuid, "accountId" uuid, "name" text, "answer" text,
      "choice" integer, "revision" integer, "score" numeric, "feedback" text,
      "gradedBy" uuid, "gradedAt" timestamptz, "seq" bigint
    )
    where x."itemId" is not null
      and x."participantId" is not null
      and x."seq" >= 0
      and x."position" between 0 and 49
      and x."itemKind" in ('short', 'long', 'choice', 'round')
      and char_length(btrim(coalesce(x."prompt", ''))) between 1 and 240
      and char_length(coalesce(x."name", '')) <= 120
      and char_length(coalesce(x."answer", '')) <= 2000
      and (x."choice" is null or x."choice" between 0 and 5)
      and coalesce(x."revision", 0) >= 0
      and (x."score" is null or x."score" between 0 and 100)
      and char_length(coalesce(x."feedback", '')) <= 400;
  exception
    when invalid_text_representation
      or invalid_parameter_value
      or numeric_value_out_of_range
      or invalid_datetime_format
      or datetime_field_overflow
    then
      raise exception 'Invalid activity result row' using errcode = '22023';
  end;

  if v_rows <> jsonb_array_length(p_rows) then
    raise exception 'Invalid activity result row' using errcode = '22023';
  end if;

  if v_rows <> v_distinct then
    raise exception 'Duplicate activity result in one write' using errcode = '22023';
  end if;

  -- Erasure fence. An account is gone once its Auth user is deleted
  -- (public.users outlives it). Each named account's Auth row is locked FOR
  -- KEY SHARE, in id order and before any meeting or attempt lock, so a
  -- concurrent Auth deletion waits for this write to commit and its erasure
  -- trigger then removes what the write stored. Rows of a gone participant
  -- are skipped and a gone grader is not recorded, so a delayed write never
  -- brings erased results back.
  for v_account in
    select distinct ids.id
    from jsonb_to_recordset(p_rows) as x("accountId" uuid, "gradedBy" uuid),
      lateral (values (x."accountId"), (x."gradedBy")) as ids(id)
    where ids.id is not null
    order by ids.id
  loop
    perform 1 from auth.users u where u.id = v_account for key share;
    if not found then
      v_gone := v_gone || v_account;
    end if;
  end loop;

  select m.ws_id into v_ws_id
  from public.workspace_meetings m
  where m.id = p_meeting_id
  for share;

  if v_ws_id is null then
    raise exception 'Meeting not found' using errcode = 'P0002';
  end if;

  -- One writer per meeting keeps the attempt and row caps exact.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('meet_activity_results:' || p_meeting_id::text, 0)
  );

  select * into v_attempt
  from private.meet_activity_attempts a
  where a.meeting_id = p_meeting_id and a.attempt_id = p_attempt_id
  for update;

  if v_attempt.id is not null and v_attempt.finalized_at is not null then
    return jsonb_build_object('applied', 0, 'finalized', true);
  end if;

  if v_attempt.id is not null and v_attempt.activity_kind <> p_activity_kind then
    raise exception 'Activity attempt kind mismatch' using errcode = '22023';
  end if;

  if v_attempt.id is null then
    if (
      select count(*) from private.meet_activity_attempts a
      where a.meeting_id = p_meeting_id
    ) >= 200 then
      raise exception 'Activity attempt limit reached for this meeting' using errcode = '54000';
    end if;

    insert into private.meet_activity_attempts (
      ws_id, meeting_id, activity_instance_id, activity_kind, attempt_id, title, item_count
    ) values (
      v_ws_id, p_meeting_id, p_activity_instance_id, p_activity_kind, p_attempt_id, v_title,
      p_item_count
    )
    returning * into v_attempt;
  else
    update private.meet_activity_attempts a
    set title = v_title,
      item_count = p_item_count,
      activity_instance_id = coalesce(p_activity_instance_id, a.activity_instance_id)
    where a.id = v_attempt.id
    returning * into v_attempt;
  end if;

  select count(*)::integer into v_new
  from jsonb_to_recordset(p_rows) as x("itemId" uuid, "participantId" uuid, "accountId" uuid)
  where (x."accountId" is null or x."accountId" <> all (v_gone))
    and not exists (
      select 1 from private.meet_activity_results r
      where r.attempt_ref = v_attempt.id
        and r.item_id = x."itemId"
        and r.participant_alias = x."participantId"
    );

  select count(*)::integer into v_total
  from private.meet_activity_results r
  where r.meeting_id = p_meeting_id;

  if v_total + v_new > 10000 then
    raise exception 'Activity result limit reached for this meeting' using errcode = '54000';
  end if;

  with input as (
    select *
    from jsonb_to_recordset(p_rows) as x(
      "itemId" uuid,
      "position" integer,
      "itemKind" text,
      "prompt" text,
      "participantId" uuid,
      "accountId" uuid,
      "name" text,
      "answer" text,
      "choice" integer,
      "correct" boolean,
      "revision" integer,
      "score" numeric,
      "feedback" text,
      "gradedBy" uuid,
      "gradedAt" timestamptz,
      "seq" bigint
    )
  ),
  upserted as (
    insert into private.meet_activity_results as r (
      attempt_ref, item_id, item_position, item_kind, item_prompt, participant_alias,
      account_id, participant_name, answer, choice, correct, revision, score, feedback,
      graded_by, graded_at, released_at, source_seq
    )
    select
      v_attempt.id,
      i."itemId",
      i."position",
      i."itemKind",
      btrim(i."prompt"),
      i."participantId",
      (select u.id from public.users u where u.id = i."accountId"),
      nullif(btrim(i."name"), ''),
      i."answer",
      i."choice",
      i."correct",
      coalesce(i."revision", 0),
      i."score",
      case when i."score" is not null then nullif(btrim(i."feedback"), '') end,
      case when i."score" is not null then
        (select u.id from public.users u
        where u.id = i."gradedBy" and u.id <> all (v_gone))
      end,
      case when i."score" is not null then coalesce(i."gradedAt", pg_catalog.now()) end,
      v_attempt.released_at,
      i."seq"
    from input i
    where i."accountId" is null or i."accountId" <> all (v_gone)
    on conflict (attempt_ref, item_id, participant_alias) do update
    set item_position = excluded.item_position,
      item_kind = excluded.item_kind,
      item_prompt = excluded.item_prompt,
      account_id = excluded.account_id,
      participant_name = excluded.participant_name,
      answer = excluded.answer,
      choice = excluded.choice,
      correct = excluded.correct,
      revision = excluded.revision,
      score = excluded.score,
      feedback = excluded.feedback,
      graded_by = excluded.graded_by,
      graded_at = excluded.graded_at,
      source_seq = excluded.source_seq
    where excluded.source_seq > r.source_seq
    returning 1
  )
  select count(*)::integer into v_applied from upserted;

  update private.meet_activity_attempts a
  set released_at = case when p_released then coalesce(a.released_at, pg_catalog.now()) end,
    released_by = case when p_released then a.released_by end,
    finalized_at = case when p_final then pg_catalog.now() end
  where a.id = v_attempt.id
  returning * into v_attempt;

  update private.meet_activity_results r
  set released_at = v_attempt.released_at
  where r.attempt_ref = v_attempt.id
    and r.released_at is distinct from v_attempt.released_at;

  return jsonb_build_object('applied', v_applied, 'finalized', p_final);
end;
$$;

-- Managers read the whole meeting; anyone else reads only their own
-- released rows. A missing meeting reads like one with nothing released, so
-- the call does not reveal which meetings exist.
create function private.list_meet_activity_results(
  p_actor_id uuid,
  p_meeting_id uuid
) returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_actor_id is null or p_meeting_id is null then
    raise exception 'Invalid activity results query' using errcode = '22023';
  end if;

  if private.meet_activity_can_manage(p_actor_id, p_meeting_id) then
    return jsonb_build_object(
      'role', 'manager',
      'attempts', coalesce((
        select jsonb_agg(to_jsonb(a) order by a.created_at, a.id)
        from private.meet_activity_attempts a
        where a.meeting_id = p_meeting_id
      ), '[]'::jsonb),
      'results', coalesce((
        select jsonb_agg(
          to_jsonb(r) || jsonb_build_object(
            'ai_feedback', f.feedback,
            'ai_feedback_revision', f.result_revision,
            'ai_feedback_generated_at', f.generated_at
          )
          order by r.attempt_ref, r.item_position, r.participant_name, r.id
        )
        from private.meet_activity_results r
        left join private.meet_activity_result_ai_feedback f on f.result_id = r.id
        where r.meeting_id = p_meeting_id
      ), '[]'::jsonb)
    );
  end if;

  return jsonb_build_object(
    'role', 'participant',
    'attempts', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', a.id,
          'activity_kind', a.activity_kind,
          'title', a.title,
          'item_count', a.item_count,
          'released_at', a.released_at,
          'created_at', a.created_at
        )
        order by a.created_at, a.id
      )
      from private.meet_activity_attempts a
      where a.meeting_id = p_meeting_id
        and a.released_at is not null
        and exists (
          select 1 from private.meet_activity_results r
          where r.attempt_ref = a.id
            and r.account_id = p_actor_id
            and r.released_at is not null
        )
    ), '[]'::jsonb),
    'results', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', r.id,
          'attempt_ref', r.attempt_ref,
          'item_id', r.item_id,
          'item_position', r.item_position,
          'item_kind', r.item_kind,
          'item_prompt', r.item_prompt,
          'answer', r.answer,
          'choice', r.choice,
          'correct', r.correct,
          'score', r.score,
          'feedback', r.feedback,
          'graded_at', r.graded_at,
          'released_at', r.released_at
        )
        order by r.attempt_ref, r.item_position, r.id
      )
      from private.meet_activity_results r
      where r.meeting_id = p_meeting_id
        and r.account_id = p_actor_id
        and r.released_at is not null
    ), '[]'::jsonb)
  );
end;
$$;

-- Releases or withdraws a sealed attempt's results for its learners.
create function private.release_meet_activity_attempt(
  p_actor_id uuid,
  p_meeting_id uuid,
  p_attempt_ref uuid,
  p_released boolean
) returns private.meet_activity_attempts
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_attempt private.meet_activity_attempts;
begin
  if p_actor_id is null or p_meeting_id is null or p_attempt_ref is null or p_released is null then
    raise exception 'Invalid activity release' using errcode = '22023';
  end if;

  -- The actor's Auth row first (see the lock order in 20261203011500): an
  -- account deletion waits for this write, so its erasure sees the actor id.
  perform 1 from auth.users u where u.id = p_actor_id for key share;
  if not found then
    raise exception 'The acting account no longer exists' using errcode = '42501';
  end if;

  if private.meet_activity_can_manage(p_actor_id, p_meeting_id) is distinct from true then
    raise exception 'Only the meeting host or a workspace admin can release results'
      using errcode = '42501';
  end if;

  -- Same lock order as the worker write: meeting, then attempt.
  perform 1 from public.workspace_meetings m where m.id = p_meeting_id for share;

  select * into v_attempt
  from private.meet_activity_attempts a
  where a.id = p_attempt_ref and a.meeting_id = p_meeting_id
  for update;

  if v_attempt.id is null then
    raise exception 'Activity attempt missing' using errcode = 'P0002';
  end if;

  if v_attempt.finalized_at is null then
    raise exception 'Release a live activity from the room' using errcode = '55000';
  end if;

  update private.meet_activity_attempts a
  set released_at = case when p_released then coalesce(a.released_at, pg_catalog.now()) end,
    released_by = case when p_released then p_actor_id end
  where a.id = v_attempt.id
  returning * into v_attempt;

  update private.meet_activity_results r
  set released_at = v_attempt.released_at
  where r.attempt_ref = v_attempt.id
    and r.released_at is distinct from v_attempt.released_at;

  return v_attempt;
end;
$$;

-- Marks one answer of a sealed attempt. A null score clears the mark.
create function private.grade_meet_activity_result(
  p_actor_id uuid,
  p_result_id uuid,
  p_revision integer,
  p_score numeric,
  p_feedback text default null
) returns private.meet_activity_results
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_row private.meet_activity_results;
  v_feedback text := nullif(btrim(coalesce(p_feedback, '')), '');
begin
  if p_actor_id is null
    or p_result_id is null
    or p_revision is null
    or (p_score is not null and p_score not between 0 and 100)
    or (p_score is null and v_feedback is not null)
    or char_length(coalesce(v_feedback, '')) > 400
  then
    raise exception 'Invalid activity grade' using errcode = '22023';
  end if;

  -- The actor's Auth row first (see the lock order in 20261203011500): an
  -- account deletion waits for this write, so its erasure sees the actor id.
  perform 1 from auth.users u where u.id = p_actor_id for key share;
  if not found then
    raise exception 'The acting account no longer exists' using errcode = '42501';
  end if;

  select r.* into v_row
  from private.meet_activity_results r
  where r.id = p_result_id
  for update;

  if v_row.id is null
    or private.meet_activity_can_manage(p_actor_id, v_row.meeting_id) is distinct from true
  then
    raise exception 'Only the meeting host or a workspace admin can mark results'
      using errcode = '42501';
  end if;

  if not exists (
    select 1 from private.meet_activity_attempts a
    where a.id = v_row.attempt_ref and a.finalized_at is not null
  ) then
    raise exception 'Mark a live activity from the room' using errcode = '55000';
  end if;

  if v_row.revision <> p_revision then
    raise exception 'The answer changed since it was read' using errcode = '40001';
  end if;

  update private.meet_activity_results r
  set score = p_score,
    feedback = v_feedback,
    graded_by = case when p_score is not null then p_actor_id end,
    graded_at = case when p_score is not null then pg_catalog.now() end
  where r.id = v_row.id
  returning * into v_row;

  return v_row;
end;
$$;

-- Stores a draft AI feedback for one answer; only managers can read it.
create function private.save_meet_activity_result_ai_feedback(
  p_actor_id uuid,
  p_result_id uuid,
  p_revision integer,
  p_feedback text
) returns private.meet_activity_result_ai_feedback
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_result private.meet_activity_results;
  v_feedback text := btrim(coalesce(p_feedback, ''));
  v_row private.meet_activity_result_ai_feedback;
begin
  if p_actor_id is null
    or p_result_id is null
    or p_revision is null
    or char_length(v_feedback) not between 1 and 1000
  then
    raise exception 'Invalid AI feedback' using errcode = '22023';
  end if;

  -- The actor's Auth row first (see the lock order in 20261203011500): an
  -- account deletion waits for this write, so its erasure sees the actor id.
  perform 1 from auth.users u where u.id = p_actor_id for key share;
  if not found then
    raise exception 'The acting account no longer exists' using errcode = '42501';
  end if;

  select r.* into v_result
  from private.meet_activity_results r
  where r.id = p_result_id
  for share;

  if v_result.id is null
    or private.meet_activity_can_manage(p_actor_id, v_result.meeting_id) is distinct from true
  then
    raise exception 'Only the meeting host or a workspace admin can save AI feedback'
      using errcode = '42501';
  end if;

  if not exists (
    select 1 from private.meet_activity_attempts a
    where a.id = v_result.attempt_ref and a.finalized_at is not null
  ) then
    raise exception 'AI feedback waits until the activity ends' using errcode = '55000';
  end if;

  if v_result.revision <> p_revision then
    raise exception 'The answer changed since it was read' using errcode = '40001';
  end if;

  insert into private.meet_activity_result_ai_feedback as f (
    result_id, feedback, result_revision, generated_by
  ) values (
    v_result.id, v_feedback, p_revision, p_actor_id
  )
  on conflict (result_id) do update
  set feedback = excluded.feedback,
    result_revision = excluded.result_revision,
    generated_by = excluded.generated_by,
    generated_at = pg_catalog.now()
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function private.record_meet_activity_results(uuid, text, uuid, uuid, text, integer, boolean, boolean, jsonb)
  from public, anon, authenticated;
grant execute on function private.record_meet_activity_results(uuid, text, uuid, uuid, text, integer, boolean, boolean, jsonb)
  to service_role;

revoke all on function private.list_meet_activity_results(uuid, uuid)
  from public, anon, authenticated;
grant execute on function private.list_meet_activity_results(uuid, uuid)
  to service_role;

revoke all on function private.release_meet_activity_attempt(uuid, uuid, uuid, boolean)
  from public, anon, authenticated;
grant execute on function private.release_meet_activity_attempt(uuid, uuid, uuid, boolean)
  to service_role;

revoke all on function private.grade_meet_activity_result(uuid, uuid, integer, numeric, text)
  from public, anon, authenticated;
grant execute on function private.grade_meet_activity_result(uuid, uuid, integer, numeric, text)
  to service_role;

revoke all on function private.save_meet_activity_result_ai_feedback(uuid, uuid, integer, text)
  from public, anon, authenticated;
grant execute on function private.save_meet_activity_result_ai_feedback(uuid, uuid, integer, text)
  to service_role;

commit;
