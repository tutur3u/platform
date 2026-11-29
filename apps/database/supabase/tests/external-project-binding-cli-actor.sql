begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(13);

insert into auth.users (id) values
  ('b3710000-0000-4000-8000-000000000001'),
  ('b3710000-0000-4000-8000-000000000002') on conflict do nothing;
insert into public.users (id) values
  ('b3710000-0000-4000-8000-000000000001'),
  ('b3710000-0000-4000-8000-000000000002') on conflict do nothing;
insert into public.workspaces (id, name, personal, creator_id) values
  ('00000000-0000-0000-0000-000000000000', 'Root', false, 'b3710000-0000-4000-8000-000000000001'),
  ('b3710000-0000-4000-8000-000000000003', 'Binding CLI test', false, 'b3710000-0000-4000-8000-000000000002')
on conflict (id) do update set creator_id = excluded.creator_id;
insert into public.canonical_external_projects (id, display_name, adapter)
values ('binding-cli-test', 'Binding CLI test', 'custom');

set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select throws_ok($$select public.set_workspace_external_project_binding_as_actor(
  'b3710000-0000-4000-8000-000000000003', 'b3710000-0000-4000-8000-000000000001', 'binding-cli-test'
)$$, '42501', null, 'anon cannot supply the root actor');
select throws_ok($$select public.set_workspace_external_project_binding(
  'b3710000-0000-4000-8000-000000000003', 'binding-cli-test'
)$$, '42501', null, 'anon cannot execute the browser wrapper');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"role":"authenticated","sub":"b3710000-0000-4000-8000-000000000002"}';
select throws_ok($$select public.set_workspace_external_project_binding_as_actor(
  'b3710000-0000-4000-8000-000000000003', 'b3710000-0000-4000-8000-000000000001', 'binding-cli-test'
)$$, '42501', null, 'authenticated cannot forge the root actor');
select throws_ok($$select public.set_workspace_external_project_binding(
  'b3710000-0000-4000-8000-000000000003', 'binding-cli-test'
)$$, 'P0001', 'manage_external_projects permission required in root workspace',
  'browser path still rejects a non-root actor');
set local request.jwt.claims = '{"role":"authenticated","sub":"b3710000-0000-4000-8000-000000000001"}';
select lives_ok($$select public.set_workspace_external_project_binding(
  'b3710000-0000-4000-8000-000000000003', 'binding-cli-test'
)$$, 'browser path still binds as the authenticated root actor');
select lives_ok($$select public.set_workspace_external_project_binding(
  'b3710000-0000-4000-8000-000000000003'
)$$, 'browser path still defaults to unbind');
reset role;

set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select ok(auth.uid() is null, 'service session has no auth.uid');
select throws_ok($$select public.set_workspace_external_project_binding_as_actor(
  'b3710000-0000-4000-8000-000000000003', 'b3710000-0000-4000-8000-000000000002', 'binding-cli-test'
)$$, 'P0001', 'manage_external_projects permission required in root workspace',
  'service path rechecks the actor against the root permission');
select lives_ok($$select public.set_workspace_external_project_binding_as_actor(
  'b3710000-0000-4000-8000-000000000003', 'b3710000-0000-4000-8000-000000000001', 'binding-cli-test'
)$$, 'service path binds with verified root actor');
reset role;

select is(
  (select value from public.workspace_secrets where ws_id = 'b3710000-0000-4000-8000-000000000003' and name = 'EXTERNAL_PROJECT_CANONICAL_ID'),
  'binding-cli-test', 'bind writes the legacy storage configuration'
);

set local role service_role;
select lives_ok($$select public.set_workspace_external_project_binding_as_actor(
  'b3710000-0000-4000-8000-000000000003', 'b3710000-0000-4000-8000-000000000001', null
)$$, 'service path unbinds with an explicit null');
reset role;

select ok(exists(
  select 1 from public.workspace_external_project_bindings
  where ws_id = 'b3710000-0000-4000-8000-000000000003'
    and canonical_project_id is null and not is_enabled and updated_by = 'b3710000-0000-4000-8000-000000000001'
) and not exists(
  select 1 from public.workspace_secrets where ws_id = 'b3710000-0000-4000-8000-000000000003'
    and name in ('EXTERNAL_PROJECT_ENABLED', 'EXTERNAL_PROJECT_CANONICAL_ID')
), 'unbind clears both representations and stamps the root actor');

select is(
  (select count(*) from public.workspace_external_project_binding_audits
    where destination_ws_id = 'b3710000-0000-4000-8000-000000000003'
      and actor_user_id = 'b3710000-0000-4000-8000-000000000001'),
  4::bigint, 'every successful mutation audits the root actor'
);

select * from finish();
rollback;
