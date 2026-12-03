-- A meeting AI credit cap binds to the payer it was set for: a cap raised for
-- one payer never applies to spend billed to another, rows with no recorded
-- payer are ignored, "default" clears any payer's row, and the write and
-- state functions stay service_role only.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(14);

insert into public.users (id, display_name) values
  ('57000000-0000-4000-8000-000000000001', 'Payer-bound cap host')
on conflict (id) do nothing;
insert into public.workspaces (id, name, creator_id, personal) values
  ('00000000-0000-0000-0000-000000000000', 'Tuturuuu', '57000000-0000-4000-8000-000000000001', false),
  ('57000000-0000-4000-8000-0000000000a0', 'Customer', '57000000-0000-4000-8000-000000000001', false),
  ('57000000-0000-4000-8000-0000000000a1', 'Other payer', '57000000-0000-4000-8000-000000000001', false)
on conflict (id) do nothing;
insert into public.workspace_meetings (id, ws_id, creator_id, name, time, is_event_room) values
  ('57000000-0000-4000-8000-0000000000c1', '57000000-0000-4000-8000-0000000000a0',
   '57000000-0000-4000-8000-000000000001', 'Payer switch call', now(), false);

create function pg_temp.state(p_ws uuid)
returns table (cap numeric, mode text)
language sql as $$
  select s.cap, s.mode
    from private.meet_ai_credit_cap_state('57000000-0000-4000-8000-0000000000c1', p_ws) s
$$;

-- A cap raised while the customer workspace pays.
select lives_ok($$select private.set_meet_ai_credit_cap('57000000-0000-4000-8000-0000000000c1',
  '57000000-0000-4000-8000-0000000000a0', 'custom', 1000000, '57000000-0000-4000-8000-000000000001')$$,
  'a host raises the cap while the customer workspace pays');
select is((select payer_ws_id from private.meet_ai_credit_caps
            where meeting_id = '57000000-0000-4000-8000-0000000000c1'),
  '57000000-0000-4000-8000-0000000000a0'::uuid, 'the cap row records its payer');
select ok((select cap = 1000000 and mode = 'custom'
            from pg_temp.state('57000000-0000-4000-8000-0000000000a0')),
  'the raised cap applies to its own payer');
select is((select row(cap, mode)::text from pg_temp.state('00000000-0000-0000-0000-000000000000')),
  row(50000::numeric, 'default')::text,
  'after a switch to root, the default cap applies instead of the raised one');
select ok(not private.meet_ai_credit_cap_admits('57000000-0000-4000-8000-0000000000c1',
  '00000000-0000-0000-0000-000000000000', 50001),
  'root-billed spend is admitted only under the default cap');
select ok(private.meet_ai_credit_cap_admits('57000000-0000-4000-8000-0000000000c1',
  '57000000-0000-4000-8000-0000000000a0', 50001),
  'spend billed to the cap''s own payer keeps the raised cap');
select is((select row(cap, mode)::text from pg_temp.state('57000000-0000-4000-8000-0000000000a1')),
  row(null::numeric, 'default')::text,
  'another uncapped payer follows its own default rule');

-- An "off" set for one payer does not uncap another.
select lives_ok($$select private.set_meet_ai_credit_cap('57000000-0000-4000-8000-0000000000c1',
  '57000000-0000-4000-8000-0000000000a0', 'off', null, '57000000-0000-4000-8000-000000000001')$$,
  'a host turns the cap off for the customer payer');
select is((select row(cap, mode)::text from pg_temp.state('00000000-0000-0000-0000-000000000000')),
  row(50000::numeric, 'default')::text, 'the off cap never reaches root-billed spend');

-- Rows written without a payer are ignored.
update private.meet_ai_credit_caps set cap = 1000000, payer_ws_id = null
 where meeting_id = '57000000-0000-4000-8000-0000000000c1';
select is((select row(cap, mode)::text from pg_temp.state('57000000-0000-4000-8000-0000000000a0')),
  row(null::numeric, 'default')::text, 'a cap with no recorded payer is ignored');

select throws_ok($$select private.set_meet_ai_credit_cap('57000000-0000-4000-8000-0000000000c1',
  null, 'custom', 20000, '57000000-0000-4000-8000-000000000001')$$,
  '22023', 'Payer required', 'a custom cap needs the payer it applies to');
select lives_ok($$select private.set_meet_ai_credit_cap('57000000-0000-4000-8000-0000000000c1',
  null, 'default', null, '57000000-0000-4000-8000-000000000001')$$,
  'returning to the default needs no payer');
select is((select count(*) from private.meet_ai_credit_caps
            where meeting_id = '57000000-0000-4000-8000-0000000000c1'), 0::bigint,
  'the default clears the row whatever payer it carried');

select ok(
  not has_function_privilege('anon', 'private.set_meet_ai_credit_cap(uuid,uuid,text,numeric,uuid)', 'execute')
  and not has_function_privilege('authenticated', 'private.set_meet_ai_credit_cap(uuid,uuid,text,numeric,uuid)', 'execute')
  and not has_function_privilege('anon', 'private.meet_ai_credit_cap_state(uuid,uuid)', 'execute')
  and not has_function_privilege('authenticated', 'private.meet_ai_credit_cap_state(uuid,uuid)', 'execute')
  and has_function_privilege('service_role', 'private.set_meet_ai_credit_cap(uuid,uuid,text,numeric,uuid)', 'execute')
  and has_function_privilege('service_role', 'private.meet_ai_credit_cap_state(uuid,uuid)', 'execute')
  and not exists (
    select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
     where p.oid in ('private.set_meet_ai_credit_cap(uuid,uuid,text,numeric,uuid)'::regprocedure,
                     'private.meet_ai_credit_cap_state(uuid,uuid)'::regprocedure)
       and a.grantee = 0 and a.privilege_type = 'EXECUTE'),
  'the cap write and state functions stay service_role only');

select * from finish();
rollback;
