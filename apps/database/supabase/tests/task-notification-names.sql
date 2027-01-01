-- Who a task notification names when the server changes a task for a person.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(19);

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000ac701', 'owner@example.test'),
  ('00000000-0000-4000-8000-0000000ac702', 'nameless-member@example.test'),
  ('00000000-0000-4000-8000-0000000ac703', 'nameless-outsider@example.test'),
  ('00000000-0000-4000-8000-0000000ac704', 'named-outsider@example.test'),
  ('00000000-0000-4000-8000-0000000ac705', 'nameless-guest@example.test');

insert into public.users (id) select id from auth.users
where id::text like '00000000-0000-4000-8000-0000000ac70%'
on conflict (id) do nothing;
update public.users set display_name = null, handle = null
where id::text like '00000000-0000-4000-8000-0000000ac70%';
update public.users set display_name = 'Named Person'
where id = '00000000-0000-4000-8000-0000000ac704';

insert into public.user_private_details (user_id, email, full_name)
select id, email, null from auth.users
where id::text like '00000000-0000-4000-8000-0000000ac70%'
on conflict (user_id) do update
set email = excluded.email, full_name = excluded.full_name;
update public.user_private_details set full_name = 'Private Full Name'
where user_id = '00000000-0000-4000-8000-0000000ac703';

insert into public.workspaces (id, name, creator_id, personal) values
  ('00000000-0000-4000-8000-0000000ac710', 'Actor Names',
   '00000000-0000-4000-8000-0000000ac701', false);
insert into public.workspace_members (ws_id, user_id, type) values
  ('00000000-0000-4000-8000-0000000ac710', '00000000-0000-4000-8000-0000000ac701', 'MEMBER'),
  ('00000000-0000-4000-8000-0000000ac710', '00000000-0000-4000-8000-0000000ac702', 'MEMBER'),
  ('00000000-0000-4000-8000-0000000ac710', '00000000-0000-4000-8000-0000000ac705', 'GUEST')
on conflict do nothing;

-- What a recipient reads; by default the owner, who is a member.
create function pg_temp.actor_name(p_suffix text, p_recipient text default '1')
returns text language sql as $$
  select private.task_actor_display_name(
    ('00000000-0000-4000-8000-0000000ac70' || p_suffix)::uuid,
    '00000000-0000-4000-8000-0000000ac710',
    ('00000000-0000-4000-8000-0000000ac70' || p_recipient)::uuid
  )
$$;

select is(pg_temp.actor_name('2'), 'nameless-member@example.test',
  'a member reads the name that is resolved for members');
select is(pg_temp.actor_name('2', '5'), 'A member of the workspace',
  'a guest reads the neutral text for a member without a public name');
select is(pg_temp.actor_name('2', '3'), 'A member of the workspace',
  'an outsider reads the neutral text for a member without a public name');
select is(pg_temp.actor_name('2', null), 'A member of the workspace',
  'without a recipient the name stays public');
select is(pg_temp.actor_name('3'), 'Someone outside the workspace',
  'an outsider without a public name gets the neutral text');
select is(pg_temp.actor_name('4'), 'Named Person',
  'an outsider with a public name keeps it');
select is(pg_temp.actor_name('5'), 'Someone outside the workspace',
  'a guest is outside the workspace');
select is(pg_temp.actor_name('9'), 'Someone outside the workspace',
  'an unknown person gets the neutral text');

select is(
  private.task_actor_display_name('00000000-0000-4000-8000-0000000ac702', null,
    '00000000-0000-4000-8000-0000000ac701'),
  'Someone', 'without a workspace nobody is called an outsider');

select is(
  (select count(*)::int from pg_proc
    where pronamespace = 'public'::regnamespace
      and prosrc like '%public.get_task_actor_display_name(%'),
  0, 'no task function resolves the name without the workspace');
select is(
  (select count(*)::int from pg_proc
    where pronamespace = 'public'::regnamespace
      and prosrc like '%private.task_actor_display_name(v_actor_id, v_task_details.ws_id, NULL)%'),
  3, 'the three task functions pass the workspace');
select is(
  (select array_agg(acl.grantee::regrole::text order by acl.grantee::regrole::text)
    from pg_proc p cross join lateral aclexplode(p.proacl) acl
    where p.oid = 'private.task_actor_display_name(uuid,uuid,uuid)'::regprocedure
      and acl.privilege_type = 'EXECUTE' and acl.grantee <> p.proowner),
  array['service_role'], 'only the server can resolve the name');

-- The whole way: a change by an outsider, as the server makes it.
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
insert into public.workspace_boards (id, ws_id, name, creator_id) values
  ('00000000-0000-4000-8000-0000000ac720', '00000000-0000-4000-8000-0000000ac710',
   'Board', '00000000-0000-4000-8000-0000000ac701');
insert into public.tasks (id, name, list_id, creator_id)
select '00000000-0000-4000-8000-0000000ac730', 'Before', id,
  '00000000-0000-4000-8000-0000000ac701'
