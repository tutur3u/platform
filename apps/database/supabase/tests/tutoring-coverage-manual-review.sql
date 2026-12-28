begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

create function pg_temp.fid(n integer) returns uuid language sql as $$
  select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid;
$$;

insert into auth.users(id) values (pg_temp.fid(97001)), (pg_temp.fid(97002));
insert into public.users(id)
values (pg_temp.fid(97001)), (pg_temp.fid(97002))
on conflict do nothing;
insert into public.workspaces(id, name, personal, creator_id)
values (pg_temp.fid(97011), 'Synthetic tutoring follow-up', false, pg_temp.fid(97001));
insert into public.workspace_members(ws_id, user_id, type)
values
  (pg_temp.fid(97011), pg_temp.fid(97001), 'MEMBER'),
  (pg_temp.fid(97011), pg_temp.fid(97002), 'MEMBER')
on conflict do nothing;
insert into public.user_private_details(user_id, email)
values (pg_temp.fid(97002), 'synthetic-homeroom@example.invalid')
on conflict (user_id) do update set email = excluded.email;
insert into public.workspace_users(id, ws_id, full_name)
values
  (pg_temp.fid(97021), pg_temp.fid(97011), 'Synthetic homeroom teacher'),
  (pg_temp.fid(97022), pg_temp.fid(97011), 'Synthetic learner');
insert into public.workspace_user_groups(id, ws_id, name)
values (pg_temp.fid(97031), pg_temp.fid(97011), 'Synthetic class');
insert into private.workspace_tutoring_sessions(
  id, ws_id, group_id, student_user_id, session_date, start_time, reason_type
)
values (
  pg_temp.fid(97041), pg_temp.fid(97011), pg_temp.fid(97031),
  pg_temp.fid(97022), date '2026-10-20', time '17:00', 'WEAK_SUPPORT'
);

