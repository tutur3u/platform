begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(38);

\ir helpers/account-required-mfa-policy.inc

-- Fixtures: workspace A (owner, reader, writer, outsider) and workspace B.
insert into auth.users (id)
values
  ('00000000-0000-4000-8000-00000000e101'),
  ('00000000-0000-4000-8000-00000000e102'),
  ('00000000-0000-4000-8000-00000000e103'),
  ('00000000-0000-4000-8000-00000000e104'),
  ('00000000-0000-4000-8000-00000000e105')
on conflict (id) do nothing;

insert into public.workspaces (id, name, personal, creator_id)
values
  ('00000000-0000-4000-8000-00000000e111', 'Tutoring prefs A', false,
    '00000000-0000-4000-8000-00000000e101'),
  ('00000000-0000-4000-8000-00000000e112', 'Tutoring prefs B', false,
    '00000000-0000-4000-8000-00000000e105')
on conflict (id) do nothing;

insert into public.workspace_members (ws_id, user_id, type)
values
  ('00000000-0000-4000-8000-00000000e111', '00000000-0000-4000-8000-00000000e101', 'MEMBER'),
  ('00000000-0000-4000-8000-00000000e111', '00000000-0000-4000-8000-00000000e102', 'MEMBER'),
  ('00000000-0000-4000-8000-00000000e111', '00000000-0000-4000-8000-00000000e103', 'MEMBER'),
  ('00000000-0000-4000-8000-00000000e111', '00000000-0000-4000-8000-00000000e104', 'MEMBER'),
  ('00000000-0000-4000-8000-00000000e112', '00000000-0000-4000-8000-00000000e105', 'MEMBER')
on conflict (ws_id, user_id) do update set type = excluded.type;

-- Only the roles below grant access in workspace A.
update public.workspace_default_permissions set enabled = false
where ws_id = '00000000-0000-4000-8000-00000000e111';

insert into public.workspace_roles (id, ws_id, name)
values
  ('00000000-0000-4000-8000-00000000e121', '00000000-0000-4000-8000-00000000e111', 'Group viewer'),
  ('00000000-0000-4000-8000-00000000e122', '00000000-0000-4000-8000-00000000e111', 'Tutoring manager')
on conflict (id) do nothing;

insert into public.workspace_role_permissions (ws_id, role_id, permission, enabled)
values
  ('00000000-0000-4000-8000-00000000e111', '00000000-0000-4000-8000-00000000e121', 'view_user_groups', true),
  ('00000000-0000-4000-8000-00000000e111', '00000000-0000-4000-8000-00000000e122', 'view_user_groups', true),
  ('00000000-0000-4000-8000-00000000e111', '00000000-0000-4000-8000-00000000e122', 'update_user_groups_scores', true)
on conflict (ws_id, permission, role_id) do update set enabled = excluded.enabled;

insert into public.workspace_role_members (role_id, user_id)
values
  ('00000000-0000-4000-8000-00000000e121', '00000000-0000-4000-8000-00000000e102'),
  ('00000000-0000-4000-8000-00000000e122', '00000000-0000-4000-8000-00000000e103')
on conflict (role_id, user_id) do nothing;

insert into public.workspace_users (id, ws_id, display_name)
values
  ('00000000-0000-4000-8000-00000000e131', '00000000-0000-4000-8000-00000000e111', 'Learner A1'),
  ('00000000-0000-4000-8000-00000000e132', '00000000-0000-4000-8000-00000000e111', 'Learner A2'),
  ('00000000-0000-4000-8000-00000000e133', '00000000-0000-4000-8000-00000000e112', 'Learner B1');

-- Catalog and production grants.
select ok(
  to_regclass('public.workspace_tutoring_learner_preferences') is null
    and to_regclass('private.workspace_tutoring_learner_preferences') is not null,
  'learner preferences live only in the private schema'
);
select ok(
  (select relrowsecurity from pg_class
    where oid = 'private.workspace_tutoring_learner_preferences'::regclass),
  'learner preferences have RLS enabled'
);
select policies_are(
  'private',
  'workspace_tutoring_learner_preferences',
  array[
    'Group viewers can read tutoring learner preferences',
    'Service role can manage tutoring learner preferences',
    'Tutoring managers can delete learner preferences',
    'Tutoring managers can insert learner preferences',
    'Tutoring managers can update learner preferences',
    'account_required_mfa'
  ],
  'learner preferences carry exactly the expected policies'
);
select ok(
  pg_temp.is_canonical_account_mfa_policy(policy_row),
  'learner preferences use the canonical account MFA gate'
)
from pg_policies policy_row
where schemaname = 'private'
  and tablename = 'workspace_tutoring_learner_preferences'
  and policyname = 'account_required_mfa';
