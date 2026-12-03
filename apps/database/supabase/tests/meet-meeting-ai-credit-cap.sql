-- Per-meeting AI credit cap: default rule, host modes and bounds, usage
-- counting (late commits included), admission at the boundary, retries, the
-- Live and Studio reservation wrappers, a Personal-workspace meeting, and
-- privileges.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(35);

insert into public.users (id, display_name) values
  ('55000000-0000-4000-8000-000000000001', 'Cap host'),
  ('55000000-0000-4000-8000-000000000002', 'Personal host')
on conflict (id) do nothing;
insert into public.workspaces (id, name, creator_id, personal) values
  ('00000000-0000-0000-0000-000000000000', 'Tuturuuu', '55000000-0000-4000-8000-000000000001', false),
  ('55000000-0000-4000-8000-0000000000a0', 'Customer', '55000000-0000-4000-8000-000000000001', false)
on conflict (id) do nothing;
-- A user may already have a Personal workspace from provisioning.
insert into public.workspaces (id, name, creator_id, personal)
select '55000000-0000-4000-8000-0000000000a1', 'Personal', '55000000-0000-4000-8000-000000000002', true
where not exists (select 1 from public.workspaces
  where creator_id = '55000000-0000-4000-8000-000000000002' and personal);
select id as personal_ws from public.workspaces
 where creator_id = '55000000-0000-4000-8000-000000000002' and personal \gset
delete from public.workspace_subscriptions
where ws_id in ('00000000-0000-0000-0000-000000000000', '55000000-0000-4000-8000-0000000000a0');
delete from private.workspace_review_plan_grants
where ws_id in ('00000000-0000-0000-0000-000000000000', '55000000-0000-4000-8000-0000000000a0');
update public.ai_credit_plan_allocations
   set allowed_models = '{}', daily_limit = null, max_requests_per_day = null
 where tier = 'FREE' and is_active;
update public.ai_credit_feature_access set enabled = true
 where tier = 'FREE' and feature = 'chat';
update private.ai_gateway_models set is_enabled = true
 where id = 'google/gemini-3.1-flash-lite';

-- c1: a plain customer meeting. c2: an event room. c3: a root-billed meeting.
insert into public.workspace_meetings (id, ws_id, creator_id, name, time, is_event_room) values
  ('55000000-0000-4000-8000-0000000000c1', '55000000-0000-4000-8000-0000000000a0',
   '55000000-0000-4000-8000-000000000001', 'Customer call', now(), false),
  ('55000000-0000-4000-8000-0000000000c2', '55000000-0000-4000-8000-0000000000a0',
   '55000000-0000-4000-8000-000000000001', 'EduFest hall', now(), true),
  ('55000000-0000-4000-8000-0000000000c3', '00000000-0000-0000-0000-000000000000',
   '55000000-0000-4000-8000-000000000001', 'Staff call', now(), false),
  ('55000000-0000-4000-8000-0000000000c4', :'personal_ws',
   '55000000-0000-4000-8000-000000000002', 'Personal call', now(), false);

create temporary table customer_balance as
select id from public.get_or_create_credit_balance('55000000-0000-4000-8000-0000000000a0', null);

-- Adds a hold tagged with a meeting.
create function pg_temp.hold(p_meeting uuid, p_amount numeric, p_status text,
  p_expires timestamptz default now() + interval '10 minutes')
returns uuid language sql as $$
  insert into private.ai_credit_reservations
    (ws_id, user_id, balance_id, amount, feature, status, metadata, expires_at)
  values ('55000000-0000-4000-8000-0000000000a0', '55000000-0000-4000-8000-000000000001',
    (select id from customer_balance), p_amount, 'chat', p_status,
    jsonb_build_object('meetingId', p_meeting), p_expires)
  returning id
$$;
create function pg_temp.state(p_meeting uuid, p_ws uuid)
returns table (cap numeric, used numeric, remaining numeric, mode text, default_applies boolean)
language sql as $$ select * from private.meet_ai_credit_cap_state(p_meeting, p_ws) $$;

