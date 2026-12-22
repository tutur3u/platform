-- A merge is refused, and changes nothing, while the contact to be removed has
-- rows that a merge does not move (20261222100000). Every way to merge is
-- tried: the first step of a merge in steps, its last step, and a whole merge.
-- Synthetic fixtures only; ids are 00000000-0000-4000-8000-0000000bf<n>.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(29);

create function pg_temp.id(n int) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000000bf' || lpad(n::text, 3, '0'))::uuid
$$;
-- 'merged', the kinds of data that refused the merge, or another error code.
create function pg_temp.try_merge(p_way text, p_source int) returns text language plpgsql as $$
declare
  v_detail text;
  v_answer jsonb := '{"success": true}';
begin
  if p_way = 'first step' then
    perform private.clear_phased_contact_merge_provenance(pg_temp.id(10), pg_temp.id(p_source), pg_temp.id(100), pg_temp.id(1));
  elsif p_way = 'last step' then
    v_answer := public.merge_workspace_users_phase5(pg_temp.id(p_source), pg_temp.id(100), pg_temp.id(10));
  else
    v_answer := public.merge_workspace_users(pg_temp.id(p_source), pg_temp.id(100), pg_temp.id(10));
  end if;
  return case when (v_answer->>'success')::boolean then 'merged' else v_answer->>'error' end;
exception when others then
  get stacked diagnostics v_detail = pg_exception_detail;
  return case when sqlerrm = 'CONTACT_MERGE_BLOCKED' then v_detail else sqlstate || ' ' || sqlerrm end;
end;
$$;
grant execute on function pg_temp.id(int), pg_temp.try_merge(text, int) to authenticated, service_role;

select has_function('private', 'refuse_contact_merge_with_unmoved_data', array['uuid', 'boolean'], 'a merge checks for data it does not move');
select is((select count(*)::int from private.contact_merge_unmoved_links() where kind = 'other'), 0,
  'every table that a merge does not move has a name for its kind of data');
select is((
  select string_agg(expected.link, ' ' order by expected.link) from unnest(array[
    'finance_contact_bank_accounts.contact_id', 'post_email_queue.user_id',
    'tulearn_parent_invites.student_workspace_user_id', 'tulearn_parent_student_links.student_workspace_user_id',
    'tutoring_absence_credits.student_user_id', 'tutoring_absence_followups.student_user_id',
    'tutoring_notification_receipts.student_user_id', 'tutoring_weak_support_reviews.student_user_id',
    'user_group_post_check_logs.user_id', 'user_report_email_queue.user_id',
    'workspace_tutoring_hours_overrides.teacher_id', 'workspace_tutoring_learner_preferences.user_id',
    'workspace_tutoring_sessions.student_user_id', 'workspace_tutoring_sessions.teacher_user_id',
    'workspace_user_profile_link_submissions.workspace_user_id', 'workspace_user_profile_links.target_user_id',
    'calendar_event_guests.contact_id', 'finance_bill_split_participants.contact_id',
    'inventory_owners.linked_workspace_user_id', 'mail_sender_blocks.contact_id', 'people_persons.contact_id',
    'topic_announcement_contacts.workspace_user_id', 'topic_announcements.teacher_workspace_user_id'
  ]) expected(link)
  where not exists (
    select 1 from private.contact_merge_unmoved_links() links
    where links.link_table || '.' || links.link_column = expected.link
  )
), null, 'no known table is missing');

insert into auth.users(id) values (pg_temp.id(1)) on conflict (id) do nothing;
insert into public.workspaces(id, name, creator_id) values (pg_temp.id(10), 'Merge refusal fixture', pg_temp.id(1));
insert into public.workspace_user_groups(id, ws_id, name) values (pg_temp.id(20), pg_temp.id(10), 'Synthetic group');
-- A table that did not exist when the merge was written.
create table public.merge_refusal_new_table(contact_id uuid references public.workspace_users(id) on delete cascade);

