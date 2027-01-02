-- The member limit of the Free plan, on a disposable database: the race needs
-- committed rows and a second session.
\ir helpers/local-dblink.inc
set search_path = public, extensions;
select plan(32);

create function pg_temp.id(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.full_members(n integer) returns integer language sql as $$
  select count(*)::integer from public.workspace_members
  where ws_id = pg_temp.id(n) and type = 'MEMBER'
$$;
create function pg_temp.refused(statement text, description text) returns text
language sql as $$
  select throws_ok(statement, 'P0001', 'FREE_MEMBER_LIMIT_REACHED', description)
$$;
create function pg_temp.join_directly(ws integer, account integer, kind text default 'MEMBER')
returns text language sql as $$
  select format('insert into public.workspace_members (ws_id, user_id, type) values (%L, %L, %L)',
    pg_temp.id(ws), pg_temp.id(account), kind)
$$;
create function pg_temp.accept_invitation(ws integer, account integer, kind text default 'MEMBER')
returns text language sql as $$
  select format('select private.finalize_workspace_invitation_membership_v2(%L, %L, %L)',
    pg_temp.id(ws), pg_temp.id(account), kind)
$$;

-- Accounts 1 to 200; 1 creates every workspace.
insert into public.users (id)
select pg_temp.id(n) from generate_series(1, 200) n on conflict do nothing;
insert into public.workspaces (id, name, personal, creator_id)
select pg_temp.id(n), 'Free member limit ' || n, false, pg_temp.id(1)
from generate_series(9001, 9006) n;
insert into public.workspace_members (ws_id, user_id)
select pg_temp.id(w), pg_temp.id(1) from generate_series(9001, 9006) w
on conflict do nothing;
-- 9001 has 49 members, 9002 has 55 and a guest, the others 50.
insert into public.workspace_members (ws_id, user_id)
select pg_temp.id(9001), pg_temp.id(n) from generate_series(2, 49) n;
insert into public.workspace_members (ws_id, user_id)
select pg_temp.id(9002), pg_temp.id(n) from generate_series(2, 55) n;
insert into public.workspace_members (ws_id, user_id)
select pg_temp.id(w), pg_temp.id(n)
from generate_series(9003, 9006) w, generate_series(2, 50) n;
insert into public.workspace_members (ws_id, user_id, type)
values (pg_temp.id(9002), pg_temp.id(190), 'GUEST');

select is((select enabled from private.free_member_limit), false,
  'the limit is installed switched off');
select is((select max_members from private.free_member_limit), 50,
  'the limit is 50 members');
select lives_ok(pg_temp.join_directly(9002, 191), 'switched off, nobody is refused');
select is_empty(format('select * from private.get_free_member_places(%L)', pg_temp.id(9002)),
  'switched off, the server reports no limit');

update private.free_member_limit set enabled = true;

select is(pg_temp.full_members(9002), 56, 'a workspace above the limit keeps everybody');
select pg_temp.refused(pg_temp.join_directly(9002, 101), 'above the limit: nobody new by link');
select pg_temp.refused(pg_temp.accept_invitation(9002, 101), 'above the limit: no invitation accepted');
select lives_ok(format('update public.workspace_members set type = %L where ws_id = %L and user_id = %L',
  'MEMBER', pg_temp.id(9002), pg_temp.id(2)), 'a member above the limit can still be saved');
select lives_ok(pg_temp.accept_invitation(9002, 2), 'a member may accept another invitation');
select throws_ok(pg_temp.join_directly(9002, 2), '23505', null,
  'joining again stays a duplicate, not a full workspace');
select lives_ok(pg_temp.join_directly(9002, 102, 'GUEST'), 'a guest may join by link');
select lives_ok(pg_temp.accept_invitation(9002, 103, 'GUEST'), 'a guest may accept an invitation');
select pg_temp.refused(pg_temp.accept_invitation(9002, 190), 'a guest needs a place to become a member');
select pg_temp.refused(format('update public.workspace_members set type = %L where ws_id = %L and user_id = %L',
  'MEMBER', pg_temp.id(9002), pg_temp.id(190)), 'also when the row is changed directly');

select pg_temp.refused(format(
  'insert into public.workspace_members (ws_id, user_id) values (%L, %L), (%L, %L)',
  pg_temp.id(9001), pg_temp.id(104), pg_temp.id(9001), pg_temp.id(105)),
  'two people in one statement do not share the last place');
select is(pg_temp.full_members(9001), 49, 'and neither of them joined');

-- Two people at the same moment for the 50th place.
create function public.fixture_second_join(p_statement text) returns text
language plpgsql as $$
begin
  execute p_statement;
  return 'joined';
exception when others then
  return sqlstate || ':' || sqlerrm;
end;
$$;
create function pg_temp.wait_for_lock() returns boolean language plpgsql as $$
declare
  v_until timestamptz := clock_timestamp() + interval '5 seconds';
begin
  while clock_timestamp() < v_until loop
    perform pg_stat_clear_snapshot();
    if exists (
      select 1 from pg_locks
      where locktype = 'advisory' and not granted
    ) then return true; end if;
    perform pg_sleep(0.02);
  end loop;
  return false;
end;
$$;
select dblink_connect('first', pg_temp.fixture_dblink_connstr());
select dblink_connect('second', pg_temp.fixture_dblink_connstr());
select dblink_exec('first', 'begin');
select is((select result from dblink('first',
  format('select public.fixture_second_join(%L)', pg_temp.join_directly(9001, 106))) as r(result text)),
  'joined', 'the first person joins by link and has not finished');
select dblink_send_query('second',
  format('select public.fixture_second_join(%L)', pg_temp.accept_invitation(9001, 107)));
select ok(pg_temp.wait_for_lock(), 'the second person, accepting an invitation, waits');
select dblink_exec('first', 'commit');
select is((select result from dblink_get_result('second') as r(result text)),
  'P0001:FREE_MEMBER_LIMIT_REACHED', 'and finds the workspace full');
select is(pg_temp.full_members(9001), 50, 'exactly 50 members');
select * from dblink_get_result('second') as r(result text);

-- The first person gives up: the place goes to the second one.
delete from public.workspace_members where ws_id = pg_temp.id(9001) and user_id = pg_temp.id(106);
select dblink_exec('first', 'begin');
select result from dblink('first',
  format('select public.fixture_second_join(%L)', pg_temp.accept_invitation(9001, 108))) as r(result text);
select dblink_send_query('second',
  format('select public.fixture_second_join(%L)', pg_temp.join_directly(9001, 109)));
select ok(pg_temp.wait_for_lock(), 'the other way round the second person waits too');
select dblink_exec('first', 'rollback');
select is((select result from dblink_get_result('second') as r(result text)),
  'joined', 'and gets the place the first person gave up');
select dblink_disconnect('first');
select dblink_disconnect('second');
drop function public.fixture_second_join(text);

-- Plans. 9003: a late payment next to a newer free subscription.
insert into private.workspace_subscription_products (id, tier, pricing_model, price, archived)
values (pg_temp.id(9101), 'PLUS', 'fixed', 900, false), (pg_temp.id(9102), 'FREE', 'free', 0, false);
insert into public.workspace_subscriptions (ws_id, polar_subscription_id, product_id, status, created_at)
values (pg_temp.id(9003), 'free-limit-paid', pg_temp.id(9101), 'past_due', now() - interval '1 day'),
  (pg_temp.id(9003), 'free-limit-free', pg_temp.id(9102), 'active', now());
select lives_ok(pg_temp.join_directly(9003, 110), 'a paid plan has no such limit');
update public.workspace_subscriptions set status = 'canceled' where polar_subscription_id = 'free-limit-paid';
select pg_temp.refused(pg_temp.join_directly(9003, 111), 'back on Free, nobody new joins');
select is(pg_temp.full_members(9003), 51, 'and everybody stays');

-- 9004: an exception. 9005: a new owner.
select pg_temp.refused(pg_temp.join_directly(9004, 112), 'full without an exception');
insert into private.free_member_limit_exceptions (ws_id) values (pg_temp.id(9004));
select lives_ok(pg_temp.join_directly(9004, 112), 'an exception has no limit');
select lives_ok(format('update public.workspaces set creator_id = %L where id = %L',
  pg_temp.id(113), pg_temp.id(9005)), 'ownership may pass to somebody new');

-- What the server reads.
insert into public.workspace_invites (ws_id, user_id, type)
values (pg_temp.id(9006), pg_temp.id(114), 'MEMBER'), (pg_temp.id(9006), pg_temp.id(115), 'GUEST');
insert into public.workspace_email_invites (ws_id, email, type)
values (pg_temp.id(9006), 'free-limit@example.invalid', 'MEMBER');
select results_eq(format('select * from private.get_free_member_places(%L)', pg_temp.id(9006)),
  'values (50, 50, 2)', 'the server sees limit, members and open invitations of members');
select ok(
  has_function_privilege('service_role', 'private.get_free_member_places(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'private.get_free_member_places(uuid)', 'execute')
  and not has_function_privilege('anon', 'private.get_free_member_places(uuid)', 'execute'),
  'only the server may ask');
select is((
  select count(*)::integer
  from unnest(array['private.free_member_limit', 'private.free_member_limit_exceptions']) t,
    unnest(array['anon', 'authenticated', 'service_role']) r
  where has_table_privilege(r, t, 'select, insert, update, delete')
), 0, 'no application role reads or changes the setting');
select is((
  select count(*)::integer
  from unnest(array[
    'private.enforce_free_member_limit()', 'private.free_member_places_used(uuid)',
    'private.free_member_limit_of(uuid)',
    'private.needs_free_member_place(uuid, uuid, public.workspace_member_type)'
  ]) f, unnest(array['anon', 'authenticated', 'service_role']) r
  where has_function_privilege(r, f, 'execute')
), 0, 'the inner functions are internal');
select * from finish();
