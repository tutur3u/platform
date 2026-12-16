begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into public.users(id) values
  ('00000000-0000-4000-8000-000000009901'),
  ('00000000-0000-4000-8000-000000009902');
insert into private.account_benefits(id, user_id, benefit_key, amount, granted_by, reason)
select gen_random_uuid(), u, 'feature.learn.playgrounds', 1,
  '00000000-0000-4000-8000-000000009902', 'Disposable benefit fixture'
from unnest(array[
  '00000000-0000-4000-8000-000000009901'::uuid,
  '00000000-0000-4000-8000-000000009902'::uuid
]) as u;

select ok(not has_function_privilege('authenticated',
  'private.restore_learn_playground(uuid,uuid)', 'EXECUTE'),
  'browser cannot restore playgrounds');
select ok(not has_function_privilege('service_role',
  'private.archive_idle_learn_playgrounds(uuid,integer,uuid)', 'EXECUTE'),
  'archiving runs only inside the create and restore functions');

-- Twenty active playgrounds, the first created the least recently used.
create temp table made(n integer, id uuid);
insert into made
select n, private.create_learn_playground(
  '00000000-0000-4000-8000-000000009901', 'Fixture ' || n, 'python')
from generate_series(1, 20) as n;
update private.learn_playgrounds p set updated_at = now() - (21 - m.n) * interval '1 hour'
from made m where p.id = m.id;

select lives_ok($q$
  insert into made values (21, private.create_learn_playground(
    '00000000-0000-4000-8000-000000009901', 'C++ fixture', 'cpp'))
$q$, 'creating at the limit succeeds');
select is((select count(*)::integer from private.learn_playgrounds
  where actor_id = '00000000-0000-4000-8000-000000009901' and archived_at is null),
  20, 'the owner keeps 20 active playgrounds');
select ok((select archived_at is not null from private.learn_playgrounds
  where id = (select id from made where n = 1)),
  'the least recently used playground is archived');
select ok((select archived_at is null from private.learn_playgrounds
  where id = (select id from made where n = 2)),
  'only one playground is archived to make room');
select is((select count(*)::integer from private.learn_playgrounds
  where id = (select id from made where n = 1)), 1,
  'archiving keeps the playground');

-- An idle playground is archived even below the limit.
update private.learn_playgrounds set updated_at = now() - interval '15 days'
where id = (select id from made where n = 5);
update private.learn_playgrounds set archived_at = now()
where id = (select id from made where n = 6);
select private.create_learn_playground(
  '00000000-0000-4000-8000-000000009901', 'Go fixture', 'go');
select ok((select archived_at is not null from private.learn_playgrounds
  where id = (select id from made where n = 5)),
  'a playground unused for 14 days is archived');
select ok((select archived_at is null from private.learn_playgrounds
  where id = (select id from made where n = 7)),
  'recently used playgrounds stay active below the limit');

-- Restoring at the limit archives the least recently used other playground.
select private.create_learn_playground(
  '00000000-0000-4000-8000-000000009901', 'Rust fixture', 'rust');
select is((select count(*)::integer from private.learn_playgrounds
  where actor_id = '00000000-0000-4000-8000-000000009901' and archived_at is null),
  20, 'the owner is at the limit before restoring');
select ok(private.restore_learn_playground(
  '00000000-0000-4000-8000-000000009901', (select id from made where n = 1)),
  'the owner restores an archived playground');
select ok((select archived_at is null from private.learn_playgrounds
  where id = (select id from made where n = 1)), 'the restored playground is active');
select is((select count(*)::integer from private.learn_playgrounds
  where actor_id = '00000000-0000-4000-8000-000000009901' and archived_at is null),
  20, 'restoring at the limit keeps 20 active playgrounds');
select ok((select archived_at is not null from private.learn_playgrounds
  where id = (select id from made where n = 2)),
  'restoring archives the least recently used other playground');

-- Owners see and restore only their own playgrounds.
select throws_ok($q$select private.restore_learn_playground(
  '00000000-0000-4000-8000-000000009902', (select id from made where n = 2))$q$,
  'P0002', null, 'another account cannot restore the playground');
select ok((select archived_at is not null from private.learn_playgrounds
  where id = (select id from made where n = 2)),
  'a refused restore leaves the playground archived');
select is(jsonb_array_length(private.read_learn_playgrounds(
  '00000000-0000-4000-8000-000000009902')->'projects'), 0,
  'another account lists none of the playgrounds');
select is(private.read_learn_playgrounds('00000000-0000-4000-8000-000000009902',
  (select id from made where n = 2))->'projects', '[]'::jsonb,
  'another account cannot read an archived playground by id');

