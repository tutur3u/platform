-- Teachers write feedback beside each gradebook mark, and can take back the
-- removal of a gradebook column for 30 days.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '15s';

-- Keep the existing learner and teacher mark policies intact. Feedback
-- follows the composite key through merges and is never a public column.
create table private.teach_mark_feedback (
  user_id uuid not null,
  indicator_id uuid not null,
  feedback text not null check (btrim(feedback) <> '' and char_length(feedback) <= 2000),
  primary key (user_id, indicator_id),
  foreign key (user_id, indicator_id) references public.user_indicators(user_id, indicator_id)
    on update cascade on delete cascade
);
create index teach_mark_feedback_indicator_idx on private.teach_mark_feedback(indicator_id);
alter table private.teach_mark_feedback enable row level security;
revoke all on private.teach_mark_feedback from public, anon, authenticated, service_role;

create function private.read_teach_marks(p_group_id uuid)
returns table(user_id uuid, indicator_id uuid, value numeric, feedback text)
language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select m.user_id, m.indicator_id, m.value, f.feedback
  from public.user_indicators m
  join public.user_group_metrics g on g.id=m.indicator_id
  left join private.teach_mark_feedback f using (user_id,indicator_id)
  where g.group_id=p_group_id
$$;
revoke all on function private.read_teach_marks(uuid) from public,anon,authenticated,service_role;
-- tuturuuu: reviewed(function-grant): private.read_teach_marks(uuid) review=service-role-teach-gradebook-read
grant execute on function private.read_teach_marks(uuid) to service_role;

-- Only batches containing feedback need the new interface. Missing fields
-- preserve existing values, while an explicit null clears the field.
create function private.save_teach_marks(p_ws_id uuid,p_group_id uuid,p_actor uuid,p_changes jsonb)
returns void language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  item jsonb;
  student uuid;
  metric uuid;
  note text;
begin
  for item in select e from jsonb_array_elements(p_changes) e order by e->>'indicator_id',e->>'user_id' loop
    student := (item->>'user_id')::uuid;
    metric := (item->>'indicator_id')::uuid;
    perform 1 from public.user_group_metrics g
      join public.workspace_user_groups_users m on m.group_id=g.group_id
      join public.workspace_users u on u.id=m.user_id and u.ws_id=g.ws_id
      where g.id=metric and g.group_id=p_group_id and g.ws_id=p_ws_id
        and m.user_id=student and u.archived is false for share of g,m,u;
    if not found then raise exception 'invalid mark target' using errcode='22023'; end if;
    insert into public.user_indicators as old (user_id,indicator_id,value,creator_id)
      values(student,metric,(item->>'value')::numeric,p_actor)
      on conflict(user_id,indicator_id) do update set
        value=case when item ? 'value' then excluded.value else old.value end,
        creator_id=excluded.creator_id;
    if item ? 'feedback' then
      note := nullif(btrim(item->>'feedback'),'');
      if note is null then
        delete from private.teach_mark_feedback where user_id=student and indicator_id=metric;
      else
        insert into private.teach_mark_feedback values(student,metric,note)
          on conflict(user_id,indicator_id) do update set feedback=excluded.feedback;
      end if;
    end if;
  end loop;