insert into public.workspace_user_groups_users(group_id,user_id,role)
values (pg_temp.fid(97031),pg_temp.fid(97022),'STUDENT');
select ok(not has_function_privilege('authenticated','private.tutoring_manual_review(uuid,uuid,uuid,uuid,boolean)','EXECUTE'),'manual send is server only');
select ok(not has_function_privilege('anon','private.save_tutoring_coverage(uuid,uuid,uuid,timestamptz,text)','EXECUTE'),'no anonymous edit');
select is(private.tutoring_manual_review(pg_temp.fid(97011),pg_temp.fid(97001),pg_temp.fid(97031),pg_temp.fid(97022),true),'[]'::jsonb,'no teacher, no delivery');
insert into public.workspace_user_groups_users(group_id,user_id,role)
values (pg_temp.fid(97031),pg_temp.fid(97021),'TEACHER');
select is(private.tutoring_manual_review(pg_temp.fid(97011),pg_temp.fid(97001),pg_temp.fid(97031),pg_temp.fid(97022),false)->0->>'status','unlinked','no substitute recipient');
select set_config('audit.override_auth_uid',pg_temp.fid(97001)::text,true);
insert into public.workspace_user_linked_users(ws_id,virtual_user_id,platform_user_id)
values (pg_temp.fid(97011),pg_temp.fid(97021),pg_temp.fid(97002))
on conflict (platform_user_id,ws_id) do update set virtual_user_id=excluded.virtual_user_id;
insert into public.workspace_default_permissions(ws_id,member_type,permission,enabled)
select pg_temp.fid(97011),'MEMBER',permission,permission::text in ('view_user_groups','update_user_groups_scores')
from unnest(array['view_user_groups','update_user_groups_scores','update_user_groups','admin']::public.workspace_role_permission[]) as permission
on conflict(ws_id,member_type,permission) do update set enabled=excluded.enabled;
select throws_ok($$select private.tutoring_manual_review(pg_temp.fid(97011),pg_temp.fid(97002),pg_temp.fid(97031),pg_temp.fid(97022),true)$$,'42501',null,'teacher without management cannot send');
select ok(not private.save_tutoring_coverage(ws_id,pg_temp.fid(97002),id,updated_at,'unassigned'),'unassigned tutor refused') from private.workspace_tutoring_sessions where id=pg_temp.fid(97041);
update private.workspace_tutoring_sessions set teacher_user_id=pg_temp.fid(97021) where id=pg_temp.fid(97041);
select ok(private.save_tutoring_coverage(ws_id,pg_temp.fid(97002),id,updated_at,'assigned'),'assigned tutor allowed') from private.workspace_tutoring_sessions where id=pg_temp.fid(97041);
insert into public.notification_preferences(user_id,ws_id,event_type,channel,scope,enabled)
values(pg_temp.fid(97002),pg_temp.fid(97011),'tutoring_manual_review','web','workspace',false);
select is(private.tutoring_manual_review(pg_temp.fid(97011),pg_temp.fid(97001),pg_temp.fid(97031),pg_temp.fid(97022),true)->0->>'status','disabled','inbox preference respected');
delete from public.notification_preferences where user_id=pg_temp.fid(97002) and event_type='tutoring_manual_review';
select throws_ok($$select private.tutoring_manual_review(pg_temp.fid(97011),pg_temp.fid(97001),pg_temp.fid(97031),pg_temp.fid(97021),true)$$,'42501',null,'reject nonstudent');
select throws_ok($$select private.tutoring_manual_review(pg_temp.fid(97011),pg_temp.fid(97099),pg_temp.fid(97031),pg_temp.fid(97022),true)$$,'42501',null,'reject outsider');
select ok(not private.save_tutoring_coverage(pg_temp.fid(97011),pg_temp.fid(97001),pg_temp.fid(97041),'2000-01-01','old'),'stale edit fails');
select ok(private.save_tutoring_coverage(ws_id,pg_temp.fid(97001),id,updated_at,'Unit 3'),'manager may edit') from private.workspace_tutoring_sessions where id=pg_temp.fid(97041);
select ok(tutor_coverage='Unit 3' and tutor_comment is null and content is distinct from 'Unit 3' and tutor_coverage_changed_at is not null,'coverage is separate') from private.workspace_tutoring_sessions where id=pg_temp.fid(97041);
select is(private.tutoring_manual_review(pg_temp.fid(97011),pg_temp.fid(97001),pg_temp.fid(97031),pg_temp.fid(97022),false)->0->>'status','ready','preview');
select is((select count(*) from public.notifications where ws_id=pg_temp.fid(97011) and code='tutoring_manual_review'),0::bigint,'preview did not deliver');
select is(private.tutoring_manual_review(pg_temp.fid(97011),pg_temp.fid(97001),pg_temp.fid(97031),pg_temp.fid(97022),true)->0->>'status','sent','linked teacher gets an inbox row');
select is(private.tutoring_manual_review(pg_temp.fid(97011),pg_temp.fid(97001),pg_temp.fid(97031),pg_temp.fid(97022),true)->0->>'status','recent','double click');
select is((select count(*) from public.notifications where ws_id=pg_temp.fid(97011) and code='tutoring_manual_review'),1::bigint,'exactly one row');
select is((select count(*) from private.notification_delivery_log l join public.notifications n on l.notification_id=n.id where n.ws_id=pg_temp.fid(97011) and n.code='tutoring_manual_review' and l.channel in ('email','push')),0::bigint,'no outbound delivery');
delete from public.notifications where ws_id=pg_temp.fid(97011) and code='tutoring_manual_review';
select is(private.tutoring_manual_review(pg_temp.fid(97011),pg_temp.fid(97001),pg_temp.fid(97031),pg_temp.fid(97022),true)->0->>'status','recent','deleting inbox row does not allow a duplicate');
update private.tutoring_notification_receipts set created_at=now()-interval '11 minutes' where group_id=pg_temp.fid(97031);
select is(private.tutoring_manual_review(pg_temp.fid(97011),pg_temp.fid(97001),pg_temp.fid(97031),pg_temp.fid(97022),true)->0->>'status','sent','cooldown expires');
insert into public.workspace_users(id,ws_id,full_name) values (pg_temp.fid(97023),pg_temp.fid(97011),'Another teacher');
insert into public.workspace_user_linked_users(ws_id,virtual_user_id,platform_user_id)
values (pg_temp.fid(97011),pg_temp.fid(97023),pg_temp.fid(97001))
on conflict (platform_user_id,ws_id) do update set virtual_user_id=excluded.virtual_user_id;
insert into public.workspace_user_groups_users(group_id,user_id,role)
values (pg_temp.fid(97031),pg_temp.fid(97023),'TEACHER');
select is(jsonb_array_length(private.tutoring_manual_review(pg_temp.fid(97011),pg_temp.fid(97001),pg_temp.fid(97031),pg_temp.fid(97022),true)),2,'one decision per linked teacher');
select is((select count(distinct user_id) from public.notifications where ws_id=pg_temp.fid(97011) and code='tutoring_manual_review'),2::bigint,'both current teachers reached');
delete from public.workspace_members where ws_id=pg_temp.fid(97011) and user_id=pg_temp.fid(97002);
select ok(not private.save_tutoring_coverage(ws_id,pg_temp.fid(97002),id,updated_at,'removed'),'removed tutor refused') from private.workspace_tutoring_sessions where id=pg_temp.fid(97041);
select * from finish();
rollback;