select ok(
  not has_table_privilege(role, 'private.workspace_tutoring_learner_preferences', privilege),
  role || ' cannot ' || privilege || ' learner preferences'
)
from unnest(array['anon', 'authenticated']) role
cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) privilege;
select ok(
  has_table_privilege('service_role', 'private.workspace_tutoring_learner_preferences', 'SELECT, INSERT, UPDATE, DELETE'),
  'service_role can manage learner preferences'
);
select is(
  has_function_privilege(role, 'private.tutoring_learner_weekdays_valid(smallint[])', 'EXECUTE'),
  role = 'service_role',
  role || ' weekday validator execute privilege'
)
from unnest(array['anon', 'authenticated', 'service_role']) role;

-- Constraints.
select lives_ok(
  $$insert into private.workspace_tutoring_learner_preferences
      (ws_id, user_id, campus_label, available_weekdays, skip_absence_make_up, note)
    values ('00000000-0000-4000-8000-00000000e111', '00000000-0000-4000-8000-00000000e131',
      'CS2', '{3,5}', true, 'Tutored at CS2')$$,
  'a valid preference row is accepted'
);
select throws_ok(
  $$insert into private.workspace_tutoring_learner_preferences (ws_id, user_id)
    values ('00000000-0000-4000-8000-00000000e111', '00000000-0000-4000-8000-00000000e133')$$,
  '23503', null,
  'a learner from another workspace is refused'
);
select throws_ok(
  $$insert into private.workspace_tutoring_learner_preferences (ws_id, user_id, available_weekdays)
    values ('00000000-0000-4000-8000-00000000e111', '00000000-0000-4000-8000-00000000e132', '{7}')$$,
  '23514', null,
  'a weekday outside 0-6 is refused'
);
select throws_ok(
  $$insert into private.workspace_tutoring_learner_preferences (ws_id, user_id, available_weekdays)
    values ('00000000-0000-4000-8000-00000000e111', '00000000-0000-4000-8000-00000000e132', '{1,1}')$$,
  '23514', null,
  'a repeated weekday is refused'
);
select throws_ok(
  $$insert into private.workspace_tutoring_learner_preferences (ws_id, user_id, available_weekdays)
    values ('00000000-0000-4000-8000-00000000e111', '00000000-0000-4000-8000-00000000e132', array[1, null]::smallint[])$$,
  '23514', null,
  'a null weekday is refused'
);
select throws_ok(
  $$insert into private.workspace_tutoring_learner_preferences (ws_id, user_id, campus_label)
    values ('00000000-0000-4000-8000-00000000e111', '00000000-0000-4000-8000-00000000e132', repeat('x', 81))$$,
  '23514', null,
  'a campus label over 80 characters is refused'
);
select throws_ok(
  $$insert into private.workspace_tutoring_learner_preferences (ws_id, user_id, campus_label)
    values ('00000000-0000-4000-8000-00000000e111', '00000000-0000-4000-8000-00000000e132', ' CS1')$$,
  '23514', null,
  'an untrimmed campus label is refused'
);
select throws_ok(
  $$insert into private.workspace_tutoring_learner_preferences (ws_id, user_id, campus_label)
    values ('00000000-0000-4000-8000-00000000e111', '00000000-0000-4000-8000-00000000e132', '')$$,
  '23514', null,
  'an empty campus label is refused'
);
select throws_ok(
  $$insert into private.workspace_tutoring_learner_preferences (ws_id, user_id, note)
    values ('00000000-0000-4000-8000-00000000e111', '00000000-0000-4000-8000-00000000e132', repeat('x', 501))$$,
  '23514', null,
  'a note over 500 characters is refused'
);

insert into private.workspace_tutoring_learner_preferences (ws_id, user_id, campus_label)
values ('00000000-0000-4000-8000-00000000e112', '00000000-0000-4000-8000-00000000e133', 'B campus');