-- One contact per kind of data. Contact 100 is kept, 199 and 200 have none.
create temporary table cases(source int primary key, kinds text not null) on commit drop;
insert into cases values
  (101, 'tutoring_sessions'), (102, 'tutoring_sessions'), (103, 'absence_credits'), (104, 'parent_links'),
  (105, 'bank_accounts'), (106, 'profile_links'), (107, 'post_history'), (108, 'email_history'),
  (109, 'people'), (110, 'bill_splits'), (111, 'stock_owners'), (112, 'mail_blocks'), (113, 'calendar_guests'),
  (114, 'announcements'), (115, 'announcements'), (116, 'tutoring_records'), (117, 'other'),
  (118, 'bank_accounts,parent_links');
insert into public.workspace_users(id, ws_id, full_name)
select pg_temp.id(n), pg_temp.id(10), 'Synthetic contact' from (select source from cases union all values (100), (199), (200)) people(n);
insert into public.user_feedbacks(user_id, group_id, content, require_attention)
values (pg_temp.id(199), pg_temp.id(20), 'Synthetic', false), (pg_temp.id(200), pg_temp.id(20), 'Synthetic', false);

-- Only the link to the contact matters here, so the other links stay open.
set local session_replication_role = replica;
insert into private.workspace_tutoring_sessions(ws_id, group_id, student_user_id, teacher_user_id, session_date, start_time, reason_type) values
  (pg_temp.id(10), pg_temp.id(20), pg_temp.id(101), null, '2026-03-01', '08:00', 'CUSTOM'),
  (pg_temp.id(10), pg_temp.id(20), pg_temp.id(100), pg_temp.id(102), '2026-03-01', '09:00', 'CUSTOM');
insert into private.tutoring_absence_credits(ws_id, group_id, student_user_id, original_session_id, original_attendance_id, absence_date, state, created_by, updated_by)
values (pg_temp.id(10), pg_temp.id(20), pg_temp.id(103), pg_temp.id(31), pg_temp.id(32), '2026-03-01', 'CREDITED', pg_temp.id(1), pg_temp.id(1));
insert into public.tulearn_parent_student_links(ws_id, parent_user_id, student_platform_user_id, student_workspace_user_id)
select pg_temp.id(10), pg_temp.id(1), pg_temp.id(2), pg_temp.id(n) from unnest(array[104, 118]) n;
insert into private.finance_contact_bank_accounts(ws_id, contact_id, consent_actor_id, bank_name, bank_bin, last_four, encrypted_details)
select pg_temp.id(10), pg_temp.id(n), pg_temp.id(1), 'Synthetic bank', '000000', '0000', repeat('synthetic ', 5) from unnest(array[105, 118]) n;
insert into public.workspace_user_profile_links(ws_id, code, creator_id, target_user_id, allowed_fields)
values (pg_temp.id(10), 'merge-refusal-fixture', pg_temp.id(1), pg_temp.id(106), array['display_name']);
insert into private.user_group_post_check_logs(post_id, user_id) values (pg_temp.id(33), pg_temp.id(107));
insert into public.post_email_queue(ws_id, group_id, post_id, user_id, sender_platform_user_id)
values (pg_temp.id(10), pg_temp.id(20), pg_temp.id(33), pg_temp.id(108), pg_temp.id(1));
insert into private.people_persons(ws_id, label, contact_id) values (pg_temp.id(10), 'Synthetic', pg_temp.id(109));
insert into private.finance_bill_split_participants(id, ws_id, split_id, display_name, contact_id)
values (pg_temp.id(34), pg_temp.id(10), pg_temp.id(35), 'Synthetic', pg_temp.id(110));
insert into private.inventory_owners(ws_id, name, linked_workspace_user_id) values (pg_temp.id(10), 'Synthetic', pg_temp.id(111));
insert into private.mail_sender_blocks(mailbox_id, kind, value, contact_id) values (pg_temp.id(36), 'domain', 'example.com', pg_temp.id(112));
insert into private.calendar_event_guests(ws_id, event_id, email, contact_id)
values (pg_temp.id(10), pg_temp.id(37), 'guest@example.com', pg_temp.id(113));
insert into private.topic_announcements(ws_id, title, teacher_workspace_user_id) values (pg_temp.id(10), 'Synthetic', pg_temp.id(114));
insert into private.topic_announcement_contacts(ws_id, name, email, workspace_user_id)
values (pg_temp.id(10), 'Synthetic', 'contact@example.com', pg_temp.id(115));
insert into private.workspace_tutoring_learner_preferences(ws_id, user_id) values (pg_temp.id(10), pg_temp.id(116));
insert into public.merge_refusal_new_table values (pg_temp.id(117));
set local session_replication_role = origin;