-- The list holds active playgrounds first, then archived ones with their time.
create temp table listed(value jsonb);
insert into listed select private.read_learn_playgrounds(
  '00000000-0000-4000-8000-000000009901')->'projects';
select is(jsonb_array_length((select value from listed)), 23,
  'the list holds active and archived playgrounds');
select ok((select bool_and(item->'archived_at' = 'null'::jsonb)
  from jsonb_array_elements((select value from listed)) with ordinality as e(item, i)
  where i <= 20), 'active playgrounds come first');
select ok((select bool_and(item->>'archived_at' is not null)
  from jsonb_array_elements((select value from listed)) with ordinality as e(item, i)
  where i > 20), 'archived playgrounds follow with their archive time');
select is(private.read_learn_playgrounds('00000000-0000-4000-8000-000000009901',
  (select id from made where n = 2))->'projects'->0->>'id',
  (select id from made where n = 2)::text, 'an archived playground stays readable by id');

-- A restored playground counts as used, so the next create archives another.
select private.create_learn_playground(
  '00000000-0000-4000-8000-000000009901', 'Ruby fixture', 'ruby');
select ok((select archived_at is null from private.learn_playgrounds
  where id = (select id from made where n = 1)),
  'a restored playground stays active through the next create');
select ok((select archived_at is not null from private.learn_playgrounds
  where id = (select id from made where n = 3)),
  'the next create archives the least recently used other playground');

-- Runs count as use, and a playground with a pending job is never archived.
insert into private.devbox_leases (id, actor_id, status, keep, expires_at)
values ('00000000-0000-4000-8000-00000000a100',
  '00000000-0000-4000-8000-000000009901', 'active', true, now() + interval '1 hour');
create temp table busy(project_id uuid, run_id uuid, status text, created_at timestamptz);
create function pg_temp.attach_runs() returns void language sql as $f$
  insert into private.devbox_runs (id, actor_id, lease_id, status, workload,
    command, created_at)
  select run_id, '00000000-0000-4000-8000-000000009901',
    '00000000-0000-4000-8000-00000000a100', status, 'playground',
    array['__ttr_playground_v1__', 'fixture'], created_at
  from busy where not exists (select 1 from private.devbox_runs r where r.id = busy.run_id);
  insert into private.learn_playground_runs (run_id, project_id, revision,
    operation, request_id)
  select run_id, project_id, 0, 'run', gen_random_uuid()
  from busy where not exists (
    select 1 from private.learn_playground_runs j where j.run_id = busy.run_id);
$f$;

insert into busy values ((select id from made where n = 4), gen_random_uuid(),
  'succeeded', now());
select pg_temp.attach_runs();
select private.create_learn_playground(
  '00000000-0000-4000-8000-000000009901', 'PHP fixture', 'php');
select ok((select archived_at is null from private.learn_playgrounds
  where id = (select id from made where n = 4)),
  'a recent run keeps a playground with an old save active');
select ok((select archived_at is not null from private.learn_playgrounds
  where id = (select id from made where n = 7)),
  'the least recently used playground without a recent run is archived');

update private.learn_playgrounds set updated_at = now() - interval '15 days'
where id = (select id from made where n = 8);
insert into busy values ((select id from made where n = 8), gen_random_uuid(),
  'running', now() - interval '20 days');
select pg_temp.attach_runs();
select private.create_learn_playground(
  '00000000-0000-4000-8000-000000009901', 'JavaScript fixture', 'javascript');
select ok((select archived_at is null from private.learn_playgrounds
  where id = (select id from made where n = 8)),
  'an idle playground with a running job stays active');
select ok((select archived_at is not null from private.learn_playgrounds
  where id = (select id from made where n = 9)),
  'the least recently used idle playground is archived instead');

insert into busy
select p.id, gen_random_uuid(), 'queued', now()
from private.learn_playgrounds p
where p.actor_id = '00000000-0000-4000-8000-000000009901' and p.archived_at is null
  and p.id not in (select project_id from busy where status in ('queued', 'running'));
select pg_temp.attach_runs();
select throws_ok($q$select private.create_learn_playground(
  '00000000-0000-4000-8000-000000009901', 'Blocked fixture', 'python')$q$,
  '22023', null, 'creating fails when every active playground has a pending job');
select is((select count(*)::integer from private.learn_playgrounds
  where actor_id = '00000000-0000-4000-8000-000000009901' and archived_at is null),
  20, 'a refused create archives nothing');

select * from finish();
rollback;