-- Exercise the authenticated policies. Production grants no client access;
-- this transaction grants it so the policy matrix itself is tested.
grant usage on schema private to authenticated;
grant select, insert, update, delete
  on private.workspace_tutoring_learner_preferences to authenticated;
grant execute on function private.tutoring_learner_weekdays_valid(smallint[])
  to authenticated;

create function pg_temp.act_as(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;

set local role authenticated;

-- Reader: view_user_groups only.
select pg_temp.act_as('00000000-0000-4000-8000-00000000e102');
select is(
  (select count(*) from private.workspace_tutoring_learner_preferences),
  1::bigint, 'a reader sees their workspace preferences only'
);
select throws_ok(
  $$insert into private.workspace_tutoring_learner_preferences (ws_id, user_id)
    values ('00000000-0000-4000-8000-00000000e111', '00000000-0000-4000-8000-00000000e132')$$,
  '42501', null, 'a reader cannot insert preferences'
);
update private.workspace_tutoring_learner_preferences set note = 'reader edit';
delete from private.workspace_tutoring_learner_preferences;

-- Outsider: workspace member without permissions.
select pg_temp.act_as('00000000-0000-4000-8000-00000000e104');
select is(
  (select count(*) from private.workspace_tutoring_learner_preferences),
  0::bigint, 'an outsider sees no preferences'
);
select throws_ok(
  $$insert into private.workspace_tutoring_learner_preferences (ws_id, user_id)
    values ('00000000-0000-4000-8000-00000000e111', '00000000-0000-4000-8000-00000000e132')$$,
  '42501', null, 'an outsider cannot insert preferences'
);
update private.workspace_tutoring_learner_preferences set note = 'outsider edit';

-- Another workspace's owner sees only their own workspace.
select pg_temp.act_as('00000000-0000-4000-8000-00000000e105');
select is(
  (select array_agg(campus_label) from private.workspace_tutoring_learner_preferences),
  array['B campus'], 'another workspace sees only its own preferences'
);
select throws_ok(
  $$insert into private.workspace_tutoring_learner_preferences (ws_id, user_id)
    values ('00000000-0000-4000-8000-00000000e111', '00000000-0000-4000-8000-00000000e132')$$,
  '42501', null, 'another workspace cannot insert into workspace A'
);
update private.workspace_tutoring_learner_preferences set note = 'cross edit'
where ws_id = '00000000-0000-4000-8000-00000000e111';

-- Writer: update_user_groups_scores.
select pg_temp.act_as('00000000-0000-4000-8000-00000000e103');
select lives_ok(
  $$insert into private.workspace_tutoring_learner_preferences
      (ws_id, user_id, available_weekdays)
    values ('00000000-0000-4000-8000-00000000e111', '00000000-0000-4000-8000-00000000e132', '{0,6}')$$,
  'a writer can insert preferences'
);
select is(
  (select note from private.workspace_tutoring_learner_preferences
    where user_id = '00000000-0000-4000-8000-00000000e131'),
  'Tutored at CS2',
  'reader, outsider and cross-workspace updates and deletes changed nothing'
);
select lives_ok(
  $$update private.workspace_tutoring_learner_preferences set campus_label = 'CS1'
    where user_id = '00000000-0000-4000-8000-00000000e131'$$,
  'a writer can update preferences'
);
select lives_ok(
  $$delete from private.workspace_tutoring_learner_preferences
    where user_id = '00000000-0000-4000-8000-00000000e132'$$,
  'a writer can delete preferences'
);
select is(
  (select count(*) from private.workspace_tutoring_learner_preferences),
  1::bigint, 'a writer sees only workspace A preferences'
);
select throws_ok(
  $$insert into private.workspace_tutoring_learner_preferences (ws_id, user_id)
    values ('00000000-0000-4000-8000-00000000e112', '00000000-0000-4000-8000-00000000e133')$$,
  '42501', null, 'a writer cannot write into another workspace'
);

reset role;
select is(
  (select campus_label from private.workspace_tutoring_learner_preferences
    where user_id = '00000000-0000-4000-8000-00000000e131'),
  'CS1', 'the writer update persisted'
);

select * from finish();

rollback;
