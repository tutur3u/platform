begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(48);
select set_config('request.jwt.claims', '{}', true);

create function pg_temp.pid_for(n integer) returns uuid
language sql immutable strict as $$
  select ('a71a0000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.portal(actor integer, handle integer default null, partner text default 'easy')
returns jsonb language sql stable security invoker as $$
  select private.read_partner_parent_portal(partner, pg_temp.pid_for(actor), pg_temp.pid_for(handle))
$$;

grant execute on function pg_temp.pid_for(integer), pg_temp.portal(integer, integer, text) to service_role;

select ok(not has_function_privilege(role_name::name, 'private.read_partner_parent_portal(text,uuid,uuid)', 'execute'),
  role_name || ' cannot call the service RPC')
from (values ('anon'), ('authenticated')) roles(role_name);
select ok(relrowsecurity and not has_table_privilege('authenticated', oid, 'select,insert,update,delete')
    and not has_table_privilege('anon', oid, 'select,insert,update,delete')
    and has_table_privilege('service_role', oid, 'select')
    and not has_table_privilege('service_role', oid, 'insert,update,delete'),
    relname || ' is read-only for service and closed to clients')
from pg_class where relnamespace = 'private'::regnamespace
  and relname in ('parent_portal_partners','parent_portal_verifications','parent_portal_releases');

set local role authenticated;
select throws_ok('select private.read_partner_parent_portal(''easy'', null, null)',
  '42501', null, 'direct RPC is denied even with a supplied subject');
reset role;

-- Owner 1, parent 2, other parent 3, student accounts 4/5, unlinked 6.
insert into auth.users (id, raw_app_meta_data)
select pg_temp.pid_for(n), '{}' from generate_series(1, 6) n;
insert into public.users (id)
select pg_temp.pid_for(n) from generate_series(1, 6) n on conflict do nothing;
insert into public.workspaces (id, name, creator_id, personal, deleted)
select pg_temp.pid_for(n), 'Tenant ' || n, pg_temp.pid_for(1), false, false
from (values (10), (20)) t(n);
insert into public.workspace_users (id, ws_id, display_name, guardian, note) values
  (pg_temp.pid_for(11), pg_temp.pid_for(10), 'Sam', 'same', 'private address'),
  (pg_temp.pid_for(12), pg_temp.pid_for(10), 'Unrelated', 'same', 'private address'),
  (pg_temp.pid_for(21), pg_temp.pid_for(20), 'Other tenant', 'same', 'private address');
insert into public.workspace_user_linked_users (ws_id, platform_user_id, virtual_user_id)
select pg_temp.pid_for(ws), pg_temp.pid_for(student), pg_temp.pid_for(contact)
from (values (10,4,11),(10,5,12),(20,4,21)) t(ws,student,contact)
on conflict (platform_user_id,ws_id) do update set virtual_user_id = excluded.virtual_user_id;
insert into public.tulearn_parent_student_links
  (id, ws_id, parent_user_id, student_platform_user_id, student_workspace_user_id, status, accepted_at)
select pg_temp.pid_for(n), pg_temp.pid_for(ws), pg_temp.pid_for(parent), pg_temp.pid_for(student),
  pg_temp.pid_for(contact), 'active', now()
from (values (31,10,2,4,11),(32,10,3,5,12),(33,20,2,4,21),(34,10,6,4,11))
  t(n,ws,parent,student,contact);
insert into private.parent_portal_partners (partner, ws_id)
values ('easy', pg_temp.pid_for(10)), ('second', pg_temp.pid_for(20));
insert into private.parent_portal_verifications
  (id, partner, ws_id, link_id, parent_id, student_id, contact_id, accepted_at, verified_at, verified_by)
select pg_temp.pid_for(n+10), p.partner, l.ws_id, l.id, l.parent_user_id,
  l.student_platform_user_id, l.student_workspace_user_id, l.accepted_at, now(), pg_temp.pid_for(1)
from generate_series(31,33) n
join public.tulearn_parent_student_links l on l.id = pg_temp.pid_for(n)
join private.parent_portal_partners p on p.ws_id = l.ws_id;

select is(pg_temp.portal(2), '{"children":[]}'::jsonb, 'tenant disabled on creation');
update private.parent_portal_partners set enabled = true where partner in ('easy','second');
select is(pg_temp.portal(2), '{"children":[]}'::jsonb, 'education off fails closed');
set local role service_role;
select is((select status from public.put_workspace_secret_config(pg_temp.pid_for(10),'ENABLE_EDUCATION','true')),
  'ok', 'enable education in synthetic tenant 10');
select is((select status from public.put_workspace_secret_config(pg_temp.pid_for(20),'ENABLE_EDUCATION','true')),
  'ok', 'enable education in synthetic tenant 20');
select is(pg_temp.portal(2), jsonb_build_object('children', jsonb_build_array(
  jsonb_build_object('id',pg_temp.pid_for(41),'name','Sam'))), 'only the verified child, without internal fields');
select is(pg_temp.portal(2,43,'second') #>> '{child,name}', 'Other tenant', 'same parent in another partner');
select is(pg_temp.portal(2,43), '{"child":null}'::jsonb, 'foreign tenant handle is denied');
select is(pg_temp.portal(2,42), '{"child":null}'::jsonb, 'another family is denied');
select is(pg_temp.portal(3,41), '{"child":null}'::jsonb, 'handles are never bearer credentials');
select is(pg_temp.portal(6), '{"children":[]}'::jsonb, 'accepted link alone is insufficient');
select is(pg_temp.portal(1), '{"children":[]}'::jsonb, 'workspace owner has no implied parent rights');
select is(pg_temp.portal(4), '{"children":[]}'::jsonb, 'student account cannot act as parent');
select is(pg_temp.portal(2,41), jsonb_build_object(
  'child',jsonb_build_object('id',pg_temp.pid_for(41),'name','Sam'),
  'results','[]'::jsonb,'invoices','[]'::jsonb), 'valid link does not publish anything by itself');
reset role;

insert into public.user_suspensions (user_id, reason) values (pg_temp.pid_for(2), 'Synthetic suspension');
select is(pg_temp.portal(2,41), '{"child":null}'::jsonb, 'current suspension denies even on a cached session');
update public.user_suspensions set lifted_at = now() where user_id = pg_temp.pid_for(2);

insert into public.workspace_user_groups (id, ws_id, name, is_course_published, is_guest)
values (pg_temp.pid_for(50), pg_temp.pid_for(10), 'Reading', true, false);
insert into public.workspace_user_groups_users (group_id, user_id, role)
values (pg_temp.pid_for(50), pg_temp.pid_for(11), 'STUDENT');
insert into private.external_user_monthly_reports
  (id, user_id, group_id, title, content, feedback, score, manager_instruction, updated_at,
   generation_status, report_approval_status, approved_at, approved_by, delivery_status, delivered_at)
select pg_temp.pid_for(n), pg_temp.pid_for(11), pg_temp.pid_for(50),
  'Report ' || n, 'Completed', 'Well done', 8, 'Internal only', now(),
  'ready', stage::public.approval_status, case when stage = 'APPROVED' then now() end,
  case when stage = 'APPROVED' then pg_temp.pid_for(11) end, 'draft', null
from (values (51,'APPROVED'),(52,'PENDING'),(53,'APPROVED')) t(n,stage);
insert into public.course_tests (id, course_id, name, is_published, is_score_published)
values (pg_temp.pid_for(54), pg_temp.pid_for(50), 'Quiz', true, false);
insert into public.course_test_attempts (id, test_id, user_id, submitted_at, score)
values (pg_temp.pid_for(55), pg_temp.pid_for(54), pg_temp.pid_for(4), now(), 9);

insert into public.user_group_metrics (id, ws_id, group_id, name, unit)
values (pg_temp.pid_for(56), pg_temp.pid_for(10), pg_temp.pid_for(50), 'Reading mark', 'points');
insert into public.user_indicators (user_id, indicator_id, value)
values (pg_temp.pid_for(11), pg_temp.pid_for(56), 7);

insert into private.workspace_wallets (id, ws_id, name, currency)
values (pg_temp.pid_for(60), pg_temp.pid_for(10), 'Internal wallet', 'VND');
insert into public.transaction_categories (id, ws_id, name, is_expense)
values (pg_temp.pid_for(61), pg_temp.pid_for(10), 'Internal category', false);
insert into public.finance_invoices
  (id, ws_id, wallet_id, category_id, customer_id, price, total_diff, paid_amount, note, notice, created_at)
select pg_temp.pid_for(n), pg_temp.pid_for(10), pg_temp.pid_for(60), pg_temp.pid_for(61),
  pg_temp.pid_for(contact), 151, -1, 50, 'Internal note', 'Internal notice', now()
from (values (62,11),(63,12),(64,11)) t(n,contact);

-- A second partner teaches the very same platform student. Even an
-- incorrectly issued release for its quiz must not cross the course boundary.
insert into public.workspace_user_groups (id, ws_id, name, is_course_published, is_guest)
values (pg_temp.pid_for(90), pg_temp.pid_for(20), 'Other course', true, false);
insert into public.workspace_user_groups_users (group_id, user_id, role)
values (pg_temp.pid_for(90), pg_temp.pid_for(21), 'STUDENT');
insert into public.course_tests (id, course_id, name, is_published, is_score_published)
values (pg_temp.pid_for(91), pg_temp.pid_for(90), 'Other quiz', true, true);
insert into public.course_test_attempts (id, test_id, user_id, submitted_at, score)
values (pg_temp.pid_for(92), pg_temp.pid_for(91), pg_temp.pid_for(4), now(), 10);
insert into private.parent_portal_releases
  (id, verification_id, attempt_id, published_at, published_by, source_sha256)
select pg_temp.pid_for(n+100), pg_temp.pid_for(n), pg_temp.pid_for(92), now(), pg_temp.pid_for(1),
  sha256(convert_to(jsonb_build_array('Other quiz','10')::text, 'UTF8'))
from (values (41),(43)) t(n);
select is(pg_temp.portal(2,43,'second') #>> '{results,0,title}', 'Other quiz',
  'second partner publishes its own quiz');
select is(pg_temp.portal(2,41)->'results', '[]'::jsonb, 'foreign quiz and unreleased reports remain hidden');
select is(pg_temp.portal(2,41)->'invoices', '[]'::jsonb, 'invoices are private by default');
insert into private.parent_portal_releases
  (id, verification_id, report_id, report_revision, published_at, published_by)
select pg_temp.pid_for(n+20), pg_temp.pid_for(41), r.id, r.review_revision, now(), pg_temp.pid_for(1)
from generate_series(51,52) n join private.external_user_monthly_reports r on r.id = pg_temp.pid_for(n);
insert into private.parent_portal_releases
  (id, verification_id, attempt_id, published_at, published_by, source_sha256)
values (pg_temp.pid_for(75), pg_temp.pid_for(41), pg_temp.pid_for(55), now(), pg_temp.pid_for(1),
  sha256(convert_to(jsonb_build_array('Quiz','9')::text, 'UTF8')));
insert into private.parent_portal_releases
  (id, verification_id, invoice_id, published_at, published_by, source_sha256)
select pg_temp.pid_for(n+20), pg_temp.pid_for(41), pg_temp.pid_for(n), now(), pg_temp.pid_for(1),
  sha256(convert_to(jsonb_build_array('150','50','VND')::text, 'UTF8'))
from generate_series(62,63) n;

set local role service_role;
select is((pg_temp.portal(2,41) #> '{results,0}') - 'publishedAt', jsonb_build_object(
  'id', pg_temp.pid_for(71), 'title','Report 51','result','Completed','feedback','Well done','grade','8'),
  'only released report fields, excluding staff instructions');
select is(jsonb_array_length(pg_temp.portal(2,41)->'results'), 1,
  'unapproved report, unpublished grade and unshared report hidden');
select is((pg_temp.portal(2,41) #> '{invoices,0}') - 'publishedAt', jsonb_build_object(
  'id',pg_temp.pid_for(82),'amount','150','paidAmount','50','currency','VND'),
  'invoice amount includes rounding and exposes no staff fields');
select is(jsonb_array_length(pg_temp.portal(2,41)->'invoices'), 1,
  'wrong customer and unpublished invoice hidden');
reset role;

-- The other verified guardian of the same child gets distinct releases.
insert into private.parent_portal_verifications
  (id, partner, ws_id, link_id, parent_id, student_id, contact_id, accepted_at, verified_at, verified_by)
select pg_temp.pid_for(44), 'easy', ws_id, id, parent_user_id, student_platform_user_id,
  student_workspace_user_id, accepted_at, now(), pg_temp.pid_for(1)
from public.tulearn_parent_student_links where id = pg_temp.pid_for(34);
select is(pg_temp.portal(6,44), jsonb_build_object(
  'child',jsonb_build_object('id',pg_temp.pid_for(44),'name','Sam'),
  'results','[]'::jsonb,'invoices','[]'::jsonb), 'second guardian does not inherit releases');
select is(pg_temp.portal(6,41), '{"child":null}'::jsonb, 'even the same child has a guardian-specific handle');

update public.course_tests set is_score_published = true where id = pg_temp.pid_for(54);
select is(pg_temp.portal(2,41) #>> '{results,1,grade}', '9', 'released quiz grade visible');
insert into private.parent_portal_releases
  (id, verification_id, metric_id, published_at, published_by, source_sha256)
values (pg_temp.pid_for(76), pg_temp.pid_for(41), pg_temp.pid_for(56), now(), pg_temp.pid_for(1),
  sha256(convert_to(jsonb_build_array('Reading mark','7')::text, 'UTF8')));
select is(pg_temp.portal(2,41) #>> '{results,2,grade}', '7', 'gradebook mark released separately');
update public.user_indicators set value = 8 where indicator_id = pg_temp.pid_for(56);
select is(jsonb_array_length(pg_temp.portal(2,41)->'results'), 2, 'unpublished grade edit hidden');
update private.external_user_monthly_reports set feedback = 'Unreviewed edit' where id = pg_temp.pid_for(51);
select is(jsonb_array_length(pg_temp.portal(2,41)->'results'), 1, 'changed report revision withdrawn');
update public.workspace_user_groups set is_course_published = false where id = pg_temp.pid_for(50);
select is(pg_temp.portal(2,41)->'results', '[]'::jsonb, 'course withdrawal hides even released grades');
update public.finance_invoices set paid_amount = 60 where id = pg_temp.pid_for(62);
select is(pg_temp.portal(2,41)->'invoices', '[]'::jsonb, 'payment change requires fresh release');
update public.finance_invoices set paid_amount = 50 where id = pg_temp.pid_for(62);
select is(jsonb_array_length(pg_temp.portal(2,41)->'invoices'), 1, 'control before invoice withdrawal');
update private.parent_portal_releases set revoked_at = now() where id = pg_temp.pid_for(82);
select is(pg_temp.portal(2,41)->'invoices', '[]'::jsonb, 'invoice withdrawal takes effect on next read');
update public.tulearn_parent_student_links set accepted_at = now() + interval '1 second' where id = pg_temp.pid_for(31);
select is(pg_temp.portal(2,41), '{"child":null}'::jsonb, 'fresh acceptance cannot inherit old releases');
update public.tulearn_parent_student_links set accepted_at = null where id = pg_temp.pid_for(31);
select is(pg_temp.portal(2), '{"children":[]}'::jsonb, 'active status without acceptance is denied');
update public.tulearn_parent_student_links set accepted_at = now(), status = 'pending' where id = pg_temp.pid_for(31);
select is(pg_temp.portal(2,41), '{"child":null}'::jsonb, 'pending consent denied');
update public.tulearn_parent_student_links set status = 'active', revoked_at = now() where id = pg_temp.pid_for(31);
select is(pg_temp.portal(2,41), '{"child":null}'::jsonb, 'revocation timestamp overrides active status');
update public.tulearn_parent_student_links set status = 'revoked', revoked_at = null where id = pg_temp.pid_for(31);
select is(pg_temp.portal(2), '{"children":[]}'::jsonb, 'revoked link excluded from list');
select is(pg_temp.portal(6,44) #>> '{child,name}', 'Sam', 'other guardian retains their own consent');
update public.tulearn_parent_student_links set status = 'active' where id = pg_temp.pid_for(31);
update public.workspace_users set archived = true where id = pg_temp.pid_for(11);
select is(pg_temp.portal(2,41), '{"child":null}'::jsonb, 'archived contact denied');
update public.workspace_users set archived = false where id = pg_temp.pid_for(11);
select is(pg_temp.portal(2,41) #>> '{child,name}', 'Sam', 'control before unlink');
delete from public.workspace_user_linked_users where ws_id = pg_temp.pid_for(10) and platform_user_id = pg_temp.pid_for(4);
select is(pg_temp.portal(2,41), '{"child":null}'::jsonb, 'lost student identity binding denied');
select is(pg_temp.portal(2,43,'second') #>> '{child,name}', 'Other tenant', 'unlink leaves second tenant intact');
update private.parent_portal_verifications set revoked_at = now() where id = pg_temp.pid_for(43);
select is(pg_temp.portal(2,43,'second'), '{"child":null}'::jsonb, 'partner consent revocation takes effect');

select * from finish();
rollback;