-- Privileges.
select ok(
  bool_and(not has_function_privilege(r.role, f.sig, 'execute')),
  'client roles cannot call cap functions'
)
from (values ('anon'), ('authenticated')) r(role)
cross join (values
  ('private.meet_ai_credit_cap_state(uuid,uuid)'),
  ('private.meet_ai_credit_cap_admits(uuid,uuid,numeric)'),
  ('private.set_meet_ai_credit_cap(uuid,uuid,text,numeric,uuid)'),
  ('private.begin_meeting_ai_studio_run(text,uuid,uuid,uuid,text,text,numeric,text,jsonb,uuid)'),
  ('private.begin_meeting_ai_live_session(uuid,uuid,uuid,text,timestamptz,text,uuid)')
) f(sig);
select ok(not has_function_privilege('service_role',
  'private.meet_ai_credit_cap_admits(uuid,uuid,numeric)', 'execute'),
  'service_role cannot take the cap lock outside a reservation');
select ok(
  has_function_privilege('service_role', 'private.meet_ai_credit_cap_state(uuid,uuid)', 'execute')
    and has_function_privilege('service_role', 'private.set_meet_ai_credit_cap(uuid,uuid,text,numeric,uuid)', 'execute')
    and has_function_privilege('service_role',
      'private.begin_meeting_ai_studio_run(text,uuid,uuid,uuid,text,text,numeric,text,jsonb,uuid)', 'execute'),
  'service_role can read state, set caps and begin meeting runs');
select ok(
  not has_table_privilege('authenticated', 'private.meet_ai_credit_caps', 'SELECT')
    and not has_table_privilege('service_role', 'private.meet_ai_credit_caps', 'INSERT'),
  'the cap table is written only through set_meet_ai_credit_cap');

-- Default rule.
select is((select row(cap, mode, default_applies)::text from pg_temp.state(
    '55000000-0000-4000-8000-0000000000c1', '55000000-0000-4000-8000-0000000000a0')),
  row(null::numeric, 'default', false)::text, 'a customer meeting has no default cap');
select is((select row(cap, mode, default_applies)::text from pg_temp.state(
    '55000000-0000-4000-8000-0000000000c2', '55000000-0000-4000-8000-0000000000a0')),
  row(50000::numeric, 'default', true)::text, 'an event room has the 50,000 default cap');
select is((select row(cap, default_applies)::text from pg_temp.state(
    '55000000-0000-4000-8000-0000000000c3', '00000000-0000-0000-0000-000000000000')),
  row(50000::numeric, true)::text, 'spend billed to an unlimited workspace has the default cap');

-- Usage counting.
select pg_temp.hold('55000000-0000-4000-8000-0000000000c2', 1000, 'reserved');
select pg_temp.hold('55000000-0000-4000-8000-0000000000c2', 2000, 'committed');
select pg_temp.hold('55000000-0000-4000-8000-0000000000c2', 4000, 'released');
create temporary table late_hold as
select pg_temp.hold('55000000-0000-4000-8000-0000000000c2', 8000, 'reserved',
  now() - interval '1 minute') as id;
select pg_temp.hold('55000000-0000-4000-8000-0000000000c1', 16000, 'committed');
select is(private.meet_ai_credit_used('55000000-0000-4000-8000-0000000000c2'), 11000::numeric,
  'used counts reserved holds whatever their expiry, and committed holds, of the meeting only');
create temporary table one_hold as
select pg_temp.hold('55000000-0000-4000-8000-0000000000c2', 500, 'reserved') as id;
update private.ai_credit_reservations set status = 'committed' where id = (select id from one_hold);
select is(private.meet_ai_credit_used('55000000-0000-4000-8000-0000000000c2'), 11500::numeric,
  'a hold counts once as it moves from reserved to committed');
update private.ai_credit_reservations set status = 'committed' where id = (select id from late_hold);
select is(private.meet_ai_credit_used('55000000-0000-4000-8000-0000000000c2'), 11500::numeric,
  'a hold that commits after its expiry was already counted, and counts once');

-- Host modes and bounds.
select throws_ok($$select private.set_meet_ai_credit_cap('55000000-0000-4000-8000-0000000000c1',
  '55000000-0000-4000-8000-0000000000a0', 'custom', 499, '55000000-0000-4000-8000-000000000001')$$,
  '22023', 'MEETING_CREDIT_CAP_OUT_OF_RANGE', 'a cap below 500 is refused');
