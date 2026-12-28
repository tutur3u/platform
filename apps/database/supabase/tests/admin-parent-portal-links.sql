-- Synthetic fixture only, rolled back including the local target substitution.
begin;
set local search_path = public, extensions;
select plan(24);
create function pg_temp.aid(i int) returns uuid language sql immutable as $$
  select ('f1211000-0000-4000-8000-' || lpad(i::text,12,'0'))::uuid
$$;
insert into auth.users (id,email,email_confirmed_at,raw_app_meta_data,is_anonymous)
  select pg_temp.aid(n), 'link-admin-'||n||'@example.test', now(), '{}', false
  from generate_series(1,4) n;
insert into public.users(id) select pg_temp.aid(n) from generate_series(1,4) n on conflict do nothing;
insert into auth.sessions(id,user_id) values (pg_temp.aid(20),pg_temp.aid(1));
insert into public.workspaces(id,name,personal,creator_id,deleted) values
 ('00000000-0000-0000-0000-000000000000','Root',false,pg_temp.aid(2),false),
 (pg_temp.aid(10),'Synthetic Centre',false,pg_temp.aid(2),false),
 (pg_temp.aid(11),'Synthetic Staging',false,pg_temp.aid(2),false),
 (pg_temp.aid(12),'Synthetic Other',false,pg_temp.aid(2),false)
on conflict (id) do nothing;
insert into public.workspace_members(ws_id,user_id,type)
  values ('00000000-0000-0000-0000-000000000000',pg_temp.aid(1),'MEMBER');
update public.workspace_default_permissions set enabled=false
  where ws_id='00000000-0000-0000-0000-000000000000'
    and permission in ('admin','view_infrastructure','manage_workspace_roles');
insert into public.workspace_roles(id,ws_id,name) values
  (pg_temp.aid(30),'00000000-0000-0000-0000-000000000000','Portal operator');
insert into public.workspace_role_members(role_id,user_id) values (pg_temp.aid(30),pg_temp.aid(1));
insert into public.workspace_role_permissions(ws_id,role_id,permission,enabled) values
  ('00000000-0000-0000-0000-000000000000',pg_temp.aid(30),'manage_workspace_roles',true),
  ('00000000-0000-0000-0000-000000000000',pg_temp.aid(30),'view_infrastructure',false);
update private.parent_portal_admin_targets set ws_id=pg_temp.aid(case partner when 'easy' then 10 else 11 end);
select ok(not has_function_privilege('anon','public.admin_parent_portal_links()','execute')
  and not has_function_privilege('service_role','public.admin_set_parent_portal_link(text,text,uuid,uuid)','execute'),
  'no anonymous read or service write');
select ok(not has_table_privilege('authenticated','private.parent_portal_admin_targets','select')
  and not has_table_privilege('authenticated','private.parent_portal_admin_audit','insert')
  and not has_table_privilege('authenticated','private.parent_portal_partners','update'), 'no direct grants');
create function pg_temp.save_link(p text, a text, w integer, v uuid default null)
returns jsonb language sql security invoker as $$
  select public.admin_set_parent_portal_link(p,a,pg_temp.aid(w),
    coalesce(v,(public.admin_parent_portal_links()->'links'->(case p when 'easy' then 0 else 1 end)->>'version')::uuid))
$$;
select set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.aid(1),'role','authenticated',
  'session_id',pg_temp.aid(20))::text,true);
