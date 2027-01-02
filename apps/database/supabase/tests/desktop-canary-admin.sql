-- Exercise 20261229100046_desktop_canary_admin after the 20261229100043 access schema.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(145);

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
insert into auth.identities (id,provider_id,user_id,provider,identity_data)
select gen_random_uuid(),pg_temp.person(n)::text,pg_temp.person(n),'email',
  jsonb_build_object('sub',pg_temp.person(n)) from generate_series(1,9) n;
create function pg_temp.change(c jsonb, k int, rev bigint default null, actor int default 1)
returns jsonb language sql as $$
select private.canary_change(pg_temp.person(actor),c || jsonb_build_object(
  'requestId',pg_temp.entry(k),'revision',coalesce(rev,(select revision from private.canary_policy))),
  clock_timestamp()+interval '5 minutes',null)
$$;
create function pg_temp.may(n int) returns boolean language sql as $$
  select private.canary_access_v2(pg_temp.person(n),null) $$;
create function pg_temp.rule(n int,r text) returns jsonb language sql as $$
  select jsonb_build_object('action','except','id',pg_temp.entry(50+n),
    'email',(select email from auth.users where id=pg_temp.person(n)),'rule',r) $$;
select is(pg_temp.may(2),false,'team starts off');
select throws_ok($$select pg_temp.change('{"action":"team","isOn":true}',1,0,9)$$,'42501',null,'ordinary member denied');
select throws_ok($$select private.canary_record(pg_temp.person(9))$$,'42501',null,'no records');
select throws_ok($$select private.canary_admin_list(pg_temp.person(9))$$,'42501',null,'no addresses');
select throws_ok($$select private.canary_install_list(pg_temp.person(9),null)$$,'42501',null,'no installs');
select throws_ok($$select private.canary_change(pg_temp.person(1),'{}',now(),null)$$,'42501','CANARY_SECOND_STEP','stale factor');
select is(pg_temp.change('{"action":"team","isOn":true}',1,0),'{"ok":true,"revision":1}'::jsonb,'turn on');
select is(pg_temp.may(2),true,'team allowed');
select is(pg_temp.may(3),false,'unconfirmed refused');
select is(pg_temp.may(6),false,'subdomain refused');
select is(pg_temp.may(7),false,'suffix refused');
-- The Auth guard reserves this marker for registered QA accounts.
set local session_replication_role = replica;
update auth.users set raw_app_meta_data='{"qa_test":true}' where id=pg_temp.person(2);
set local session_replication_role = origin;
select is(pg_temp.may(2),false,'QA refused');
set local session_replication_role = replica;
update auth.users set raw_app_meta_data='{}' where id=pg_temp.person(2);
set local session_replication_role = origin;
update auth.identities set provider='azure',identity_data='{"tid":"fixture"}' where user_id=pg_temp.person(2);
select is(pg_temp.may(2),false,'unknown tenant denied');
select is(private.canary_access_v2(pg_temp.person(2),'fixture'),true,'linked tenant');
update auth.identities set provider='email' where user_id=pg_temp.person(2);
select throws_ok($$select pg_temp.change('{"action":"team","isOn":false}',1,0)$$,'23505','CANARY_ID_USED','intent mismatch');
select throws_ok($$select pg_temp.change('{"action":"team","isOn":false}',2,0)$$,'PT409','CANARY_CHANGED','stale revision');
select is(pg_temp.change('{"action":"team","isOn":false}',2,1)->>'revision','2','retry after stale');
select is(pg_temp.may(2),false,'next check after switch off');
select is(pg_temp.change('{"action":"team","isOn":true}',1,0)->>'revision','1','replay old answer');
select is(pg_temp.may(2),false,'no second effect');
select throws_ok($$select pg_temp.change(pg_temp.rule(4,'allowed'),3)$$,'22023',null,'outsider needs invitation');
select throws_ok($$select pg_temp.change(pg_temp.rule(3,'allowed'),3)$$,'22023',null,'unverified needs confirmation');
select is(pg_temp.change(pg_temp.rule(2,'allowed'),3)->>'revision','3','allow verified staff');
select is(pg_temp.may(2),true,'explicit allow');
select pg_temp.change(pg_temp.rule(2,'blocked'),4);
select pg_temp.change('{"action":"team","isOn":true}',5);
select is(pg_temp.may(2),false,'block beats team');
select is(private.canary_admin_list(pg_temp.person(1))#>>'{blocks,0,email}','canary-team@tuturuuu.com','compatible block');
select pg_temp.change(jsonb_build_object('action','unexcept','id',pg_temp.entry(52)),6);
select is(pg_temp.may(2),true,'team again');
create temp table request as select jsonb_build_object('action','invite','email','canary-guest@example.test',
  'id',pg_temp.entry(60),'endsOn',(current_date+10)::text) c;
create temp table first_reply as select pg_temp.change(c,7,6) answer from request;
select is(private.canary_accept(pg_temp.person(5),pg_temp.entry(60)),false,'wrong account');
select is(private.canary_accept(pg_temp.person(4),pg_temp.entry(60)),true,'matching confirmed account accepts');
select is((select pg_temp.change(c,7,6) from request),(select answer from first_reply),'original invitation response after acceptance');
select is(pg_temp.may(4),true,'invited');
select pg_temp.change(pg_temp.rule(4,'blocked'),8);
select is(pg_temp.may(4),false,'block beats invitation');
select pg_temp.change(jsonb_build_object('action','unexcept','id',pg_temp.entry(54)),9);
select is(pg_temp.may(4),true,'active again');
select pg_temp.change(jsonb_build_object('action','end','id',pg_temp.entry(60)),10);
select is(pg_temp.may(4),false,'next check refuses ended invitation');
select pg_temp.change(jsonb_build_object('action','forget','id',pg_temp.entry(60)),11);
select is((select count(*) from private.canary_events where entry=pg_temp.entry(60)
  and (about is not null or (action='accept' and actor is not null))),0::bigint,'forgotten including accepting actor');
select is((select count(*) from private.canary_receipts where entry=pg_temp.entry(60)
  and answer ? 'item'),0::bigint,'no address in replay copies');
select is((select count(*) from private.canary_events where about='canary-guest@example.test'),
  0::bigint,'forget redacts matching exception events too');
select is((select count(*) from private.canary_receipts where intent->>'email'='canary-guest@example.test'),
  0::bigint,'forget erases matching exception answers too');
select is((select count(*) from private.canary_blocks where email='canary-guest@example.test'),
  0::bigint,'forget drops lifted block addresses');
select is((select revision from private.canary_policy),12::bigint,'one revision per actual change');
select is(jsonb_array_length(private.canary_record(pg_temp.person(1))->'items'),12,'only successful changes');
select throws_ok($$select private.canary_report(pg_temp.person(4),pg_temp.entry(1),'dev','1.0.0',1)$$,'23514',null,'no dev');
select private.canary_report(pg_temp.person(4),pg_temp.entry(1),'stable','1.2.3',1);
select is(private.canary_install_list(pg_temp.person(1),null)->'people','[]'::jsonb,'single stable hidden');
select private.canary_report(pg_temp.person(5),pg_temp.entry(1),'canary','1.2.3',1);
select private.canary_report(pg_temp.person(4),pg_temp.entry(1));
select private.canary_report(pg_temp.person(4),pg_temp.entry(1));
select private.canary_report(pg_temp.person(4),pg_temp.entry(1),'canary','1.2.3',2);
select is((select count(*) from private.canary_installs where owner_id=pg_temp.person(4)),
  0::bigint,'late packet cannot restore a withdrawn install');
select is(private.canary_install_list(pg_temp.person(1),null)#>>'{people,0,access}','none','report without access survives other delete');
select is(pg_temp.may(5),false,'report never grants access');
select is((select list_key <> install_id from private.canary_installs),true,'independent list key');
update private.canary_installs set reported_at=now()-interval '15 days';
select is(private.canary_install_list(pg_temp.person(1),null)#>>'{people,0,installs,0,state}','unknown','stale reports unknown');
select private.canary_report(pg_temp.person(4),gen_random_uuid(),'nightly','1.2.3',n)
 from generate_series(1,23) n;
select throws_ok($$select private.canary_report(pg_temp.person(4),gen_random_uuid(),'stable','1.2.3',80)$$,
  'PT429','CANARY_LIMIT','a 25th report gets a visible limit');
select is((select count(*) from private.canary_installs where owner_id=pg_temp.person(4)),20::bigint,'bounded installs');
select is((select max(build) from private.canary_installs where owner_id=pg_temp.person(4)),23::bigint,'deleting cannot reset daily cap');
update private.canary_installs set reported_at=now()-interval '91 days' where owner_id=pg_temp.person(5);
update private.canary_events set at=now()-interval '2 years' where action='accept';
update private.canary_receipts set at=now()-interval '25 hours';
select private.canary_cleanup(100);
select is((select count(*) from private.canary_receipts),0::bigint,'receipts expire');
select is((select count(*) from private.canary_events),11::bigint,'two-year horizon');
select is((select count(*) from private.canary_installs),20::bigint,'90-day purge');
delete from auth.users where id=pg_temp.person(4);
select is((select count(*) from private.canary_installs),0::bigint,'account erases reports');
select is((select count(*) from private.canary_events where about='canary-guest@example.test'),0::bigint,'account erases history addresses');
select is((select count(*) from pg_class c cross join unnest(array['anon','authenticated','service_role']) r
 where c.relnamespace='private'::regnamespace and relkind='r' and relname like 'canary\_%'
 and (not relrowsecurity or has_table_privilege(r,c.oid,'select, insert, update, delete'))),0::bigint,'RLS and no direct access');
select is((select count(*) from pg_proc p cross join unnest(array['anon','authenticated']) r
 where p.pronamespace='private'::regnamespace and proname like 'canary\_%'
 and has_function_privilege(r,p.oid,'execute')),0::bigint,'no client RPC grants');

-- Keyset cursors never carry addresses, including when timestamps tie.
insert into private.canary_events(at,action) select now(),'team' from generate_series(1,26);
create temp table log_page as select private.canary_record(pg_temp.person(1)) as body;
select is((select jsonb_array_length(body->'items') from log_page),25,'record page size');
select is((select body->>'more' from log_page),'true','more records');
select is((select jsonb_array_length(private.canary_record(pg_temp.person(1),
  (body#>>'{items,24,at}')::timestamptz,(body#>>'{items,24,id}')::uuid)->'items') from log_page),
  12,'timestamp and id continue past ties');
insert into auth.users(id,email,email_confirmed_at)
select pg_temp.person(n),'install-'||n||'@example.test',now() from generate_series(20,70)n;
select private.canary_report(pg_temp.person(n),gen_random_uuid(),'canary','2.0.1',10)
 from generate_series(20,70)n;
select private.canary_report(pg_temp.person(20),gen_random_uuid(),'stable','2.0.1',10);
create temp table report_page as select private.canary_install_list(pg_temp.person(1),null) body;
select is((select jsonb_array_length(body->'people') from report_page),50,'people page size');
select is((select jsonb_array_length(body#>'{people,0,installs}') from report_page),2,'person not split');
select is((select jsonb_array_length(private.canary_install_list(pg_temp.person(1),null,
  (body->>'next')::uuid)->'people') from report_page),1,'last person on next page');
select is((select body#>>'{people,0,installs,0,state}' from report_page),'recent','fresh reports');
select is((select count(*) from pg_proc p where p.pronamespace='private'::regnamespace
  and proname like 'canary\_%' and not coalesce('search_path=pg_catalog, pg_temp'=any(p.proconfig),false)),
  0::bigint,'all routines use a fixed search path');
select is((select count(*) from pg_proc p where p.pronamespace='private'::regnamespace
  and proname like 'canary\_original\_%' and has_function_privilege('service_role',p.oid,'execute')),
  0::bigint,'legacy internals stay closed');
update auth.users set deleted_at=clock_timestamp() where id=pg_temp.person(20);
select is((select count(*) from private.canary_installs where owner_id=pg_temp.person(20)),
  0::bigint,'soft deletion clears reports');

-- Both versions share block state, including the identity of the account.
select pg_temp.change(pg_temp.rule(2,'allowed') || jsonb_build_object('id',pg_temp.entry(79)),12);
select private.canary_block(pg_temp.person(1),pg_temp.entry(80),'canary-team@tuturuuu.com');
select is((select prior from private.canary_events where entry=pg_temp.entry(80)),
  'allowed','old block records prior rule');
update auth.users set email='canary-renamed@tuturuuu.com' where id=pg_temp.person(2);
select is(pg_temp.may(2),false,'old block follows account');
select private.canary_unblock(pg_temp.person(1),pg_temp.entry(80));
select is(pg_temp.may(2),true,'old unblock lifts old block');
select pg_temp.change(pg_temp.rule(2,'blocked') || jsonb_build_object('id',pg_temp.entry(81)),13);
select is(private.canary_list(pg_temp.person(1))#>>'{blocks,0,email}',
  'canary-renamed@tuturuuu.com','old list sees new block');
select private.canary_unblock(pg_temp.person(1),pg_temp.entry(81));
select is(pg_temp.may(2),true,'old unblock lifts new block');
select pg_temp.change(pg_temp.rule(2,'blocked') || jsonb_build_object('id',pg_temp.entry(82)),14);
update auth.users set email='canary-final@tuturuuu.com' where id=pg_temp.person(2);
select is(pg_temp.may(2),false,'new block follows account');
select pg_temp.change(jsonb_build_object('action','except','id',pg_temp.entry(84),
  'rule','blocked','email','canary-renamed@tuturuuu.com'),17);
select is(pg_temp.may(2),false,'a repeat cannot detach a renamed account');
delete from auth.users where id=pg_temp.person(2);
select ok(exists(select from private.canary_rules where id=pg_temp.entry(82) and subject is null),
  'deletion keeps address but clears blocked subject');
insert into auth.users(id,email,email_confirmed_at)
values(pg_temp.person(11),'canary-renamed@tuturuuu.com',now());
insert into auth.identities(id,provider_id,user_id,provider,identity_data)
values(gen_random_uuid(),pg_temp.person(11)::text,pg_temp.person(11),'email',
  jsonb_build_object('sub',pg_temp.person(11)));
select is(pg_temp.may(11),false,'new signup at blocked address refused');
insert into auth.users(id,email,email_confirmed_at)
values(pg_temp.person(12),'canary-final@tuturuuu.com',now());
insert into auth.identities(id,provider_id,user_id,provider,identity_data)
values(gen_random_uuid(),pg_temp.person(12)::text,pg_temp.person(12),'email',jsonb_build_object('sub',pg_temp.person(12)));
select is(pg_temp.may(12),false,'deletion keeps changed address blocked on signup');
select pg_temp.change(jsonb_build_object('action','unexcept','id',
  (select id from private.canary_rules where email='canary-final@tuturuuu.com')),18);
select is(pg_temp.may(12),true,'explicit lift releases the new address');
select ok(not exists(select from private.canary_events where about='canary-final@tuturuuu.com'),
  'new lift does not restore a deleted address');
select private.canary_unblock(pg_temp.person(1),pg_temp.entry(82));
select ok(not exists(select from private.canary_events where about='canary-renamed@tuturuuu.com'),
  'legacy lift does not restore a deleted address');
select is(pg_temp.may(11),true,'new signup otherwise eligible');
select pg_temp.change(pg_temp.rule(11,'allowed'),15);
delete from auth.users where id=pg_temp.person(11);
select ok(exists(select from private.canary_events where entry=pg_temp.entry(61)
  and action='unexcept' and prior='allowed' and about is null),'deletion logs anonymous allowance removal');
select is((select count(*) from private.canary_rules where id=pg_temp.entry(61)),
  0::bigint,'allowance removed');

select private.canary_invite(pg_temp.person(1),pg_temp.entry(83),'canary-other@example.test',now()+interval '1 day');
select pg_temp.change(pg_temp.rule(5,'blocked'),16);
select private.canary_leave(pg_temp.person(5),pg_temp.entry(83));
select is(private.canary_list(pg_temp.person(1))#>>'{blocks,0,email}',
  'canary-other@example.test','privacy removal keeps an active outside block');
select private.canary_unblock(pg_temp.person(1),pg_temp.entry(55));
select is((select count(*) from private.canary_rules),0::bigint,'old unblock lifts outside block');

select private.canary_report(pg_temp.person(5),gen_random_uuid()) from generate_series(1,55);
select is((select cardinality(ids) from private.canary_withdrawals where owner_id=pg_temp.person(5)),
  48,'withdrawal memory bounded');
select throws_ok($$select private.canary_report(pg_temp.person(5),gen_random_uuid(),'canary','1.2.3',2)$$,
  'PT429','CANARY_LIMIT','saturated pause returns 429 for new reports');
select lives_ok($$select private.canary_report(pg_temp.person(5),
  (select ids[1] from private.canary_withdrawals where owner_id=pg_temp.person(5)),'canary','1.2.3',2)$$,
  'withdrawn packets stay silent during pause');
select is((select count(*) from private.canary_installs where owner_id=pg_temp.person(5)),
  0::bigint,'saturated withdrawals pause reports');
update private.canary_withdrawals set day=current_date-2;
update private.canary_report_limits set day=current_date-1;
select is(private.canary_cleanup(1)->>'late','0','a recent quota backlog is not late');
update private.canary_report_limits set day=current_date-3;
select is((private.canary_cleanup(1)->>'late')::bigint,
  (select count(*)-1 from private.canary_report_limits),'late includes overdue usage rows');
select is((select count(*) from private.canary_withdrawals),0::bigint,'expired withdrawals purged');

-- Denial alone uses the mailbox. All invitation and grant identities stay exact.
create function pg_temp.signup(n int, mail text) returns void language plpgsql as $$
begin
  insert into auth.users(id,email,email_confirmed_at) values(pg_temp.person(n),mail,now());
  insert into auth.identities(id,provider_id,user_id,provider,identity_data)
    values(gen_random_uuid(),pg_temp.person(n)::text,pg_temp.person(n),'email',
      jsonb_build_object('sub',pg_temp.person(n)));
end $$;
select pg_temp.signup(13,'canary-base@tuturuuu.com');
select pg_temp.signup(14,'canary-base+tag@tuturuuu.com');
select pg_temp.signup(15,'canary-base+second@tuturuuu.com');
select pg_temp.change(pg_temp.rule(14,'allowed'),19);
select private.canary_block(pg_temp.person(1),pg_temp.entry(85),'CANARY-Base@TUTURUUU.COM');
select is(pg_temp.may(14),false,'mixed case base block beats tagged allowance');
select is(pg_temp.may(15),false,'base block denies other tags');
select is(pg_temp.may(12),true,'different team mailbox unaffected');
select private.canary_unblock(pg_temp.person(1),pg_temp.entry(85));
select is(pg_temp.may(14),true,'lifting base block restores prior allowance');
select private.canary_block(pg_temp.person(1),pg_temp.entry(86),'Canary-Base+Second@tuturuuu.com');
select is(pg_temp.may(13),false,'tagged block denies base');
select is(pg_temp.may(14),false,'tagged block denies sibling');
select private.canary_unblock(pg_temp.person(1),pg_temp.entry(86));
select is(pg_temp.may(13),true,'lifting a tagged block releases the base');
select pg_temp.signup(16,'canary-other+tag@example.test');
select private.canary_invite(pg_temp.person(1),pg_temp.entry(87),'canary-other+tag@example.test',now()+interval '1 day');
select is(private.canary_accept(pg_temp.person(5),pg_temp.entry(87)),false,'outside base cannot accept tagged invite');
select is(private.canary_accept(pg_temp.person(16),pg_temp.entry(87)),true,'outside tagged account accepts itself');
select pg_temp.change(pg_temp.rule(5,'blocked') || jsonb_build_object('id',pg_temp.entry(88)),20);
select is(pg_temp.may(16),true,'outside plus address is separate');

select private.canary_block(pg_temp.person(1),pg_temp.entry(89),'canary-before@tuturuuu.com');
select pg_temp.signup(17,'canary-before@tuturuuu.com');
update auth.users set email='canary-after@tuturuuu.com' where id=pg_temp.person(17);
select is(pg_temp.may(17),false,'pre-signup block follows confirmed account');
select pg_temp.signup(18,'canary-before@tuturuuu.com');
select is(pg_temp.change(pg_temp.rule(18,'allowed'),21),jsonb_build_object('ok',false,
  'code','blocked','block',jsonb_build_object('id',pg_temp.entry(89),'email','canary-before@tuturuuu.com')),
  'an allowance cannot displace another account block');
select pg_temp.change(pg_temp.rule(18,'blocked'),22);
select ok(exists(select from private.canary_links where account=pg_temp.person(18)),
  'repeat attaches new owner while retaining original');
update auth.users set email='canary-second@tuturuuu.com' where id=pg_temp.person(18);
select is(pg_temp.may(18),false,'reused address also follows the second owner');
select pg_temp.signup(72,'canary-after+tag@tuturuuu.com');
select pg_temp.signup(73,'canary-second+tag@tuturuuu.com');
select is(pg_temp.may(72),false,'current primary mailbox covers tags');
select is(pg_temp.may(73),false,'current linked mailbox covers tags');
select is(pg_temp.change(pg_temp.rule(72,'allowed') || jsonb_build_object('id',pg_temp.entry(93)),23)#>>'{block,id}',pg_temp.entry(89)::text,
  'allow conflict identifies the current mailbox block');
select is(pg_temp.change(pg_temp.rule(18,'allowed'),24)#>>'{block,email}','canary-before@tuturuuu.com',
  'allow conflict identifies a linked account block');
select private.canary_report(pg_temp.person(73),gen_random_uuid(),'canary','1.2.3',1);
select is(private.canary_install_list(pg_temp.person(1),null,pg_temp.person(72))#>'{people,0,block}',
  jsonb_build_object('id',pg_temp.entry(89),'email','canary-before@tuturuuu.com'),
  'report identifies the same blocking entry');
update auth.users set email='canary-next@tuturuuu.com' where id=pg_temp.person(17);
select is(pg_temp.may(72),false,'intermediate mailbox stays blocked on next rename');
delete from auth.users where id=pg_temp.person(17);
select pg_temp.signup(19,'canary-before@tuturuuu.com');
update auth.users set email='canary-third@tuturuuu.com' where id=pg_temp.person(19);
select is(pg_temp.may(19),false,'block follows signup after deletion and rename');
select private.canary_unblock(pg_temp.person(1),pg_temp.entry(89));
select is(pg_temp.may(18),true,'lift clears secondary links');
select is(pg_temp.may(19),true,'lift clears primary link');

select is(pg_temp.may(73),true,'lift releases linked mailbox aliases');
select is(private.canary_install_list(pg_temp.person(1),null,pg_temp.person(72))#>'{people,0,block}',
  'null'::jsonb,'no stale block after lift');
select is(pg_temp.may(72),false,'lifting the original leaves an intermediate mailbox blocked');
select private.canary_unblock(pg_temp.person(1),id) from private.canary_rules where email='canary-after@tuturuuu.com';
select is(pg_temp.may(72),true,'lifting the intermediate block releases its aliases');
select is(pg_temp.change(pg_temp.rule(72,'allowed') || jsonb_build_object('id',pg_temp.entry(93)),23)->>'ok','true','conflicts do not consume request IDs');
select pg_temp.signup(74,'canary-once@tuturuuu.com');
select private.canary_block(pg_temp.person(1),pg_temp.entry(90),'canary-once@tuturuuu.com');
update auth.users set email='canary-once+1@tuturuuu.com' where id=pg_temp.person(74);
delete from auth.users where id=pg_temp.person(74);
select is((select count(*) from private.canary_rules where private.canary_denial_key(email)='canary-once@tuturuuu.com'),
  1::bigint,'no duplicate for a renamed tag');
select pg_temp.signup(75,'canary-away@tuturuuu.com');
select private.canary_block(pg_temp.person(1),pg_temp.entry(91),'canary-away@tuturuuu.com');
update auth.users set email='canary-away@example.test' where id=pg_temp.person(75);
select pg_temp.signup(76,'canary-away+tag@example.test');
select private.canary_invite(pg_temp.person(1),pg_temp.entry(92),'canary-away+tag@example.test',now()+interval '1 day');
select private.canary_accept(pg_temp.person(76),pg_temp.entry(92));
select is(pg_temp.may(76),true,'current outside mailbox never spreads a denial');
delete from auth.users where id=pg_temp.person(75);
select pg_temp.signup(77,'canary-away@tuturuuu.com');
update auth.users set email='canary-again@example.test' where id=pg_temp.person(77);
delete from auth.users where id=pg_temp.person(77);
select ok(not exists (select from private.canary_blocks where email in
  ('canary-away@example.test','canary-again@example.test')),'outside addresses never become automatic blocks');
select ok(not exists (select from private.canary_rules where email in
  ('canary-away@example.test','canary-again@example.test')),'no retained outside rule on repeated deletion');

-- The linked account leaves its second team mailbox for a private address.
select pg_temp.signup(78,'canary-first@tuturuuu.com');
select private.canary_block(pg_temp.person(1),pg_temp.entry(94),'canary-first@tuturuuu.com');
update auth.users set email='canary-retired@example.test' where id=pg_temp.person(78);
select pg_temp.signup(79,'canary-first@tuturuuu.com');
select pg_temp.signup(80,'canary-middle+x@tuturuuu.com');
select is(pg_temp.may(80),true,'existing alias starts with team access');
update auth.users set email='canary-middle@tuturuuu.com' where id=pg_temp.person(79);
select is(pg_temp.may(80),false,'current mailbox covers existing alias');
update auth.users set email='canary-private@example.test' where id=pg_temp.person(79);
select pg_temp.signup(81,'canary-middle@tuturuuu.com');
select is(pg_temp.may(81),false,'new signup at the intermediate address is blocked');
select is(pg_temp.may(80),false,'existing alias stays blocked after departure');
update auth.users set email='canary-middle+new@tuturuuu.com' where id=pg_temp.person(81);
delete from auth.users where id=pg_temp.person(81);
select is((select count(*) from private.canary_rules where rule='blocked' and
  private.canary_denial_key(email)='canary-middle@tuturuuu.com'),1::bigint,'one block across tags and deletion');
select private.canary_unblock(pg_temp.person(1),pg_temp.entry(94));
select is(pg_temp.may(80),false,'intermediate block survives original lift for linked account');
select private.canary_unblock(pg_temp.person(1),id) from private.canary_rules where email='canary-middle@tuturuuu.com';
select is(pg_temp.may(80),true,'separate lift restores team access');

-- Reassignment and a tagged account leaving a shared mailbox in either order.
select pg_temp.signup(82,'canary-source@tuturuuu.com');
select pg_temp.signup(83,'canary-shared+x@tuturuuu.com');
select private.canary_block(pg_temp.person(1),pg_temp.entry(95),'canary-source@tuturuuu.com');
update auth.users set email='canary-shared@tuturuuu.com' where id=pg_temp.person(82);
select is(pg_temp.may(83),false,'tagged account denied through current mailbox');
update auth.users set email='canary-moved@tuturuuu.com' where id=pg_temp.person(83);
select is(pg_temp.may(83),false,'tagged account leaves first and stays blocked');
update auth.users set email='canary-left@tuturuuu.com' where id=pg_temp.person(82);
select is(pg_temp.may(83),false,'tagged account stays blocked after both leave');
select is((select count(*) from private.canary_rules where rule='blocked' and
  private.canary_denial_key(email)='canary-shared@tuturuuu.com'),1::bigint,'one shared block when tag leaves first');
select private.canary_unblock(pg_temp.person(1),pg_temp.entry(95));
select is(pg_temp.may(82),false,'remaining shared block still follows original owner');

select pg_temp.signup(84,'canary-source-two@tuturuuu.com');
select pg_temp.signup(85,'canary-shared-two+x@tuturuuu.com');
select private.canary_block(pg_temp.person(1),pg_temp.entry(96),'canary-source-two@tuturuuu.com');
update auth.users set email='canary-shared-two@tuturuuu.com' where id=pg_temp.person(84);
update auth.users set email='canary-left-two@tuturuuu.com' where id=pg_temp.person(84);
select is(pg_temp.may(85),false,'tagged account still denied when primary leaves first');
update auth.users set email='canary-moved-two@tuturuuu.com' where id=pg_temp.person(85);
select is(pg_temp.may(85),false,'tagged account leaves second and stays blocked');
select is((select count(*) from private.canary_rules where rule='blocked' and
  private.canary_denial_key(email)='canary-shared-two@tuturuuu.com'),1::bigint,'one shared block when primary leaves first');
select pg_temp.signup(86,'canary-shared-two@tuturuuu.com');
select is(pg_temp.may(86),false,'reassigned mailbox stays blocked');
update auth.users set email='canary-reassigned@tuturuuu.com' where id=pg_temp.person(86);
select is(pg_temp.may(86),false,'block follows the new owner after reassignment');

-- A broken Canary write path cannot intercept unrelated Auth edits.
create function pg_temp.fail_write() returns trigger language plpgsql as $$
begin raise exception 'fixture fault'; end $$;
create trigger fail_write before update on private.canary_rules
  for each statement execute function pg_temp.fail_write();
select throws_ok($$update private.canary_rules set actor=null where false$$,
  'P0001','fixture fault','fault control reaches Canary writes');
select pg_temp.signup(71,'canary-unrelated@example.test');
select lives_ok($$update auth.users set email='canary-elsewhere@example.test' where id=pg_temp.person(71)$$,
  'unrelated rename skips failed Canary writes');
select lives_ok($$delete from auth.users where id=pg_temp.person(71)$$,
  'unrelated deletion skips failed Canary writes');
drop trigger fail_write on private.canary_rules;

select * from finish();
rollback;
