-- What a guardian is told about, what disappears again, messages from staff and
-- the alert queue. Synthetic data only; rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
select set_config('request.jwt.claims', '{}', true);

create function pg_temp.pid(n integer) returns uuid
language sql immutable strict as $$
  select ('a76b0000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.fam(p_link integer) returns uuid language sql stable as $$
  select id from private.parent_portal_verifications where link_id = pg_temp.pid(p_link)
$$;
create function pg_temp.publish(p_link integer, p_sources integer[]) returns integer language sql volatile as $$
  select private.staff_parent_portal_publish_checked('easy', pg_temp.pid(10), pg_temp.fam(p_link), pg_temp.pid(1),
    (select jsonb_agg(jsonb_build_object('kind', p.kind, 'id', p.source_id, 'digest', p.digest))
     from private.staff_parent_portal_preview_checked('easy', pg_temp.pid(10), pg_temp.fam(p_link),true,true,true) p
     where p.source_id in (select pg_temp.pid(n) from unnest(p_sources) n)))
$$;
create function pg_temp.notices(p_parent integer) returns jsonb language sql stable as $$
  select private.read_partner_parent_notices('easy', pg_temp.pid(p_parent)) -> 'notices'
$$;
create function pg_temp.revoke(p_link integer, p_source integer) returns void language sql volatile as $$
  select private.staff_parent_portal_revoke_release('easy', pg_temp.pid(10), pg_temp.fam(p_link),
    (select r.id from private.parent_portal_releases r where r.verification_id = pg_temp.fam(p_link)
      and pg_temp.pid(p_source) in (r.report_id, r.metric_id, r.attempt_id, r.invoice_id)), pg_temp.pid(1))
$$;
create function pg_temp.announce(p_request integer, p_title text default 'Holiday')
returns jsonb language sql volatile as $$
  select private.staff_parent_portal_announce_v2('easy', pg_temp.pid(10), pg_temp.pid(1),
    pg_temp.pid(p_request), 0, p_title, ' Closed on Friday. ', true, '{}', '{}')
$$;
create function pg_temp.token(n integer) returns text language sql immutable as $$
  select 'synthetic-device-token-' || n
$$;
create function pg_temp.device(p_parent integer, p_token integer, p_language text default 'vi')
returns boolean language sql volatile as $$
  select private.save_partner_parent_device('easy', pg_temp.pid(p_parent), pg_temp.token(p_token),
    'ios', p_language)
$$;
-- Lets every waiting alert come due, `p_age` older; returns how many wait.
create function pg_temp.lapse(p_age interval default '0') returns integer
language plpgsql security definer set search_path = pg_catalog as $$
declare n integer;
begin
  update private.parent_portal_pushes set not_before = statement_timestamp() - interval '1 second',
    queued_at = queued_at - p_age;
  get diagnostics n = row_count;
  return n;
end;
$$;

create temp table fns (f text, callable boolean) on commit drop;
insert into fns values
  ('private.read_partner_parent_notices(text,uuid)', true),
  ('private.mark_partner_parent_notices_read(text,uuid,uuid[])', true),
  ('private.save_partner_parent_device(text,uuid,text,text,text)', true),
  ('private.remove_partner_parent_device(text,uuid,text)', true),
  ('private.staff_parent_portal_announcements_v2(text,uuid)', true),
  ('private.staff_parent_portal_announce_v2(text,uuid,uuid,uuid,integer,text,text,boolean,uuid[],uuid[])', true),
  ('private.staff_parent_portal_withdraw_announcement(text,uuid,uuid,uuid)', true),
  ('private.claim_parent_portal_pushes(integer)', true),
  ('private.settle_parent_portal_pushes(uuid,uuid[],text[])', true),
  ('private.parent_portal_visible_notices(text,uuid)', false),
  ('private.parent_portal_recipients(text,uuid,boolean,uuid[],uuid[])', false),
  ('private.parent_portal_note_release()', false),
  ('private.parent_portal_queue_push()', false);
select ok(not has_function_privilege(r::name, f, 'execute'), r || ' cannot call ' || f)
from (values ('anon'), ('authenticated')) roles(r) cross join fns;
select is(has_function_privilege('service_role', f, 'execute'), callable, 'server access to ' || f) from fns;
select ok(not has_table_privilege(r::name, 'private.' || t, 'select'), r || ' cannot read ' || t)
from (values ('anon'), ('authenticated'), ('service_role')) roles(r)
cross join (values ('parent_portal_notices'), ('parent_portal_announcements'),
  ('parent_portal_devices'), ('parent_portal_pushes')) tables(t);

-- Staff 1; parent 2 with students 4 and 5; parent 3 with no verified child.
insert into auth.users (id, raw_app_meta_data) select pg_temp.pid(n), '{}' from generate_series(1, 5) n;
insert into public.users (id) select pg_temp.pid(n) from generate_series(1, 5) n on conflict do nothing;
insert into public.workspaces (id, name, creator_id, personal, deleted)
values (pg_temp.pid(10), 'Notices tenant', pg_temp.pid(1), false, false),
  (pg_temp.pid(20), 'Second tenant', pg_temp.pid(1), false, false);
insert into public.workspace_users (id, ws_id, display_name)
values (pg_temp.pid(11), pg_temp.pid(10), 'Sam'), (pg_temp.pid(12), pg_temp.pid(10), 'Lee');
insert into public.workspace_user_linked_users (ws_id, platform_user_id, virtual_user_id)
values (pg_temp.pid(10), pg_temp.pid(4), pg_temp.pid(11)), (pg_temp.pid(10), pg_temp.pid(5), pg_temp.pid(12))
on conflict (platform_user_id, ws_id) do update set virtual_user_id = excluded.virtual_user_id;
insert into public.tulearn_parent_student_links
  (id, ws_id, parent_user_id, student_platform_user_id, student_workspace_user_id, status, accepted_at)
values (pg_temp.pid(31), pg_temp.pid(10), pg_temp.pid(2), pg_temp.pid(4), pg_temp.pid(11), 'active', now()),
  (pg_temp.pid(32), pg_temp.pid(10), pg_temp.pid(2), pg_temp.pid(5), pg_temp.pid(12), 'active', now());
insert into private.parent_portal_partners (partner, ws_id, enabled)
values ('easy', pg_temp.pid(10), true)
on conflict (partner) do update set ws_id = excluded.ws_id, enabled = true;
insert into public.workspace_user_groups (id, ws_id, name, is_course_published, is_guest)
values (pg_temp.pid(50), pg_temp.pid(10), 'English A2', true, false);
insert into public.workspace_user_groups_users (group_id, user_id, role) values
  (pg_temp.pid(50), pg_temp.pid(11), 'STUDENT'), (pg_temp.pid(50), pg_temp.pid(12), 'STUDENT');
insert into private.external_user_monthly_reports
  (id, user_id, group_id, title, content, feedback, score, cadence, period_start, period_end, updated_at,
   generation_status, report_approval_status, approved_at, approved_by, delivery_status, delivered_at)
select pg_temp.pid(n), pg_temp.pid(c), pg_temp.pid(50), 'November', 'Great month', '', 8.5, 'monthly',
  '2026-11-01', '2026-11-30', now(), 'ready', 'APPROVED', now(), pg_temp.pid(11), 'sent', now()
from (values (51, 11), (52, 12)) r(n, c);
insert into public.user_group_metrics (id, ws_id, group_id, name, unit)
values (pg_temp.pid(75), pg_temp.pid(10), pg_temp.pid(50), 'Speaking', '/10'),
  (pg_temp.pid(76), pg_temp.pid(10), pg_temp.pid(50), 'Writing', '/10');
insert into public.user_indicators (user_id, indicator_id, value, created_at) values
  (pg_temp.pid(11), pg_temp.pid(75), 7.5, now()), (pg_temp.pid(11), pg_temp.pid(76), 6, now());

set local role service_role;
select is((select status from public.put_workspace_secret_config(pg_temp.pid(10), 'ENABLE_EDUCATION', 'true')),
  'ok', 'enable education');
select is((select status from public.put_workspace_secret_config(pg_temp.pid(20), 'ENABLE_EDUCATION', 'true')),
  'ok', 'in a second workspace too');
select throws_ok($$select pg_temp.announce(200)$$, '55000', null, 'a message needs a family to receive it');
select isnt(private.staff_parent_portal_verify('easy', pg_temp.pid(10), pg_temp.pid(l), pg_temp.pid(1)),
  null, 'staff verify a family') from (values (31), (32)) links(l);
select is(pg_temp.notices(2), '[]'::jsonb, 'nothing published, nothing listed');

-- Each publication makes one notice per kind.
select is(pg_temp.publish(31, array[51, 75, 76]), 3, 'a report and two grades are published together');
select is(jsonb_array_length(pg_temp.notices(2)), 2, 'they make one notice per kind');
create temp table seen on commit drop as
  select n ->> 'kind' as kind, n as body from jsonb_array_elements(pg_temp.notices(2)) n;
select is(body - 'id' - 'createdAt' - 'itemId' - 'childId',
  '{"kind":"report","updated":false,"childName":"Sam","count":1,"title":"November","amount":null,"currency":null,"read":false}'::jsonb,
  'one report is named') from seen where kind = 'report';
select is(body ->> 'itemId', (select r.id::text from private.parent_portal_releases r
  where r.report_id = pg_temp.pid(51)), 'and leads to the report the guardian reads')
from seen where kind = 'report';
select is(body - 'id' - 'createdAt' - 'childId',
  '{"kind":"grade","updated":false,"childName":"Sam","count":2,"itemId":null,"title":null,"amount":null,"currency":null,"read":false}'::jsonb,
  'two grades are counted') from seen where kind = 'grade';
select is(pg_temp.notices(3), '[]'::jsonb, 'another guardian is told nothing');

-- Reading.
select throws_ok($$select private.mark_partner_parent_notices_read('easy', pg_temp.pid(2), '{}')$$,
  '22023', null, 'marking needs a notice');
select is(private.mark_partner_parent_notices_read('easy', pg_temp.pid(3),
  (select array_agg((body ->> 'id')::uuid) from seen)), 0, 'nobody marks another guardian''s notices');
select is(private.mark_partner_parent_notices_read('easy', pg_temp.pid(2),
  (select array_agg((body ->> 'id')::uuid) from seen)), 2, 'the guardian marks both as read');
select is((select count(*) from jsonb_array_elements(pg_temp.notices(2)) n where (n ->> 'read')::boolean),
  2::bigint, 'and they stay read');

-- Withdrawing and correcting.
select lives_ok($$select pg_temp.revoke(31, 75)$$, 'staff withdraw one grade');
select is((select n ->> 'title' from jsonb_array_elements(pg_temp.notices(2)) n where n ->> 'kind' = 'grade'),
  'Writing', 'only the grade still shared is left');
select lives_ok($$select pg_temp.revoke(31, 76)$$, 'staff withdraw the other');
select is((select count(*) from jsonb_array_elements(pg_temp.notices(2)) n where n ->> 'kind' = 'grade'),
  0::bigint, 'a withdrawn update leaves the list');
reset role;
update public.user_indicators set value = 9 where indicator_id = pg_temp.pid(76);
update private.external_user_monthly_reports set content = 'Corrected', review_revision = review_revision + 1,
  report_approval_status = 'APPROVED', approved_at = now(), delivery_status = 'sent', delivered_at = now(),
  generation_status = 'ready' where id = pg_temp.pid(51);
set local role service_role;
select is(pg_temp.notices(2), '[]'::jsonb, 'a changed report is not announced before it is published again');
select is(pg_temp.publish(31, array[51, 76]), 2, 'both are published again');
select results_eq($$select n ->> 'kind', (n ->> 'updated')::boolean, (n ->> 'read')::boolean, n ->> 'count'
  from jsonb_array_elements(pg_temp.notices(2)) n order by 1$$,
  $$values ('grade', false, false, '1'), ('report', true, false, '1')$$,
  'a corrected report is an update, a withdrawn grade is new, and both are unread');
reset role;
select ok((select count(*) from private.parent_portal_notices) <= 3, 'republishing adds no duplicates');
set local role service_role;

-- Messages from staff.
select is(private.staff_parent_portal_announcements_v2('easy', pg_temp.pid(10)),
  '{"drafts":[],"announcements":[]}'::jsonb, 'nothing is written or sent yet');
select throws_ok($$select pg_temp.announce(201, '  ')$$, '22023', null, 'a message needs a title');
select is(pg_temp.announce(201) ->> 'recipients', '1', 'a guardian of two children gets the message once');
create temp table sent_message on commit drop as
  select (pg_temp.announce(201) ->> 'id')::uuid as id;
select is((pg_temp.announce(201) ->> 'id')::uuid, id, 'a repeated request sends once') from sent_message;
select is((select n - 'id' - 'createdAt' from jsonb_array_elements(pg_temp.notices(2)) n
  where n ->> 'kind' = 'announcement'),
  '{"kind":"announcement","title":"Holiday","body":"Closed on Friday.","read":false}'::jsonb,
  'and is listed once with its text');
select is(pg_temp.notices(3), '[]'::jsonb, 'an unverified parent does not get it');
select throws_ok($$select private.staff_parent_portal_announcements_v2('easy', pg_temp.pid(20))$$,
  '0A000', null, 'a second workspace cannot list the messages');
select throws_ok($$select private.staff_parent_portal_announce_v2('easy', pg_temp.pid(20), pg_temp.pid(1),
  pg_temp.pid(212), 0, 'Holiday', 'Closed', true, '{}', '{}')$$, '0A000', null, 'or send one to these families');
select throws_ok($$select private.staff_parent_portal_withdraw_announcement('easy', pg_temp.pid(20),
  pg_temp.pid(1), (select id from sent_message))$$, 'P0002', null, 'or withdraw one');
select is((select count(*) from jsonb_array_elements(pg_temp.notices(2)) n
  where n ->> 'kind' = 'announcement'), 1::bigint, 'so the guardian still reads only the first message');
select throws_ok($$select private.staff_parent_portal_withdraw_announcement('easy', pg_temp.pid(10),
  pg_temp.pid(1), pg_temp.pid(99))$$, 'P0002', null, 'an unknown message cannot be withdrawn');
select lives_ok($$select private.staff_parent_portal_withdraw_announcement('easy', pg_temp.pid(10),
  pg_temp.pid(1), (select id from sent_message))$$, 'staff withdraw the message');
select is((select count(*) from jsonb_array_elements(pg_temp.notices(2)) n
  where n ->> 'kind' = 'announcement'), 0::bigint, 'and it leaves the list');
select lives_ok($$select pg_temp.announce(n) from generate_series(202, 220) n$$, 'no limit on messages a day');

-- Devices.
select is(pg_temp.device(3, 1), false, 'an account without a child registers no phone');
select is(pg_temp.device(2, 1), true, 'the guardian registers a phone');
select throws_ok($$select private.save_partner_parent_device('easy', pg_temp.pid(2), 'bad token', 'ios', 'vi')$$,
  '23514', null, 'a malformed token is refused');
select is(private.claim_parent_portal_pushes() -> 'alerts', '[]'::jsonb, 'nothing waits from before');

-- Alerts stay off until the partner is switched on.
select is(pg_temp.publish(32, array[52]), 1, 'the second child''s report is published');
select is(private.claim_parent_portal_pushes() -> 'alerts', '[]'::jsonb, 'no alert while the partner is off');
reset role;
update private.parent_portal_partners set push_enabled = true where partner = 'easy';
set local role service_role;
select lives_ok($$select pg_temp.revoke(32, 52)$$, 'withdraw it');
select is(pg_temp.publish(32, array[52]), 1, 'and publish it again');
create temp table claimed on commit drop as select private.claim_parent_portal_pushes() as c;
select is((c #> '{alerts,0}') - 'noticeId',
  '{"partner":"easy","kind":"report","updated":false,"count":1,"devices":[{"token":"synthetic-device-token-1","platform":"ios","language":"vi"}]}'::jsonb,
  'an alert names only the kind of update') from claimed;
select is(jsonb_array_length(c -> 'alerts'), 1, 'one alert is due') from claimed;
select is(private.claim_parent_portal_pushes() -> 'alerts', '[]'::jsonb, 'a claimed alert is not handed out twice');
select is(private.settle_parent_portal_pushes(pg_temp.pid(99),
  (select array[(c #>> '{alerts,0,noticeId}')::uuid] from claimed), '{}'), 0, 'another claim cannot end it');

-- An unsettled alert is offered again, three times at most.
select is(pg_temp.lapse(), 1, 'the claim lapses');
select is(jsonb_array_length(private.claim_parent_portal_pushes() -> 'alerts'), 1, 'second try');
select is(pg_temp.lapse(), 1, 'the claim lapses again');
select is(jsonb_array_length(private.claim_parent_portal_pushes() -> 'alerts'), 1, 'third try');
select is(pg_temp.lapse(), 1, 'and again');
select is(private.claim_parent_portal_pushes() -> 'alerts', '[]'::jsonb, 'no fourth try');
select is(pg_temp.lapse(), 0, 'the alert is given up');

-- A finished alert and a dead token are both forgotten.
select lives_ok($$select pg_temp.revoke(32, 52)$$, 'withdraw once more');
select is(pg_temp.publish(32, array[52]), 1, 'publish once more');
create temp table final on commit drop as select private.claim_parent_portal_pushes() as c;
select is(private.settle_parent_portal_pushes((c ->> 'claim')::uuid,
  array[(c #>> '{alerts,0,noticeId}')::uuid], array[pg_temp.token(1)]), 1, 'the sender settles it') from final;
select is(pg_temp.lapse(), 0, 'the queue is empty');
select lives_ok($$select pg_temp.revoke(32, 52)$$, 'withdraw again');
select is(pg_temp.publish(32, array[52]), 1, 'publish with no phone left');
select is(pg_temp.lapse(), 0, 'no alert is queued without a phone');

-- Alerts that no longer matter are dropped.
select ok(pg_temp.device(2, 2), 'a new phone');
select lives_ok($$select pg_temp.revoke(32, 52)$$, 'withdraw');
select is(pg_temp.publish(32, array[52]), 1, 'publish');
select lives_ok($$select pg_temp.revoke(32, 52)$$, 'withdraw before it is sent');
select is(private.claim_parent_portal_pushes() -> 'alerts', '[]'::jsonb, 'a withdrawn update alerts nobody');
select is(pg_temp.publish(32, array[52]), 1, 'publish');
select is(pg_temp.lapse('2 hours'), 1, 'the sender was down for two hours');
select is(private.claim_parent_portal_pushes() -> 'alerts', '[]'::jsonb, 'old news alerts nobody');

-- One phone, one account; five phones at most.
select ok(pg_temp.device(2, n), 'another phone') from generate_series(3, 8) n;
reset role;
select is((select count(*) from private.parent_portal_devices where parent_id = pg_temp.pid(2)), 5::bigint,
  'the oldest phones are forgotten');
insert into public.tulearn_parent_student_links
  (id, ws_id, parent_user_id, student_platform_user_id, student_workspace_user_id, status, accepted_at)
values (pg_temp.pid(33), pg_temp.pid(10), pg_temp.pid(3), pg_temp.pid(4), pg_temp.pid(11), 'active', now());
set local role service_role;
select isnt(private.staff_parent_portal_verify('easy', pg_temp.pid(10), pg_temp.pid(33), pg_temp.pid(1)),
  null, 'the second guardian is verified');
select is(pg_temp.notices(3), '[]'::jsonb, 'and does not inherit earlier news');
select ok(pg_temp.device(3, 8, 'en'), 'and signs in on a phone used before');
select lives_ok($$select private.remove_partner_parent_device('easy', pg_temp.pid(2), pg_temp.token(8))$$,
  'the earlier account cannot remove it');
reset role;
select is((select parent_id from private.parent_portal_devices where token = pg_temp.token(8)), pg_temp.pid(3),
  'the phone follows the account signed in on it');

-- Losing access silences everything at once.
set local role service_role;
select lives_ok(format('select private.staff_parent_portal_revoke_family(''easy'', %L, %L, %L)',
  pg_temp.pid(10), pg_temp.fam(l), pg_temp.pid(1)), 'staff stop sharing') from (values (31), (32)) x(l);
select is(pg_temp.notices(2), '[]'::jsonb, 'the list is empty, messages included');
reset role;
select * from finish();
rollback;
