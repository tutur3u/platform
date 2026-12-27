-- Optional, separate from the classroom feedback and tutor_comment.
set local lock_timeout = '5s';
set local statement_timeout = '30s';
alter table private.workspace_tutoring_sessions
  add column tutor_coverage text,
  add column tutor_coverage_changed_at timestamptz,
  add constraint tutoring_coverage_length check (
    tutor_coverage is null or (length(tutor_coverage) <= 2000 and btrim(tutor_coverage) <> '')
  ) not valid;

-- Preserve all existing receipt variants. No expiry or deletion of old receipts.
alter table private.tutoring_notification_receipts
  drop constraint tutoring_notification_receipts_kind_check;
alter table private.tutoring_notification_receipts
  add constraint tutoring_notification_receipts_kind_check check (
    (
      kind = 'weak_content_review_due'
      and group_id is not null
      and student_user_id is not null
      and review_cycle_started_at is not null
      and tutoring_session_id is null
      and absence_followup_id is null
      and report_date is null
    )
    or (
      kind = 'session_completed'
      and tutoring_session_id is not null
      and group_id is null
      and student_user_id is null
      and review_cycle_started_at is null
      and absence_followup_id is null
      and report_date is null
    )
    or (
      kind = 'absence_reminder'
      and ws_id is not null
      and absence_followup_id is not null
      and group_id is null
      and student_user_id is null
      and review_cycle_started_at is null
      and tutoring_session_id is null
      and report_date is null
    )
    or (
      kind = 'lesson_report'
      and ws_id is not null
      and report_date is not null
      and group_id is null
      and student_user_id is null
      and review_cycle_started_at is null
      and tutoring_session_id is null
      and absence_followup_id is null
    )
    or (
      kind = 'manual_content_review'
      and ws_id is not null and group_id is not null
      and student_user_id is not null and review_cycle_started_at is not null
      and tutoring_session_id is null and absence_followup_id is null
      and report_date is null
    )
  ) not valid;

create function private.save_tutoring_coverage(
  p_ws uuid, p_actor uuid, p_session uuid, p_revision timestamptz, p_text text
) returns boolean language plpgsql security invoker
set search_path = pg_catalog, pg_temp as $$
declare
  v_text text := nullif(btrim(p_text), '');
begin
  if not coalesce(public.has_workspace_permission(p_ws,p_actor,'view_user_groups'),false)
     or public.is_org_member(p_actor,p_ws) is not true then return false; end if;
  perform 1 from private.workspace_tutoring_sessions
    where id=p_session and ws_id=p_ws for update;
  if not found or public.is_org_member(p_actor,p_ws) is not true
    or public.has_workspace_permission(p_ws,p_actor,'view_user_groups') is not true
  then return false; end if;
  update private.workspace_tutoring_sessions s
  set tutor_coverage = v_text,
      tutor_coverage_changed_at = case
        when regexp_replace(s.tutor_coverage,'[[:space:]]+',' ','g')
          is distinct from regexp_replace(v_text,'[[:space:]]+',' ','g')
        then statement_timestamp() else s.tutor_coverage_changed_at end
  where s.ws_id = p_ws and s.id = p_session and s.updated_at = p_revision
    and s.attendance_status in ('DONE','PENDING')
    and exists (select 1 from public.workspace_user_groups g
                where g.id = s.group_id and g.ws_id = p_ws)
    and (
      public.has_workspace_permission(p_ws,p_actor,'update_user_groups')
      or (
        public.has_workspace_permission(p_ws,p_actor,'update_user_groups_scores')
        and exists (
          select 1 from public.workspace_user_linked_users l
          join public.workspace_users u on u.id = l.virtual_user_id and u.ws_id = l.ws_id
          where l.ws_id = p_ws and l.platform_user_id = p_actor
          and l.virtual_user_id = s.teacher_user_id and u.archived is not true
          and (u.archived_until is null or u.archived_until <= now())
        )
      )
    );
  return found;
end $$;
revoke all on function private.save_tutoring_coverage(uuid,uuid,uuid,timestamptz,text)
  from public, anon, authenticated;
grant execute on function private.save_tutoring_coverage(uuid,uuid,uuid,timestamptz,text)
  to service_role;

-- A preview never sends. Serialize the check and delivery on the learner's
-- membership so a double click cannot create concurrent inbox entries.
create function private.tutoring_manual_review(
  p_ws uuid, p_actor uuid, p_group uuid, p_student uuid, p_send boolean
) returns jsonb language plpgsql security invoker
set search_path = pg_catalog, pg_temp as $$
declare
  teacher record;
  sent_at timestamptz;
  notification uuid;
  outcome text;
  context_name text;
  recipients jsonb := '[]'::jsonb;