create temporary table answers(way text, source int, answer text) on commit drop;
grant insert, select on answers, cases to authenticated, service_role;
select set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
set local role service_role;
insert into answers select 'first step', source, pg_temp.try_merge('first step', source) from cases;
insert into answers values ('first step', 199, pg_temp.try_merge('first step', 199));
reset role;
select set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', pg_temp.id(1))::text, true);
set local role authenticated;
insert into answers select way, source, pg_temp.try_merge(way, source) from cases, unnest(array['last step', 'whole merge']) way;
reset role;

select is((select string_agg(way || ': ' || answer, '; ' order by way) from answers where answers.source = cases.source),
  format('first step: %1$s; last step: %1$s; whole merge: %1$s', kinds),
  format('contact %s is refused every way for %s', source, kinds))
from cases order by source;
select is((select count(*)::int from public.workspace_users join cases on id = pg_temp.id(source)), 18, 'refused: every contact is still there');
select is((select count(*)::int from private.workspace_tutoring_sessions where student_user_id = pg_temp.id(101) or teacher_user_id = pg_temp.id(102))
  + (select count(*)::int from private.finance_contact_bank_accounts where contact_id in (pg_temp.id(105), pg_temp.id(118)))
  + (select count(*)::int from public.tulearn_parent_student_links where student_workspace_user_id in (pg_temp.id(104), pg_temp.id(118))), 6,
  'refused: sessions, bank accounts and parent links are unchanged');

-- Contacts without such data merge as before.
select is((select answer from answers where source = 199), 'merged', 'a merge in steps may start');
-- The last step alone would delete the feedback that is still there.
set local role authenticated;
insert into answers values ('too early', 199, pg_temp.try_merge('last step', 199));
reset role;
select is((select answer from answers where way = 'too early'), '40001 Merge source changed during merge',
  'the last step refuses rows that were added during a merge');
select is((select count(*)::int from public.user_feedbacks where user_id = pg_temp.id(199)), 1, 'those rows are still there');
update public.user_feedbacks set user_id = pg_temp.id(100) where user_id = pg_temp.id(199);
set local role authenticated;
insert into answers values ('last step', 199, pg_temp.try_merge('last step', 199)), ('whole merge', 200, pg_temp.try_merge('whole merge', 200));
reset role;
select is((select string_agg(answer, ' ') from answers where source in (199, 200) and way in ('last step', 'whole merge')), 'merged merged', 'other contacts still merge');

select ok(not exists (
  select 1 from unnest(array['anon', 'authenticated', 'service_role']) role_name, unnest(array[
    'private.contact_merge_unmoved_links()', 'private.refuse_contact_merge_with_unmoved_data(uuid,boolean)'
  ]) fn where has_function_privilege(role_name, fn, 'execute')
), 'nobody can call the check directly');
select ok(has_function_privilege('service_role', 'private.clear_phased_contact_merge_provenance(uuid,uuid,uuid,uuid)', 'execute')
  and not has_function_privilege('authenticated', 'private.clear_phased_contact_merge_provenance(uuid,uuid,uuid,uuid)', 'execute')
  and not has_function_privilege('authenticated', 'private.fee_lock_merge_students(uuid,uuid,uuid)', 'execute'), 'the changed functions keep their grants');

select * from finish();
rollback;
