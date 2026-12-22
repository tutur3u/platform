-- Learners cannot change points or hearts directly; the server still can.
-- Migration: 20261223060030_learning_xp_server_only.sql
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(13);

insert into auth.users (id, raw_app_meta_data)
values ('c2230002-0000-4000-8000-000000000001', '{}');
insert into public.users (id)
values ('c2230002-0000-4000-8000-000000000001') on conflict do nothing;
insert into public.workspaces (id, name, creator_id, personal)
values ('c2230002-0000-4000-8000-000000000010', 'Learning XP',
  'c2230002-0000-4000-8000-000000000001', false);

create temp table calls (name text, statement text);
insert into calls values
  ('award_tulearn_xp', $$select * from public.award_tulearn_xp(
    'c2230002-0000-4000-8000-000000000010', 'c2230002-0000-4000-8000-000000000001',
    'manual', 'test', 10, 'learning-xp-server-only', '{}'::jsonb)$$),
  ('lose_tulearn_heart', $$select * from public.lose_tulearn_heart(
    'c2230002-0000-4000-8000-000000000010', 'c2230002-0000-4000-8000-000000000001')$$);
grant select on calls to anon, authenticated, service_role;

insert into public.workspace_members (ws_id, user_id, type)
values ('c2230002-0000-4000-8000-000000000010',
  'c2230002-0000-4000-8000-000000000001', 'MEMBER') on conflict do nothing;
create temp table writes (name text, statement text);
insert into writes values
  ('insert their learner state', $$insert into public.tulearn_learner_state (ws_id, user_id, xp_total)
    values ('c2230002-0000-4000-8000-000000000010', 'c2230002-0000-4000-8000-000000000001', 10)$$),
  ('update their learner state', $$update public.tulearn_learner_state set xp_total = 10
    where user_id = 'c2230002-0000-4000-8000-000000000001'$$),
  ('delete their learner state', $$delete from public.tulearn_learner_state
    where user_id = 'c2230002-0000-4000-8000-000000000001'$$),
  ('insert an XP event', $$insert into public.tulearn_gamification_events default values$$);
grant select on writes to authenticated;

set local role anon;
select throws_ok(statement, '42501', 'permission denied for function ' || name,
  'anon cannot call ' || name) from calls order by name;
reset role;

select set_config('request.jwt.claims', jsonb_build_object(
  'sub', 'c2230002-0000-4000-8000-000000000001',
  'role', 'authenticated', 'aal', 'aal2')::text, true);
set local role authenticated;
select throws_ok(statement, '42501', 'permission denied for function ' || name,
  'a learner cannot call ' || name || ', even for themself') from calls order by name;
select throws_ok(statement, '42501', null, 'a learner cannot ' || name)
  from writes order by name;
reset role;
select is((select count(*) from public.tulearn_learner_state
  where user_id = 'c2230002-0000-4000-8000-000000000001'), 0::bigint,
  'the refused calls changed nothing');

set local role service_role;
select lives_ok(statement, 'the server can call ' || name) from calls order by name;
select is((select xp_total from public.tulearn_learner_state
  where user_id = 'c2230002-0000-4000-8000-000000000001'), 10,
  'the server award was recorded');
reset role;

set local role authenticated;
select is((select xp_total from public.tulearn_learner_state
  where user_id = 'c2230002-0000-4000-8000-000000000001'), 10,
  'the learner still reads their own points');
reset role;

select * from finish();
rollback;
