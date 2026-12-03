begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(6);

insert into auth.users (id, aud, role, email, email_confirmed_at)
values
  ('3d770000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'personal-test-owner@example.invalid', now()),
  ('3d770000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'personal-test-guest@example.invalid', now());

insert into public.workspaces (id, name, creator_id)
values ('3d770000-0000-4000-8000-000000000010', 'Team workspace', '3d770000-0000-4000-8000-000000000001');

insert into public.workspace_members (ws_id, user_id, type)
values ('3d770000-0000-4000-8000-000000000010', '3d770000-0000-4000-8000-000000000002', 'MEMBER')
on conflict (ws_id, user_id) do nothing;

select id as personal_id from public.workspaces
where personal and creator_id = '3d770000-0000-4000-8000-000000000001'
\gset

set local role service_role;
select throws_ok(
  format('update public.workspace_members set user_id = %L where ws_id = %L',
    '3d770000-0000-4000-8000-000000000002', :'personal_id'),
  '23514', 'Personal workspace membership is reserved for its creator',
  'service role cannot replace the Personal owner with a meeting participant'
);

reset role;
delete from public.workspace_members where ws_id = :'personal_id';
set local role service_role;
select throws_ok(
  format('insert into public.workspace_members (ws_id, user_id, type) values (%L, %L, %L)',
    :'personal_id', '3d770000-0000-4000-8000-000000000002', 'MEMBER'),
  '23514', 'Personal workspace membership is reserved for its creator',
  'service role cannot insert an outside member into an empty Personal workspace'
);

select throws_ok(
  format('insert into public.workspace_members (ws_id, user_id, type) values (%L, %L, %L)',
    :'personal_id', '3d770000-0000-4000-8000-000000000002', 'GUEST'),
  '23514', 'Personal workspace membership is reserved for its creator',
  'service role cannot insert a guest membership into an empty Personal workspace'
);

select throws_ok(
  format('update public.workspace_members set ws_id = %L where ws_id = %L and user_id = %L',
    :'personal_id', '3d770000-0000-4000-8000-000000000010', '3d770000-0000-4000-8000-000000000002'),
  '23514', 'Personal workspace membership is reserved for its creator',
  'service role cannot move an outside member into Personal'
);

select lives_ok(
  format('insert into public.workspace_members (ws_id, user_id, type) values (%L, %L, %L)',
    :'personal_id', '3d770000-0000-4000-8000-000000000001', 'MEMBER'),
  'service role can restore the Personal creator membership'
);

select is(
  (select array_agg(user_id) from public.workspace_members where ws_id = :'personal_id'),
  array['3d770000-0000-4000-8000-000000000001'::uuid],
  'Personal membership contains only its creator'
);

reset role;
select * from finish();
rollback;