select throws_ok($$select private.set_meet_ai_credit_cap('55000000-0000-4000-8000-0000000000c1',
  '55000000-0000-4000-8000-0000000000a0', 'custom', 1000001, '55000000-0000-4000-8000-000000000001')$$,
  '22023', 'MEETING_CREDIT_CAP_OUT_OF_RANGE', 'a cap above 1,000,000 is refused');
select throws_ok($$select private.set_meet_ai_credit_cap('55000000-0000-4000-8000-0000000000c2',
  '55000000-0000-4000-8000-0000000000a0', 'off', null, '55000000-0000-4000-8000-000000000001')$$,
  '22023', 'MEETING_CREDIT_CAP_REQUIRED', 'an event room cannot turn its cap off');
select throws_ok($$select private.set_meet_ai_credit_cap('55000000-0000-4000-8000-0000000000c3',
  '00000000-0000-0000-0000-000000000000', 'off', null, '55000000-0000-4000-8000-000000000001')$$,
  '22023', 'MEETING_CREDIT_CAP_REQUIRED', 'a root-billed meeting cannot turn its cap off');
select lives_ok($$select private.set_meet_ai_credit_cap('55000000-0000-4000-8000-0000000000c1',
  '55000000-0000-4000-8000-0000000000a0', 'custom', 20000, '55000000-0000-4000-8000-000000000001')$$,
  'a host sets a custom cap on a customer meeting');
select ok((select cap = 20000 and used = 16000 and remaining = 4000 and mode = 'custom'
    from pg_temp.state('55000000-0000-4000-8000-0000000000c1', '55000000-0000-4000-8000-0000000000a0')),
  'the custom cap reports used and remaining');
select lives_ok($$select private.set_meet_ai_credit_cap('55000000-0000-4000-8000-0000000000c2',
  '55000000-0000-4000-8000-0000000000a0', 'custom', 1000000, '55000000-0000-4000-8000-000000000001')$$,
  'a host raises an event room cap to the maximum');
select is((select cap from pg_temp.state('55000000-0000-4000-8000-0000000000c2',
  '55000000-0000-4000-8000-0000000000a0')), 1000000::numeric, 'the raised cap is in force');
select lives_ok($$select private.set_meet_ai_credit_cap('55000000-0000-4000-8000-0000000000c2',
  '55000000-0000-4000-8000-0000000000a0', 'default', null, '55000000-0000-4000-8000-000000000001')$$,
  'a host returns a meeting to the default rule');
select lives_ok($$select private.set_meet_ai_credit_cap('55000000-0000-4000-8000-0000000000c1',
  '55000000-0000-4000-8000-0000000000a0', 'off', null, '55000000-0000-4000-8000-000000000001')$$,
  'a customer meeting can turn its cap off');
select is((select row(cap, remaining, mode)::text from pg_temp.state(
    '55000000-0000-4000-8000-0000000000c1', '55000000-0000-4000-8000-0000000000a0')),
  row(null::numeric, null::numeric, 'off')::text, 'an off cap reports no limit');
-- A stored "off" is ignored for spend the default covers.
insert into private.meet_ai_credit_caps (meeting_id, cap, set_by)
values ('55000000-0000-4000-8000-0000000000c3', null, '55000000-0000-4000-8000-000000000001');
select is((select cap from pg_temp.state('55000000-0000-4000-8000-0000000000c3',
  '00000000-0000-0000-0000-000000000000')), 50000::numeric,
  'a stored off never removes the cap for root-billed spend');

-- Admission at the boundary; refused retries add nothing.
select private.set_meet_ai_credit_cap('55000000-0000-4000-8000-0000000000c2',
  '55000000-0000-4000-8000-0000000000a0', 'custom', 13500, '55000000-0000-4000-8000-000000000001');
select ok(private.meet_ai_credit_cap_admits('55000000-0000-4000-8000-0000000000c2',
  '55000000-0000-4000-8000-0000000000a0', 2000), 'a request that fits exactly is admitted');
select ok(not private.meet_ai_credit_cap_admits('55000000-0000-4000-8000-0000000000c2',
  '55000000-0000-4000-8000-0000000000a0', 2001), 'a request one credit over is refused');