end;
$$;
revoke all on function private.save_teach_marks(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
-- tuturuuu: reviewed(function-grant): private.save_teach_marks(uuid,uuid,uuid,jsonb) review=service-role-teach-gradebook-write
grant execute on function private.save_teach_marks(uuid,uuid,uuid,jsonb) to service_role;

-- Move only one-to-one bindings. Keep unresolved rows with their original
-- identity and audit fields until staff reconcile them.
lock table private.parent_portal_exam_comments in access exclusive mode;
lock table public.workspace_user_linked_users in share mode;
create view private.parent_portal_metric_bindings with (security_invoker = true) as
  select ws_id, platform_user_id, virtual_user_id, created_at
  from (
    select l.*,
      count(*) over (partition by ws_id, platform_user_id) as contacts,
      count(*) over (partition by ws_id, virtual_user_id) as accounts
    from public.workspace_user_linked_users l
  ) links where contacts = 1 and accounts = 1;
revoke all on private.parent_portal_metric_bindings from public, anon, authenticated, service_role;

alter table private.parent_portal_exam_comments
  rename to parent_portal_attempt_comments;

-- tuturuuu: no-grant (internal)
create function private.move_unambiguous_mark_feedback() returns void
language sql set search_path = pg_catalog, pg_temp as $$
with moved as (
  insert into private.teach_mark_feedback(user_id,indicator_id,feedback)
  select link.virtual_user_id,note.metric_id,note.comment
  from private.parent_portal_attempt_comments note
  join private.parent_portal_metric_bindings link
    on link.platform_user_id = note.student_id and link.ws_id = note.ws_id
  join public.user_group_metrics metric on metric.id = note.metric_id and metric.ws_id = note.ws_id
  join public.workspace_users contact on contact.id = link.virtual_user_id and contact.ws_id = note.ws_id
  join public.user_indicators mark on mark.indicator_id=note.metric_id and mark.user_id=link.virtual_user_id
  where contact.archived is false and link.created_at <= note.updated_at
  on conflict do nothing returning user_id,indicator_id
)
delete from private.parent_portal_attempt_comments note using moved, private.parent_portal_metric_bindings link
where note.metric_id=moved.indicator_id and link.virtual_user_id=moved.user_id
  and note.student_id=link.platform_user_id and note.ws_id=link.ws_id;

$$;
revoke all on function private.move_unambiguous_mark_feedback() from public,anon,authenticated,service_role;
select private.move_unambiguous_mark_feedback();

create view private.parent_portal_unresolved_feedback with (security_invoker = true) as
  select id, ws_id, student_id, metric_id, updated_at
  from private.parent_portal_attempt_comments where metric_id is not null;
revoke all on private.parent_portal_unresolved_feedback from public, anon, authenticated, service_role;

-- Every draft comment on a test or mark, by the account of the student.
create view private.parent_portal_exam_comments
with (security_invoker = true) as
  select note.ws_id, note.student_id, note.attempt_id, null::uuid as metric_id, note.comment
  from private.parent_portal_attempt_comments note
  where note.attempt_id is not null
  union all
  select metric.ws_id, link.platform_user_id, null::uuid, metric.id, mark.feedback
  from private.teach_mark_feedback mark
  join public.user_group_metrics metric on metric.id = mark.indicator_id
  join private.parent_portal_metric_bindings link
    on link.virtual_user_id = mark.user_id and link.ws_id = metric.ws_id
  where mark.feedback is not null;
revoke all on table private.parent_portal_exam_comments
  from public, anon, authenticated, service_role;

-- Save or clear the draft comment on one test or mark of one verified family.
-- A blank comment clears it. No guardian reads the draft.
create or replace function private.staff_parent_portal_comment(
  p_partner text, p_ws_id uuid, p_verification_id uuid, p_actor uuid,
  p_kind text, p_source_id uuid, p_comment text
) returns text
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  family private.parent_portal_verifications%rowtype;
  cleaned text := nullif(btrim(p_comment), '');
begin
  if p_kind is null or p_kind not in ('attempt', 'metric') or p_source_id is null
     or char_length(cleaned) > 2000 then
    raise exception 'parent_portal_items_invalid' using errcode = '22023';
  end if;
  if private.parent_portal_partner_state(p_partner, p_ws_id) = 'disabled' then
    raise exception 'parent_portal_partner_disabled' using errcode = '0A000';
  end if;
  select * into family from private.parent_portal_verifications
  where id = p_verification_id and partner = p_partner and ws_id = p_ws_id
    and revoked_at is null
  for update;
  if not found then
    raise exception 'parent_portal_family_unavailable' using errcode = 'P0002';
  end if;
  if p_actor is null or p_actor in (family.parent_id, family.student_id) then
    raise exception 'parent_portal_self_publication' using errcode = '42501';
  end if;
  if not private.parent_portal_family_ready(family.id) then
    raise exception 'parent_portal_family_unavailable' using errcode = '55000';
  end if;
  if not exists (
    select 1 from private.staff_parent_portal_preview(p_partner, p_ws_id, p_verification_id) p
    where p.kind = p_kind and p.source_id = p_source_id and p.release_state <> 'unavailable'
  ) then
    raise exception 'parent_portal_source_unavailable' using errcode = 'P0002';
  end if;

  if p_kind = 'metric' then
    if exists (select from private.parent_portal_unresolved_feedback where metric_id = p_source_id
      and student_id = family.student_id and ws_id = p_ws_id) then
      raise exception 'metric_feedback_pending' using errcode = 'PT409';
    end if;
    perform 1 from public.user_indicators where indicator_id=p_source_id and user_id=family.contact_id for update;
    if not found then raise exception 'parent_portal_source_unavailable' using errcode='P0002'; end if;
    if cleaned is null then
      delete from private.teach_mark_feedback where indicator_id=p_source_id and user_id=family.contact_id;
    else
      insert into private.teach_mark_feedback values(family.contact_id,p_source_id,cleaned)
        on conflict(user_id,indicator_id) do update set feedback=excluded.feedback;
    end if;
  elsif cleaned is null then
    delete from private.parent_portal_attempt_comments c
    where c.student_id = family.student_id and c.attempt_id = p_source_id;
  else
    insert into private.parent_portal_attempt_comments
      (ws_id, student_id, attempt_id, comment, updated_by)
    values (p_ws_id, family.student_id, p_source_id, cleaned, p_actor)
    on conflict (attempt_id, student_id) do update
      set comment = excluded.comment, updated_by = excluded.updated_by,
        updated_at = statement_timestamp();
  end if;
  return cleaned;
end;
$$;

-- A removed gradebook column with its marks, feedback and categories. The
-- column itself is gone from the gradebook, so no reader can still show it.
create table private.removed_user_group_metrics (
  id uuid primary key,
  ws_id uuid not null references public.workspaces(id) on delete cascade,
  group_id uuid not null references public.workspace_user_groups(id) on delete cascade,
  name text not null,
  removed_by uuid references public.users(id) on delete set null,
  removed_at timestamptz not null default statement_timestamp(),
  content jsonb not null
);
create index removed_user_group_metrics_group_idx
  on private.removed_user_group_metrics (group_id, removed_at desc);
create index removed_user_group_metrics_ws_idx on private.removed_user_group_metrics (ws_id);
create index removed_user_group_metrics_removed_by_idx on private.removed_user_group_metrics (removed_by);
create index removed_user_group_metrics_removed_at_idx on private.removed_user_group_metrics (removed_at);
alter table private.removed_user_group_metrics enable row level security;
revoke all on table private.removed_user_group_metrics
  from public, anon, authenticated, service_role;
grant select on table private.removed_user_group_metrics to service_role;

-- Remove one column of one class and keep it for 30 days. What was shared with
-- guardians ends with it. False when the class has no such column.
create function private.remove_user_group_metric(
  p_ws_id uuid, p_group_id uuid, p_metric_id uuid, p_actor uuid
) returns boolean
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  metric public.user_group_metrics%rowtype;
begin
  delete from private.removed_user_group_metrics r
  where r.removed_at < statement_timestamp() - interval '30 days';

  -- The lock waits for marks being saved now, so none is lost.
  select * into metric from public.user_group_metrics m
  where m.id = p_metric_id and m.ws_id = p_ws_id and m.group_id = p_group_id
  for update;
  if not found then
    return false;
  end if;

  -- An edit to an existing mark need not take a lock on the column.
  perform 1 from public.user_indicators mark
  where mark.indicator_id = metric.id order by mark.user_id for update;

  if exists (select from private.parent_portal_unresolved_feedback where metric_id = metric.id) then
    raise exception 'metric_feedback_pending' using errcode = 'PT409';
  end if;
  insert into private.removed_user_group_metrics (id, ws_id, group_id, name, removed_by, content)
  values (metric.id, metric.ws_id, metric.group_id, metric.name, p_actor, jsonb_build_object(
    'metric', to_jsonb(metric),
    'marks', coalesce((select jsonb_agg(to_jsonb(mark) || jsonb_build_object('feedback',f.feedback))
      from public.user_indicators mark left join private.teach_mark_feedback f using(user_id,indicator_id)
      where mark.indicator_id = metric.id), '[]'::jsonb),
    'categories', coalesce((select jsonb_agg(link.category_id)
      from private.user_group_metric_category_links link
      where link.metric_id = metric.id), '[]'::jsonb)));
  delete from public.user_group_metrics m where m.id = metric.id;
  return true;
end;
$$;

-- Put a removed column back with the marks of the students who still exist. It
-- is not shared with guardians again. False when there is nothing to restore.
create function private.restore_user_group_metric(
  p_ws_id uuid, p_group_id uuid, p_metric_id uuid
) returns boolean
language plpgsql volatile security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  saved jsonb;
  restored_id uuid := gen_random_uuid();
begin
  delete from private.removed_user_group_metrics r
  where r.id = p_metric_id and r.ws_id = p_ws_id and r.group_id = p_group_id
    and r.removed_at >= statement_timestamp() - interval '30 days'
  returning r.content into saved;
  if saved is null then
    return false;
  end if;

  insert into public.user_group_metrics
    (id, name, unit, ws_id, created_at, factor, group_id, is_weighted)
  select restored_id, m.name, m.unit, p_ws_id, m.created_at, m.factor, p_group_id, m.is_weighted
  from jsonb_populate_record(null::public.user_group_metrics, saved -> 'metric') m;
  insert into public.user_indicators
    (user_id, indicator_id, value, creator_id, created_at)
  select mark.user_id, restored_id, mark.value,
    (select c.id from public.workspace_users c where c.id = mark.creator_id and c.ws_id = p_ws_id),
    mark.created_at
  from jsonb_populate_recordset(null::public.user_indicators, saved -> 'marks') mark
  join public.workspace_users student on student.id = mark.user_id and student.ws_id = p_ws_id;
  insert into private.teach_mark_feedback(user_id,indicator_id,feedback)
  select m.user_id,restored_id,m.feedback
  from jsonb_to_recordset(saved -> 'marks') m(user_id uuid, feedback text)
  join public.user_indicators i on i.user_id=m.user_id and i.indicator_id=restored_id
  where m.feedback is not null;
  insert into private.user_group_metric_category_links (category_id, metric_id)
  select category.id, restored_id
  from jsonb_array_elements_text(saved -> 'categories') kept(id)
  join private.user_group_metric_categories category on category.id = kept.id::uuid and category.ws_id = p_ws_id;
  return true;
end;
$$;

-- How many current students of a class have a result for each of its posts. A
-- post with marks counts a student once every marked item has a score.
create function private.user_group_post_marking_progress(p_group_id uuid)
returns table (post_id uuid, marked bigint)
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $$
  select post.id, count(result.user_id)
  from private.user_group_posts post
  cross join lateral (
    select array_agg(item ->> 'id') as ids
    from jsonb_array_elements(post.homework_content) item
    where jsonb_typeof(item -> 'max_score') = 'number'
  ) scored
  left join lateral (
    select done.user_id
    from private.user_group_post_checks done
    join public.workspace_user_groups_users member
      on member.group_id = post.group_id and member.user_id = done.user_id
      and member.role = 'STUDENT'
    join public.workspace_users student on student.id = member.user_id and not student.archived
    where done.post_id = post.id
      and case when scored.ids is null
        then done.is_completed or nullif(btrim(done.notes), '') is not null
        else not exists (
          select 1 from unnest(scored.ids) item(id)
          where jsonb_typeof(done.homework_results -> item.id -> 'score') is distinct from 'number')
        end
  ) result on true
  where post.group_id = p_group_id
  group by post.id
$$;

revoke all on function
  private.staff_parent_portal_comment(text, uuid, uuid, uuid, text, uuid, text),
  private.remove_user_group_metric(uuid, uuid, uuid, uuid),
  private.restore_user_group_metric(uuid, uuid, uuid),
  private.user_group_post_marking_progress(uuid)
  from public, anon, authenticated, service_role;
-- tuturuuu: reviewed(function-grant): private.staff_parent_portal_comment(text,uuid,uuid,uuid,text,uuid,text) review=service-role-parent-portal-staff-write
grant execute on function
  private.staff_parent_portal_comment(text, uuid, uuid, uuid, text, uuid, text)
  to service_role;
-- tuturuuu: reviewed(function-grant): private.remove_user_group_metric(uuid,uuid,uuid,uuid) review=service-role-teach-gradebook-write
grant execute on function private.remove_user_group_metric(uuid, uuid, uuid, uuid) to service_role;
-- tuturuuu: reviewed(function-grant): private.restore_user_group_metric(uuid,uuid,uuid) review=service-role-teach-gradebook-write
grant execute on function private.restore_user_group_metric(uuid, uuid, uuid) to service_role;
-- tuturuuu: reviewed(function-grant): private.user_group_post_marking_progress(uuid) review=service-role-teach-gradebook-read
grant execute on function private.user_group_post_marking_progress(uuid) to service_role;

-- Existing rows share a sentinel only until their first write. Every subsequent
-- edit, including a delete followed by an insert, has a distinct version.
alter table private.user_group_post_checks add column mark_version uuid not null
  default '00000000-0000-0000-0000-000000000000';
-- tuturuuu: no-grant (internal)
create function private.stamp_teach_result() returns trigger
language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  new.mark_version := gen_random_uuid();
  return new;
end;
$$;
revoke all on function private.stamp_teach_result() from public,anon,authenticated,service_role;
create trigger stamp_teach_result before insert or update on private.user_group_post_checks
  for each row execute function private.stamp_teach_result();

-- The review revision does not track maximum changes. Give edits their own
-- revision and rotate it on every write, including edits outside Teach.
alter table private.user_group_posts add column mark_version uuid not null
  default '00000000-0000-0000-0000-000000000000';
create trigger stamp_teach_post before insert or update on private.user_group_posts
  for each row execute function private.stamp_teach_result();

-- The service validates marks and merges omitted homework fields against the
-- snapshot supplied below. Any intervening edit invalidates the entire batch.
create function private.save_teach_results(
  p_ws_id uuid, p_group_id uuid, p_post_id uuid, p_actor uuid,
  p_can_approve boolean, p_homework jsonb, p_changes jsonb
) returns jsonb language plpgsql security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC' as $$
declare
  change jsonb;
  versions jsonb := '{}';
  pupil uuid;
  saved private.user_group_post_checks%rowtype;
  proposed private.user_group_post_checks%rowtype;
  present boolean;
  clear boolean;
  reset_needed boolean;
  needs_approval boolean;
begin
  perform 1 from private.user_group_posts p join public.workspace_user_groups g on g.id = p.group_id
    where p.id = p_post_id and p.group_id = p_group_id and g.ws_id = p_ws_id
      and to_jsonb(p.homework_content) is not distinct from p_homework for update of p;
  if not found or p_actor is null or jsonb_array_length(p_changes) not between 1 and 200 then
    raise exception 'post_changed' using errcode = 'PT409';
  end if;
  needs_approval := p_can_approve is not true and coalesce((select value from public.workspace_configs
    where ws_id = p_ws_id and id = 'ENABLE_POST_APPROVAL'), 'true') = 'true';
  for change in select value from jsonb_array_elements(p_changes) order by value->>'user_id' loop
    pupil := (change->>'user_id')::uuid;
    select * into saved from private.user_group_post_checks c
      where c.post_id = p_post_id and c.user_id = pupil for update;
    present := found;
    if not (change ? 'version') or (change->>'version')::uuid is distinct from saved.mark_version then
      raise exception 'result_changed' using errcode = 'PT409';
    end if;
    if (case when present then jsonb_build_object('user_id',pupil,'notes',saved.notes,
        'homework_results',saved.homework_results,'is_completed',saved.is_completed,
        'approval_status',saved.approval_status,'email_id',saved.email_id,
        'review_revision',saved.review_revision,'created_at',saved.created_at) else 'null'::jsonb end)
        is distinct from change->'expected' then
      raise exception 'result_changed' using errcode = 'PT409';
    end if;
    perform 1 from public.workspace_users where id = pupil and ws_id = p_ws_id for share;
    if not found then raise exception 'invalid_participant' using errcode = 'PT409'; end if;
    if not present then
      perform 1 from public.workspace_user_groups_users where group_id = p_group_id and user_id = pupil for share;
      if not found then raise exception 'invalid_participant' using errcode = 'PT409'; end if;
    end if;
    clear := (change->>'blank')::boolean and saved.email_id is null;
    proposed := jsonb_populate_record(saved,change->'patch');
    reset_needed := needs_approval and present and saved.approval_status is distinct from 'SKIPPED'
      and (saved.notes,saved.is_completed,saved.homework_results) is distinct from
          (proposed.notes,proposed.is_completed,proposed.homework_results);
    if clear or reset_needed then
      update public.post_email_queue set batch_id=null, cancelled_at=statement_timestamp(),
        claimed_at=null, status='cancelled'
        where post_id=p_post_id and user_id=pupil and status in ('queued','failed','blocked');
    end if;
    if clear then
      if not present then continue; end if;
      delete from private.user_group_post_checks where post_id=p_post_id and user_id=pupil;
      proposed.is_completed := null;
    elsif present then
      if reset_needed then
        proposed.approval_status := 'PENDING';
        proposed.approved_at := null;
        proposed.approved_by := null;
        proposed.rejected_at := null;
        proposed.rejected_by := null;
        proposed.rejection_reason := null;
      end if;
      update private.user_group_post_checks set notes=proposed.notes, is_completed=proposed.is_completed,
        homework_results=proposed.homework_results, approval_status=proposed.approval_status,
        approved_at=proposed.approved_at, approved_by=proposed.approved_by,
        rejected_at=proposed.rejected_at, rejected_by=proposed.rejected_by, rejection_reason=proposed.rejection_reason
      where post_id=p_post_id and user_id=pupil;
    else
      insert into private.user_group_post_checks(post_id,user_id,is_completed,notes,homework_results)
        values (p_post_id,pupil,proposed.is_completed,proposed.notes,coalesce(proposed.homework_results,'{}'::jsonb))
        on conflict (post_id,user_id) do nothing;
      if not found then raise exception 'result_changed' using errcode = 'PT409'; end if;
    end if;
    versions := versions || jsonb_build_object(pupil, (select mark_version
      from private.user_group_post_checks where post_id=p_post_id and user_id=pupil));
    if saved.is_completed is distinct from proposed.is_completed then
      insert into private.user_group_post_check_logs(post_id,user_id,changed_by,previous_is_completed,new_is_completed)
        values (p_post_id,pupil,p_actor,saved.is_completed,proposed.is_completed);
    end if;
  end loop;
  return versions;
end;
$$;
revoke all on function private.save_teach_results(uuid,uuid,uuid,uuid,boolean,jsonb,jsonb)
  from public,anon,authenticated,service_role;
-- tuturuuu: reviewed(function-grant): private.save_teach_results(uuid,uuid,uuid,uuid,boolean,jsonb,jsonb) review=service-role-parent-portal-staff-write
grant execute on function private.save_teach_results(uuid,uuid,uuid,uuid,boolean,jsonb,jsonb) to service_role;

-- Serialize maximum changes and result edits on the same post. Approval
-- invalidation happens in this transaction, after validation succeeds.
create function private.edit_teach_post(
  p_ws_id uuid, p_group_id uuid, p_post_id uuid, p_actor uuid,
  p_can_approve boolean, p_expected jsonb, p_patch jsonb
) returns void language plpgsql security definer
set search_path = pg_catalog, pg_temp as $$
declare
  saved private.user_group_posts%rowtype;
  proposed private.user_group_posts%rowtype;
  affected uuid[];
begin
  select p.* into saved from private.user_group_posts p
  join public.workspace_user_groups g on g.id=p.group_id
  where p.id=p_post_id and g.id=p_group_id and g.ws_id=p_ws_id for update of p;
  if not found or to_jsonb(saved.mark_version) is distinct from p_expected then
    raise exception 'post_changed' using errcode='PT409';
  end if;
  proposed := jsonb_populate_record(saved,p_patch);
  if proposed.homework_content is distinct from saved.homework_content and exists (
    select from private.user_group_post_checks c
    cross join lateral jsonb_each(c.homework_results) result
    left join lateral jsonb_array_elements(proposed.homework_content) item on item->>'id'=result.key
    where c.post_id=p_post_id and result.value->>'score' is not null
      and (item->>'max_score' is null or (result.value->>'score')::numeric > (item->>'max_score')::numeric)
  ) then
    raise exception 'mark_above_maximum' using errcode='PT409';
  end if;
  if p_can_approve is not true and coalesce((select value from public.workspace_configs
      where ws_id=p_ws_id and id='ENABLE_POST_APPROVAL'),'true')='true'
      and (saved.title,saved.content,saved.homework_content) is distinct from
          (proposed.title,proposed.content,proposed.homework_content) then
    with reset as (
      update private.user_group_post_checks set approval_status='PENDING',approved_at=null,approved_by=null,
        rejected_at=null,rejected_by=null,rejection_reason=null where post_id=p_post_id
        and approval_status in ('APPROVED','REJECTED') returning user_id
    ) select array_agg(user_id) into affected from reset;
    update public.post_email_queue set batch_id=null,cancelled_at=statement_timestamp(),
      claimed_at=null,status='cancelled' where post_id=p_post_id and user_id=any(affected)
      and status in ('queued','failed','blocked');
    proposed.post_approval_status := 'PENDING';
    proposed.approved_at := null;
    proposed.approved_by := null;
    proposed.rejected_at := null;
    proposed.rejected_by := null;
    proposed.rejection_reason := null;
  end if;
  update private.user_group_posts set title=proposed.title,content=proposed.content,
    homework_content=proposed.homework_content,updated_by=p_actor,post_approval_status=proposed.post_approval_status,
    approved_at=proposed.approved_at,approved_by=proposed.approved_by,rejected_at=proposed.rejected_at,
    rejected_by=proposed.rejected_by,rejection_reason=proposed.rejection_reason where id=p_post_id;
end;
$$;
revoke all on function private.edit_teach_post(uuid,uuid,uuid,uuid,boolean,jsonb,jsonb)
  from public,anon,authenticated,service_role;
-- tuturuuu: reviewed(function-grant): private.edit_teach_post(uuid,uuid,uuid,uuid,boolean,jsonb,jsonb) review=service-role-parent-portal-staff-write
grant execute on function private.edit_teach_post(uuid,uuid,uuid,uuid,boolean,jsonb,jsonb) to service_role;

notify pgrst, 'reload schema';
commit;
