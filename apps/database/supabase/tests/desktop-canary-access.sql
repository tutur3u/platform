-- Who may use Canary: the team, invited people who said yes, and nobody else.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(95);

create function pg_temp.person(n int) returns uuid language sql as
$$ select ('00000000-0000-4000-8000-0000000cab' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.entry(n int) returns uuid language sql as
$$ select ('00000000-0000-4000-8000-0000000cac' || lpad(n::text, 2, '0'))::uuid $$;

insert into auth.users (id, email, email_confirmed_at)
select pg_temp.person(n), mail, sure from (values
  (1, 'canary-root@tuturuuu.com', now()),
  (2, 'canary-team@tuturuuu.com', now()),
  (3, 'canary-unsure@tuturuuu.com', null),
  (4, 'canary-guest@example.test', now()),
  (5, 'canary-other@example.test', now()),
  (6, 'canary-sub@xwf.tuturuuu.com', now()),
  (7, 'canary-fake@tuturuuu.com.example.test', now()),
  (8, 'canary-late@example.test', null),
  (9, 'canary-member@tuturuuu.com', now()),
  (10, 'canary-creator@tuturuuu.com', now())
) as people (n, mail, sure);
insert into public.users (id) select pg_temp.person(n) from generate_series(1, 10) n
on conflict do nothing;
insert into public.workspaces (id, name, creator_id, personal)
values ('00000000-0000-0000-0000-000000000000', 'Root', pg_temp.person(10), false)
on conflict (id) do update set creator_id = excluded.creator_id;
insert into public.workspace_members (ws_id, user_id, type)
select '00000000-0000-0000-0000-000000000000', pg_temp.person(n), 'MEMBER'
from unnest(array[1, 9]) n on conflict do nothing;
insert into public.workspace_roles (id, ws_id, name)
values (pg_temp.entry(99), '00000000-0000-0000-0000-000000000000', 'Canary test');
insert into public.workspace_role_permissions (role_id, ws_id, permission, enabled)
values (pg_temp.entry(99), '00000000-0000-0000-0000-000000000000', 'admin', true);
insert into public.workspace_role_members (role_id, user_id)
values (pg_temp.entry(99), pg_temp.person(1));

create function pg_temp.may(n int) returns boolean language sql as
$$ select private.canary_access(pg_temp.person(n)) $$;
create function pg_temp.invite(n int, mail text, days int default 60, actor int default 1)
returns jsonb language sql as $$
  select private.canary_invite(pg_temp.person(actor), pg_temp.entry(n), mail,
    date_trunc('day', now()) + make_interval(days => days)) $$;
create function pg_temp.state(n int) returns text language sql as $$
  select item->>'state' from jsonb_array_elements(
    private.canary_list(pg_temp.person(1))->'items') item
  where item->>'id' = pg_temp.entry(n)::text $$;

-- The team.
select is(pg_temp.may(2), true, 'a confirmed team address may');
select is(pg_temp.may(3), false, 'an unconfirmed team address may not');
select is(pg_temp.may(6), false, 'a subdomain is not the team');
select is(pg_temp.may(7), false, 'a longer domain is not the team');
select is(pg_temp.may(4), false, 'an unrelated person may not');
update auth.users set email = 'canary-two@tuturuuu.com@example.test' where id = pg_temp.person(7);
select is(pg_temp.may(7), false, 'the team domain in the middle is not the team');
select is(pg_temp.may(77), false, 'an unknown account may not');
select is(private.canary_access(null), false, 'nobody may not');
update auth.users set banned_until = now() + interval '1 day' where id = pg_temp.person(2);
select is(pg_temp.may(2), false, 'a banned account may not');
update auth.users set banned_until = now() - interval '1 day' where id = pg_temp.person(2);
select is(pg_temp.may(2), true, 'a ban that ran out is over');

-- Blocking one address of the team.
select lives_ok($$ select private.canary_block(pg_temp.person(1), pg_temp.entry(50), 'Canary-Team@tuturuuu.com') $$, 'a team address is blocked');
select is(pg_temp.may(2), false, 'the blocked account may not');
select is(pg_temp.may(9), true, 'others of the team still may');
select is(jsonb_array_length(private.canary_list(pg_temp.person(1))->'blocks'), 1, 'the list shows the block');
select throws_ok($$ select private.canary_block(pg_temp.person(1), pg_temp.entry(51), 'canary-guest@example.test') $$, '23514', null, 'only team addresses are blocked');
select lives_ok($$ select private.canary_block(pg_temp.person(1), pg_temp.entry(52), 'canary-team@tuturuuu.com') $$, 'blocking it a second time changes nothing');
select is(jsonb_array_length(private.canary_list(pg_temp.person(1))->'blocks'), 1, 'the list still shows one block');
select private.canary_unblock(pg_temp.person(1), pg_temp.entry(50));
select is(pg_temp.may(2), true, 'access is back when the block is lifted');
select private.canary_block(pg_temp.person(1), pg_temp.entry(50), 'canary-team@tuturuuu.com');
select throws_ok($$ select private.canary_block(pg_temp.person(1), pg_temp.entry(52), 'canary-team@tuturuuu.com') $$, '23505', 'CANARY_ID_USED', 'the ID of the second block is used');
select is(pg_temp.may(2), true, 'a late repeat of either block changes nothing');

-- Inviting, and saying yes.
select is(pg_temp.invite(1, ' Canary-Guest@Example.test ')->>'state', 'invited', 'an invitation waits for the person');
select is(pg_temp.may(4), false, 'an invitation alone gives nothing');
select is(pg_temp.invite(1, 'canary-guest@example.test')->>'id', pg_temp.entry(1)::text, 'the same request again returns the same invitation');
select throws_ok($$ select pg_temp.invite(1, 'canary-guest@example.test', 61) $$, '23505', 'CANARY_ID_USED', 'the same ID with another end is refused');
select throws_ok($$ select pg_temp.invite(2, 'canary-guest@example.test') $$, '23505', 'CANARY_ALREADY_INVITED', 'one open invitation for each address');
select is(private.canary_my_invitation(pg_temp.person(5)), null, 'nobody else sees the invitation');
select is(private.canary_accept(pg_temp.person(5), pg_temp.entry(1)), false, 'nobody else can accept it');
select is(private.canary_my_invitation(pg_temp.person(4))->>'accepted', 'false', 'the person sees it');
select is(private.canary_accept(pg_temp.person(4), pg_temp.entry(1)), true, 'the person says yes');
select is(private.canary_accept(pg_temp.person(4), pg_temp.entry(1)), true, 'saying yes twice is the same');
select is(pg_temp.may(4), true, 'now the person may');
select is(pg_temp.may(5), false, 'an unrelated person still may not');
select is(pg_temp.state(1), 'active', 'the list says active');

-- The address decides at every request.
update auth.users set email = 'canary-moved@example.test' where id = pg_temp.person(4);
select is(pg_temp.may(4), false, 'another address ends it');
update auth.users set email = 'canary-guest@example.test', email_confirmed_at = null where id = pg_temp.person(4);
select is(pg_temp.may(4), false, 'an unconfirmed address ends it');
update auth.users set email_confirmed_at = now() where id = pg_temp.person(4);
update auth.users set email = 'canary-gone@example.test' where id = pg_temp.person(5);

-- Ending it, and a newer invitation.
select is(private.canary_end(pg_temp.person(1), pg_temp.entry(1))->>'state', 'ended', 'an administrator ends it');
select is(pg_temp.may(4), false, 'access is gone at the next request');
select is(private.canary_accept(pg_temp.person(4), pg_temp.entry(1)), false, 'an ended invitation can not be accepted');
select pg_temp.invite(2, 'canary-guest@example.test');
select private.canary_accept(pg_temp.person(4), pg_temp.entry(2));
select private.canary_end(pg_temp.person(1), pg_temp.entry(1));
select is(pg_temp.may(4), true, 'a late repeat of the old ending leaves the new invitation');
select private.canary_leave(pg_temp.person(5), pg_temp.entry(2));
select is(pg_temp.may(4), true, 'nobody else can give it back');
select private.canary_leave(pg_temp.person(4), pg_temp.entry(2));
select is(pg_temp.may(4), false, 'the person gives it back');
select is((select count(*)::int from private.canary_invitations where id = pg_temp.entry(2)), 0, 'and the address is gone with it');
select lives_ok($$ select private.canary_leave(pg_temp.person(4), pg_temp.entry(2)) $$, 'giving it back twice is the same');
select throws_ok($$ select pg_temp.invite(2, 'canary-guest@example.test') $$, '23505', 'CANARY_ID_USED', 'a late repeat of the invitation does not bring the address back');
select is(pg_temp.state(2), null, 'the list no longer shows it');
select is(private.canary_end(pg_temp.person(1), pg_temp.entry(2)), null, 'there is nothing left to end');

-- Declining, and being deleted on request.
select pg_temp.invite(7, 'canary-guest@example.test');
select private.canary_leave(pg_temp.person(5), pg_temp.entry(7));
select is(pg_temp.state(7), 'invited', 'nobody else can decline');
select private.canary_leave(pg_temp.person(4), pg_temp.entry(7));
select is(private.canary_my_invitation(pg_temp.person(4)), null, 'the person declines');
select is(private.canary_accept(pg_temp.person(4), pg_temp.entry(7)), false, 'and can not accept it any more');
select pg_temp.invite(8, 'canary-guest@example.test');
select private.canary_accept(pg_temp.person(4), pg_temp.entry(8));
select throws_ok($$ select private.canary_forget(pg_temp.person(9), pg_temp.entry(8)) $$, '42501', 'CANARY_NOT_ALLOWED', 'a member without the right can not delete it');
select private.canary_forget(pg_temp.person(1), pg_temp.entry(8));
select is(pg_temp.may(4), false, 'deleting it ends access');
select lives_ok($$ select private.canary_forget(pg_temp.person(1), pg_temp.entry(8)) $$, 'deleting twice is the same');
select throws_ok($$ select pg_temp.invite(8, 'canary-guest@example.test') $$, '23505', 'CANARY_ID_USED', 'a late repeat does not undo the deletion');
select is((select count(*)::int from private.canary_invitations where id in (pg_temp.entry(7), pg_temp.entry(8))), 0, 'no address is left of either');
select is(pg_temp.invite(9, 'canary-guest@example.test')->>'state', 'invited', 'the person can be invited again');

-- The limits, to the day.
select throws_ok($$ select pg_temp.invite(3, 'canary-late@example.test', 367) $$, '23514', null, 'a year at most');
select throws_ok($$ select pg_temp.invite(3, 'canary-late@example.test', -1) $$, '23514', null, 'never in the past');
select throws_ok($$ select pg_temp.invite(3, 'someone@tuturuuu.com') $$, '23514', null, 'the team needs no invitation');
select pg_temp.invite(3, 'canary-late@example.test');
select is(private.canary_accept(pg_temp.person(8), pg_temp.entry(3)), false, 'an unconfirmed address can not accept');
update auth.users set email_confirmed_at = now() where id = pg_temp.person(8);
update private.canary_invitations set invited_at = now() - interval '30 days', open_until = now() where id = pg_temp.entry(3);
select is(private.canary_accept(pg_temp.person(8), pg_temp.entry(3)), false, 'after thirty days it is too late');
select is(pg_temp.invite(4, 'canary-late@example.test')->>'state', 'invited', 'and there is room for a new one');

select private.canary_end(pg_temp.person(1), pg_temp.entry(4));
select is(private.canary_accept(pg_temp.person(8), pg_temp.entry(4)), false, 'one withdrawn before the answer can not be accepted');
select pg_temp.invite(6, 'canary-late@example.test');
select private.canary_accept(pg_temp.person(8), pg_temp.entry(6));
select is(pg_temp.may(8), true, 'the next one can');
update private.canary_invitations set invited_at = now() - interval '61 days', accepted_at = now() - interval '60 days', ends_at = now(), open_until = now() where id = pg_temp.entry(6);
select is(pg_temp.may(8), false, 'the last day ends it without anybody doing anything');
update private.canary_invitations set ends_at = now() + interval '9 days', open_until = now() + interval '9 days' where id = pg_temp.entry(6);

-- Only a root administrator, and right now.
select throws_ok($$ select pg_temp.invite(5, 'canary-other2@example.test', 60, 9) $$, '42501', 'CANARY_NOT_ALLOWED', 'a member without the right can not invite');
select lives_ok($$ select private.canary_end(pg_temp.person(1), pg_temp.entry(77)) $$, 'the role is enough for a change');
update public.workspace_role_permissions set enabled = false where role_id = pg_temp.entry(99);
select throws_ok($$ select private.canary_list(pg_temp.person(1)) $$, '42501', 'CANARY_NOT_ALLOWED', 'the right is read again each time');
select throws_ok($$ select private.canary_end(pg_temp.person(1), pg_temp.entry(77)) $$, '42501', 'CANARY_NOT_ALLOWED', 'and for each change');
update public.workspaces set creator_id = pg_temp.person(5) where id = '00000000-0000-0000-0000-000000000000';
select lives_ok($$ select private.canary_end(pg_temp.person(5), pg_temp.entry(77)) $$, 'a new creator is made a member and may');
delete from public.workspace_members where ws_id = '00000000-0000-0000-0000-000000000000' and user_id = pg_temp.person(5);
select throws_ok($$ select private.canary_list(pg_temp.person(5)) $$, '42501', 'CANARY_NOT_ALLOWED', 'a creator who is no member may not look');
select throws_ok($$ select private.canary_end(pg_temp.person(5), pg_temp.entry(77)) $$, '42501', 'CANARY_NOT_ALLOWED', 'nor change anything');
update public.workspaces set creator_id = pg_temp.person(1) where id = '00000000-0000-0000-0000-000000000000';
select lives_ok($$ select private.canary_end(pg_temp.person(1), pg_temp.entry(77)) $$, 'a creator who is a member may');
update public.workspaces set creator_id = pg_temp.person(10) where id = '00000000-0000-0000-0000-000000000000';
update public.workspace_role_permissions set enabled = true where role_id = pg_temp.entry(99);

select is((select array_agg(proname::text order by proname) from pg_proc where pronamespace = 'private'::regnamespace and provolatile = 's' and proname in ('canary_list', 'canary_is_manager', 'canary_access')), array['canary_access', 'canary_is_manager', 'canary_list'], 'the right and what it opens are read at one moment');

-- What is due goes, with the account or in time.
update private.canary_invitations set invited_at = now() - interval '200 days', ends_at = now() - interval '80 days', open_until = now() - interval '80 days', ended_at = now() - interval '80 days' where id = pg_temp.entry(3);
update private.canary_invitations set invited_at = now() - interval '200 days', ended_at = now() - interval '79 days' where id = pg_temp.entry(1);
insert into private.canary_blocks (id, email, blocked_at, lifted_at) values
  (pg_temp.entry(22), 'canary-old2@tuturuuu.com', now() - interval '200 days', now() - interval '80 days'),
  (pg_temp.entry(21), 'canary-old1@tuturuuu.com', now() - interval '200 days', now() - interval '86 days'),
  (pg_temp.entry(25), 'canary-old7@tuturuuu.com', now() - interval '200 days', now() - interval '81 days'),
  (pg_temp.entry(23), 'canary-old3@tuturuuu.com', now() - interval '200 days', now() - interval '79 days'),
  (pg_temp.entry(24), 'canary-old4@tuturuuu.com', now() - interval '200 days', null);
insert into private.canary_invitations (id, email, invited_at, ends_at, open_until, ended_at) values
  (pg_temp.entry(31), 'canary-old5@example.test', now() - interval '200 days', now() - interval '86 days', now() - interval '86 days', null);
insert into private.canary_invitations (id, email, invited_at, ends_at, open_until, ended_at) values
  (pg_temp.entry(32), 'canary-old6@example.test', now() - interval '200 days', now() + interval '100 days', now() + interval '100 days', now() - interval '85 days');
select is(private.canary_cleanup(1), '{"invitations": 1, "blocks": 1, "late": 1}'::jsonb, 'one run deletes no more than it may and counts what is late');
select is((select array_agg(id order by id) from private.canary_blocks where id in (pg_temp.entry(21), pg_temp.entry(22), pg_temp.entry(25))), array[pg_temp.entry(22), pg_temp.entry(25)], 'the oldest block goes first');
select is((select array_agg(id order by id) from private.canary_invitations where id in (pg_temp.entry(3), pg_temp.entry(31), pg_temp.entry(32))), array[pg_temp.entry(3), pg_temp.entry(32)], 'the oldest invitation goes first');
select is(private.canary_cleanup(1000), '{"invitations": 2, "blocks": 2, "late": 0}'::jsonb, 'then the rest of what is due');
select is((select count(*)::int from private.canary_blocks where id in (pg_temp.entry(23), pg_temp.entry(24))), 2, 'a block that still counts stays');
select is((select count(*)::int from private.canary_invitations where id = pg_temp.entry(1)), 1, 'an invitation that ended 79 days ago stays');
select is((select count(*)::int from private.canary_invitations where id in (pg_temp.entry(3), pg_temp.entry(31), pg_temp.entry(32))), 0, 'nothing is left of the others');
select throws_ok($$ select pg_temp.invite(4, 'canary-again@example.test') $$, '23505', 'CANARY_ID_USED', 'a used ID takes no other address');
update private.canary_invitations set invited_at = now() - interval '200 days', ended_at = now() - interval '80 days' where id = pg_temp.entry(4);
update private.canary_blocks set blocked_at = now() - interval '200 days', lifted_at = now() - interval '80 days' where id = pg_temp.entry(50);
select is(private.canary_cleanup(1000), '{"invitations": 1, "blocks": 1, "late": 0}'::jsonb, 'an invitation and a block made by request go too');
select throws_ok($$ select pg_temp.invite(4, 'canary-late@example.test') $$, '23505', 'CANARY_ID_USED', 'a repeat after the cleanup does not bring the address back');
select throws_ok($$ select private.canary_block(pg_temp.person(1), pg_temp.entry(50), 'canary-team@tuturuuu.com') $$, '23505', 'CANARY_ID_USED', 'a repeat after the cleanup does not block again');
select is((select array_agg(attname::text) from pg_attribute where attrelid = 'private.canary_used_ids'::regclass and attnum > 0), array['id'], 'all that stays is the ID');
select throws_ok($$ select private.canary_cleanup(null) $$, '22023', 'CANARY_INVALID', 'a run needs a limit');
delete from auth.users where id = pg_temp.person(8);
select is((select count(*)::int from private.canary_invitations where id = pg_temp.entry(6)), 0, 'deleting the account deletes its invitation');
select throws_ok($$ select pg_temp.invite(6, 'canary-late@example.test') $$, '23505', 'CANARY_ID_USED', 'a late repeat does not bring a deleted account back');
select is((select count(*)::int from private.canary_invitations where email = 'canary-late@example.test' and ended_at is null), 0, 'no open invitation is left for it');

-- Rights in the database.
select is(
  (select array_agg(distinct acl.grantee::regrole::text)
    from pg_proc p cross join lateral aclexplode(p.proacl) acl
    where p.pronamespace = 'private'::regnamespace and p.proname like 'canary\_%'
      and acl.grantee <> p.proowner),
  array['service_role'], 'only the servers call the functions');
select is(
  (select array_agg(p.oid::regprocedure::text order by p.oid::regprocedure::text collate "C")
    from pg_proc p where p.pronamespace = 'private'::regnamespace
      and p.proname like 'canary\_%' and has_function_privilege('service_role', p.oid, 'execute')),
  array[
    'private.canary_accept(uuid,uuid)',
    'private.canary_access(uuid)',
    'private.canary_block(uuid,uuid,text)',
    'private.canary_cleanup(integer)',
    'private.canary_end(uuid,uuid)',
    'private.canary_forget(uuid,uuid)',
    'private.canary_invite(uuid,uuid,text,timestamp with time zone)',
    'private.canary_leave(uuid,uuid)',
    'private.canary_list(uuid,timestamp with time zone,uuid)',
    'private.canary_my_invitation(uuid)',
    'private.canary_unblock(uuid,uuid)'
  ], 'exactly these are open to the servers, and the inner ones are not');
create function pg_temp.ask(who text) returns boolean language plpgsql as $$
declare v boolean;
begin
  execute format('set local role %I', who);
  select private.canary_access('00000000-0000-4000-8000-0000000cab02') into v;
  reset role;
  return v;
end $$;
select is(pg_temp.ask('service_role'), true, 'the servers can ask');
select throws_ok($$ select pg_temp.ask('authenticated') $$, '42501', null, 'a signed-in client can not');
select throws_ok($$ select pg_temp.ask('anon') $$, '42501', null, 'a signed-out client can not');
select is(
  (select count(*)::int from unnest(array['canary_used_ids', 'canary_invitations', 'canary_blocks']) t,
    unnest(array['anon', 'authenticated', 'service_role']) r
    where has_table_privilege(r, 'private.' || t, 'select, insert, update, delete')),
  0, 'nobody reads or writes the tables directly');

select * from finish();
rollback;