begin
  if public.is_org_member(p_actor,p_ws) is not true
    or public.has_workspace_permission(p_ws,p_actor,'view_user_groups') is not true
    or public.has_workspace_permission(p_ws,p_actor,'update_user_groups') is not true
  then raise insufficient_privilege; end if;
  select concat_ws(' · ', g.name, coalesce(s.full_name,s.display_name))
  into context_name
  from public.workspace_user_groups_users m
  join public.workspace_user_groups g on g.id=m.group_id and g.ws_id=p_ws
  join public.workspace_users s on s.id=m.user_id and s.ws_id=p_ws
  where m.group_id=p_group and m.user_id=p_student and m.role='STUDENT'
    and g.archived is not true and s.archived is not true
    and (s.archived_until is null or s.archived_until <= now())
  for update of m for share of g,s;
  if not found then raise insufficient_privilege; end if;

  -- Membership and permission changes may have committed during the wait.
  if public.is_org_member(p_actor,p_ws) is not true
    or public.has_workspace_permission(p_ws,p_actor,'view_user_groups') is not true
    or public.has_workspace_permission(p_ws,p_actor,'update_user_groups') is not true
  then raise insufficient_privilege; end if;
  for teacher in
    select distinct on (coalesce(l.platform_user_id,u.id))
      l.platform_user_id as recipient, coalesce(u.full_name,u.display_name,'') as label
    from public.workspace_user_groups_users m
    join public.workspace_users u on u.id=m.user_id and u.ws_id=p_ws
    left join public.workspace_user_linked_users l on l.virtual_user_id=u.id
      and l.ws_id=p_ws and public.is_org_member(l.platform_user_id,p_ws)
    where m.group_id=p_group and m.role='TEACHER' and u.archived is not true
      and (u.archived_until is null or u.archived_until <= now())
    order by coalesce(l.platform_user_id,u.id), u.id
  loop
    if teacher.recipient is not null then
      -- Hold the current class assignment, contact, link and workspace
      -- membership through the transaction. Fail the whole send on a race.
      perform 1 from public.workspace_user_groups_users m
      join public.workspace_users u on u.id=m.user_id and u.ws_id=p_ws
      join public.workspace_user_linked_users l on l.virtual_user_id=u.id and l.ws_id=p_ws
      join public.workspace_members wm on wm.user_id=l.platform_user_id and wm.ws_id=p_ws
      where m.group_id=p_group and m.role='TEACHER' and l.platform_user_id=teacher.recipient
        and u.archived is not true and (u.archived_until is null or u.archived_until <= now())
      for share of m,u,l,wm;
      if not found or public.is_org_member(teacher.recipient,p_ws) is not true
      then raise insufficient_privilege; end if;
    end if;
    select max(r.created_at) into sent_at
      from private.tutoring_notification_receipts r
      where r.kind='manual_content_review' and r.ws_id=p_ws
      and r.group_id=p_group and r.student_user_id=p_student
      and r.recipient_user_id=teacher.recipient;
    if teacher.recipient is null then outcome := 'unlinked';
    elsif sent_at > clock_timestamp() - interval '10 minutes' then outcome := 'recent';
    elsif public.should_send_notification(teacher.recipient,'tutoring_manual_review',
      'web','workspace',p_ws) is not true then outcome := 'disabled';
    elsif p_send is not true then outcome := 'ready';
    else
      if public.is_org_member(p_actor,p_ws) is not true
        or public.has_workspace_permission(p_ws,p_actor,'view_user_groups') is not true
        or public.has_workspace_permission(p_ws,p_actor,'update_user_groups') is not true
      then raise insufficient_privilege; end if;
      -- Write only the inbox row. create_notification can enqueue email and push.
      insert into public.notifications(ws_id,user_id,type,code,title,description,
        data,entity_type,entity_id,created_by,scope,priority)
      values(p_ws,teacher.recipient,'tutoring_weak_content_review_due','tutoring_manual_review',
        'kiểm tra nội dung kèm yếu của học sinh',context_name,
        jsonb_build_object('groupId',p_group,'studentUserId',p_student),
        'tutoring_group',p_group,p_actor,'workspace','medium')
      returning id into notification;
      sent_at := clock_timestamp();
      insert into private.tutoring_notification_receipts(kind,ws_id,group_id,
        student_user_id,review_cycle_started_at,recipient_user_id,notification_id,created_at)
      values('manual_content_review',p_ws,p_group,p_student,sent_at,teacher.recipient,
        notification,sent_at);
      outcome := 'sent';
    end if;
    recipients := recipients || jsonb_build_array(jsonb_build_object(
      'name',teacher.label,'status',outcome,'sentAt',sent_at));
  end loop;
  return recipients;
end $$;
revoke all on function private.tutoring_manual_review(uuid,uuid,uuid,uuid,boolean)
  from public, anon, authenticated;
grant execute on function private.tutoring_manual_review(uuid,uuid,uuid,uuid,boolean)
  to service_role;
notify pgrst, 'reload schema';