from public.task_lists where board_id = '00000000-0000-4000-8000-0000000ac720'
order by created_at, id limit 1;
insert into public.task_assignees (task_id, user_id) values
  ('00000000-0000-4000-8000-0000000ac730', '00000000-0000-4000-8000-0000000ac701');
do $$ begin
  perform public.update_task_fields_with_actor(
    '00000000-0000-4000-8000-0000000ac730', '{"name":"After"}',
    '00000000-0000-4000-8000-0000000ac703', true);
end $$;
reset role;
select is(
  (select array_agg(description || ' | ' || (data->>'updated_by_name'))
    from public.notifications
    where entity_id = '00000000-0000-4000-8000-0000000ac730'
      and type = 'task_title_changed'),
  array['Someone outside the workspace updated "After" | Someone outside the workspace'],
  'the assignee reads the neutral text');

-- A member without a public name changes the title, assigns a guest and adds a
-- label. The owner reads the member's name, the guest the neutral text.
insert into public.workspace_task_labels (id, ws_id, name, color, creator_id) values
  ('00000000-0000-4000-8000-0000000ac740', '00000000-0000-4000-8000-0000000ac710',
   'First', 'red', '00000000-0000-4000-8000-0000000ac701'),
  ('00000000-0000-4000-8000-0000000ac741', '00000000-0000-4000-8000-0000000ac710',
   'Second', 'red', '00000000-0000-4000-8000-0000000ac701');
insert into public.task_projects (id, ws_id, name, creator_id) values
  ('00000000-0000-4000-8000-0000000ac750', '00000000-0000-4000-8000-0000000ac710',
   'First', '00000000-0000-4000-8000-0000000ac701'),
  ('00000000-0000-4000-8000-0000000ac751', '00000000-0000-4000-8000-0000000ac710',
   'Second', '00000000-0000-4000-8000-0000000ac701');
delete from public.notifications
where entity_id = '00000000-0000-4000-8000-0000000ac730';
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
do $$ begin
  perform public.update_task_with_relations(
    '00000000-0000-4000-8000-0000000ac730', '{"name":"Again"}',
    array['00000000-0000-4000-8000-0000000ac701', '00000000-0000-4000-8000-0000000ac705']::uuid[], true,
    array['00000000-0000-4000-8000-0000000ac740']::uuid[], true,
    array['00000000-0000-4000-8000-0000000ac750']::uuid[], true,
    '00000000-0000-4000-8000-0000000ac702', true);
  perform public.add_task_label_with_actor(
    '00000000-0000-4000-8000-0000000ac730', '00000000-0000-4000-8000-0000000ac741',
    '00000000-0000-4000-8000-0000000ac702');
  perform public.link_task_project_with_actor(
    '00000000-0000-4000-8000-0000000ac730', '00000000-0000-4000-8000-0000000ac751',
    '00000000-0000-4000-8000-0000000ac702');
end $$;
reset role;
create function pg_temp.read_names(p_suffix text) returns text language sql as $$
  select string_agg(distinct
    case when starts_with(description, name || ' ') then name else description end, ', ')
  from (select description,
      coalesce(data->>'updated_by_name', data->>'assigned_by_name') as name
    from public.notifications
    where entity_id = '00000000-0000-4000-8000-0000000ac730'
      and user_id = ('00000000-0000-4000-8000-0000000ac70' || p_suffix)::uuid) read
$$;
select is(pg_temp.read_names('1'),
  'nameless-member@example.test',
  'a member reads the same name in every notification');
select is(pg_temp.read_names('5'),
  'A member of the workspace',
  'a guest reads the neutral text in every notification');
select is(
  (select array_agg(user_id::text || ' ' || n order by user_id)
    from (select user_id, count(distinct type || description) as n
      from public.notifications
      where entity_id = '00000000-0000-4000-8000-0000000ac730'
      group by user_id) per_recipient),
  array['00000000-0000-4000-8000-0000000ac701 6', '00000000-0000-4000-8000-0000000ac705 6'],
  'title, assignment, both labels and both projects reach both of them');

-- What the history returns to a signed-in member, for the same change.
set local request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-4000-8000-0000000ac701"}';
select is(
  (select array_agg(distinct user_id::text || ' ' || coalesce(user_display_name, 'no name'))
    from public.get_task_history('00000000-0000-4000-8000-0000000ac710',
      '00000000-0000-4000-8000-0000000ac730')
    where user_id = '00000000-0000-4000-8000-0000000ac703'),
  array['00000000-0000-4000-8000-0000000ac703 no name'],
  'the task history returns the public name');
select is(
  (select array_agg(distinct user_id::text || ' ' || coalesce(user_display_name, 'no name'))
    from public.get_workspace_task_history('00000000-0000-4000-8000-0000000ac710')
    where user_id = '00000000-0000-4000-8000-0000000ac703'),
  array['00000000-0000-4000-8000-0000000ac703 no name'],
  'the workspace history returns the public name');
select is(
  (select count(*)::int from pg_proc
    where pronamespace = 'public'::regnamespace
      and proname in ('get_task_history', 'get_workspace_task_history')
      and prosrc like '%user_private_details%'),
  0, 'the history functions read public profiles only');

select * from finish();
rollback;