select ok(not private.meet_ai_credit_cap_admits('55000000-0000-4000-8000-0000000000c2',
  '55000000-0000-4000-8000-0000000000a0', 2001)
  and not private.meet_ai_credit_cap_admits('55000000-0000-4000-8000-0000000000c2',
  '55000000-0000-4000-8000-0000000000a0', 2001), 'retries after a refusal are refused the same way');
select is(private.meet_ai_credit_used('55000000-0000-4000-8000-0000000000c2'), 11500::numeric,
  'refused admits leave used unchanged');

-- Live wrapper refuses before reserving.
select private.set_meet_ai_credit_cap('55000000-0000-4000-8000-0000000000c2',
  '55000000-0000-4000-8000-0000000000a0', 'custom', 5000, '55000000-0000-4000-8000-000000000001');
create temporary table live_refusal as
select * from private.begin_meeting_ai_live_session('55000000-0000-4000-8000-000000000001',
  '55000000-0000-4000-8000-0000000000a0', '55000000-0000-4000-8000-0000000000a0',
  'google/gemini-3.1-flash-lite', now() + interval '10 minutes', 'meet',
  '55000000-0000-4000-8000-0000000000c2');
select is((select row(success, error_code)::text from live_refusal),
  row(false, 'MEETING_CREDIT_CAP_REACHED')::text, 'Live refuses a hold past the cap');
select is((select count(*)::integer from private.ai_live_sessions
  where user_id = '55000000-0000-4000-8000-000000000001'), 0, 'a refused Live start writes no session');

-- Studio wrapper: refusal, then a tagged hold, then an idempotent replay at the cap.
create temporary table studio_refusal as
select * from private.begin_meeting_ai_studio_run('cap-req-1',
  '00000000-0000-0000-0000-000000000000', '55000000-0000-4000-8000-000000000001', null,
  'google/gemini-3.1-flash-lite', 'chat', 50001, 'cap-key-1', '{}'::jsonb,
  '55000000-0000-4000-8000-0000000000c3');
select is((select row(success, error_code)::text from studio_refusal),
  row(false, 'MEETING_CREDIT_CAP_REACHED')::text, 'a Studio run past the cap is refused');
create temporary table studio_run as
select * from private.begin_meeting_ai_studio_run('cap-req-2',
  '00000000-0000-0000-0000-000000000000', '55000000-0000-4000-8000-000000000001', null,
  'google/gemini-3.1-flash-lite', 'chat', 50000, 'cap-key-2', '{"source":"meet_chat"}'::jsonb,
  '55000000-0000-4000-8000-0000000000c3');
select is((select r.metadata ->> 'meetingId' from private.ai_credit_reservations r
  where r.id = (select reservation_id from studio_run)),
  '55000000-0000-4000-8000-0000000000c3', 'an admitted Studio hold is tagged with the meeting');
select is((select remaining from pg_temp.state('55000000-0000-4000-8000-0000000000c3',
  '00000000-0000-0000-0000-000000000000')), 0::numeric, 'the admitted hold fills the cap');
select is((select run_id from private.begin_meeting_ai_studio_run('cap-req-2',
  '00000000-0000-0000-0000-000000000000', '55000000-0000-4000-8000-000000000001', null,
  'google/gemini-3.1-flash-lite', 'chat', 50000, 'cap-key-2', '{"source":"meet_chat"}'::jsonb,
  '55000000-0000-4000-8000-0000000000c3')), (select run_id from studio_run),
  'an idempotent replay of an admitted run returns the run, not a refusal');

-- A meeting in a Personal workspace follows the same rule as any other.
select is((select row(cap, mode, default_applies)::text from pg_temp.state(
    '55000000-0000-4000-8000-0000000000c4', :'personal_ws')),
  row(null::numeric, 'default', false)::text,
  'a Personal-workspace meeting billed to that workspace has no default cap');
select is((select cap from pg_temp.state('55000000-0000-4000-8000-0000000000c4',
  '00000000-0000-0000-0000-000000000000')), 50000::numeric,
  'a Personal-workspace meeting billed to root has the default cap');
select ok(private.meet_ai_credit_cap_admits('55000000-0000-4000-8000-0000000000c4',
  :'personal_ws', 1000000),
  'an uncapped Personal-workspace meeting admits any amount');

select * from finish();
rollback;