set local role authenticated;
select throws_ok('select public.admin_parent_portal_links()', '42501', 'admin_access_required', 'missing infrastructure');
reset role;
update public.workspace_role_permissions set enabled=(permission='view_infrastructure') where role_id=pg_temp.aid(30);
set local role authenticated;
select throws_ok('select public.admin_parent_portal_links()', '42501', 'admin_access_required', 'missing role management');
reset role;
update public.workspace_role_permissions set enabled=true where role_id=pg_temp.aid(30);
set local role authenticated;
select is(jsonb_array_length(public.admin_parent_portal_links()->'links'),2,'two entries');
select is(public.admin_parent_portal_links()#>>'{links,1,allowed_ws_name}','Synthetic Staging','pinned name');
select is(public.admin_parent_portal_links()#>>'{links,0,ws_id}',null::text,'no automatic binding');
select throws_ok($$select pg_temp.save_link('easy-test','bind',10)$$,'42501','unapproved_target','no cross-binding');
select throws_ok($$select pg_temp.save_link('easy','enable',10)$$,'42501','production_activation_closed','never enable production');
select is(pg_temp.save_link('easy','bind',10)#>>'{links,0,enabled}','false','production starts off');
select is(pg_temp.save_link('easy-test','bind',11)#>>'{links,1,enabled}','false','staging starts off');
select throws_ok($$select pg_temp.save_link('easy-test','enable',11,'00000000-0000-0000-0000-000000000000')$$,
  'PT409','link_changed','stale write refused');
select throws_ok($$select pg_temp.save_link('easy-test','enable',11)$$,'PT409','education_required','education required');
select is(jsonb_array_length(public.admin_parent_portal_links()->'audit'),2,'failed saves leave no audit');
reset role;
set local role service_role;
select status from public.put_workspace_secret_config(pg_temp.aid(11),'ENABLE_EDUCATION','true');
reset role;
set local role authenticated;
select is(pg_temp.save_link('easy-test','enable',11)#>>'{links,1,enabled}','true','staging enabled');
select is(public.admin_parent_portal_links()#>>'{links,1,push_enabled}','false','push stays off');
select is(public.admin_parent_portal_links()#>>'{audit,0,actor}',pg_temp.aid(1)::text,'authenticated actor');
select is(public.admin_parent_portal_links()#>>'{audit,0,version}',public.admin_parent_portal_links()#>>'{links,1,version}','same version');
select throws_ok($$select pg_temp.save_link('easy-test','disable',10)$$,'PT409','link_changed','wrong current target');
reset role;
update private.parent_portal_admin_targets set ws_id=pg_temp.aid(12) where partner='easy-test';
set local role authenticated;
select is(pg_temp.save_link('easy-test','disable',11)#>>'{links,1,enabled}','false','disable after target changed');
reset role;
insert into public.workspace_users(id,ws_id,display_name) values (pg_temp.aid(40),pg_temp.aid(11),'Sample');
insert into public.workspace_user_linked_users(ws_id,platform_user_id,virtual_user_id)
  values (pg_temp.aid(11),pg_temp.aid(4),pg_temp.aid(40));
insert into public.tulearn_parent_student_links(id,ws_id,parent_user_id,student_platform_user_id,student_workspace_user_id,status,accepted_at)
  values (pg_temp.aid(41),pg_temp.aid(11),pg_temp.aid(3),pg_temp.aid(4),pg_temp.aid(40),'active',now());
insert into private.parent_portal_verifications(partner,ws_id,link_id,parent_id,student_id,contact_id,accepted_at,verified_at,verified_by)
  values ('easy-test',pg_temp.aid(11),pg_temp.aid(41),pg_temp.aid(3),pg_temp.aid(4),pg_temp.aid(40),now(),now(),pg_temp.aid(2));
set local role authenticated;
select is(public.admin_parent_portal_links()#>>'{links,1,has_dependents}','true','family reported without identities');
select throws_ok($$select pg_temp.save_link('easy-test','bind',12)$$,'PT409','link_in_use','cannot move a family');
reset role;
delete from private.parent_portal_verifications where link_id=pg_temp.aid(41);
set local role authenticated;
select is(pg_temp.save_link('easy-test','bind',12)#>>'{links,1,ws_id}',pg_temp.aid(12)::text,'unused disabled link moves');
reset role;
update auth.sessions set not_after=now()-interval '1 minute' where id=pg_temp.aid(20);
set local role authenticated;
select throws_ok('select public.admin_parent_portal_links()','42501','admin_session_required','expired session');
reset role;
select * from finish();
rollback;
