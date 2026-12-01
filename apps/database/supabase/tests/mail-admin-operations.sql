begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(32);

create temp table mail_admin_fixture_users (id uuid, email text, confirmed boolean);
insert into mail_admin_fixture_users values
  ('adc90000-0000-4000-8000-000000000001', 'mail-admin-actor-fixture@tuturuuu.com', true),
  ('adc90000-0000-4000-8000-000000000002', 'mail-admin-member-fixture@tuturuuu.com', true),
  ('adc90000-0000-4000-8000-000000000003', 'mail-admin-unconfirmed-fixture@tuturuuu.com', false);

insert into auth.users (id, email, email_confirmed_at, is_anonymous, raw_app_meta_data, raw_user_meta_data)
select id, email, case when confirmed then now() end, false, '{}', '{}' from mail_admin_fixture_users;
insert into auth.identities (id, provider_id, user_id, identity_data, provider)
select gen_random_uuid(), id::text, id, jsonb_build_object('sub', id::text, 'email', email), 'email'
from mail_admin_fixture_users;
insert into public.users (id, display_name) select id, email from mail_admin_fixture_users
on conflict (id) do nothing;
insert into public.workspaces (id, name, creator_id)
values ('00000000-0000-0000-0000-000000000000', 'Mail operator fixture root',
        'adc90000-0000-4000-8000-000000000001')
on conflict (id) do update set creator_id = excluded.creator_id;
insert into public.workspace_members (ws_id, user_id, type)
values ('00000000-0000-0000-0000-000000000000', 'adc90000-0000-4000-8000-000000000001', 'MEMBER')
on conflict (ws_id, user_id) do update set type = excluded.type;
update private.mail_domains set status = 'active', verified_at = now()
where domain = 'tuturuuu.com';

insert into private.mail_mailboxes (id, domain_id, address, type, status)
select fixtures.id, d.id, fixtures.address, fixtures.type, fixtures.status
from private.mail_domains d cross join (values
  ('adc90000-0000-4000-8000-000000000010'::uuid, 'mail-admin-shared-fixture@tuturuuu.com', 'shared', 'active'),
  ('adc90000-0000-4000-8000-000000000011'::uuid, 'mail-admin-disabled-fixture@tuturuuu.com', 'shared', 'disabled'),
  ('adc90000-0000-4000-8000-000000000012'::uuid, 'mail-admin-orphan-fixture@tuturuuu.com', 'personal', 'active')
) as fixtures(id, address, type, status)
where d.domain = 'tuturuuu.com';
insert into private.mail_mailbox_members (mailbox_id, user_id, role)
values ('adc90000-0000-4000-8000-000000000010', 'adc90000-0000-4000-8000-000000000001', 'owner');

insert into private.mail_inbound_jobs
  (provider, provider_message_id, receipt_recipients, status, payload, error_message, processed_at)
values
  ('cloudflare', 'mail-admin-malformed-fixture', array['mail-admin-shared-fixture@tuturuuu.com'],
    'quarantined', '{"synthetic":"content-marker"}', 'content-marker', now()),
  ('cloudflare', 'mail-admin-unrelated-fixture', array['mail-admin-unrelated-fixture@tuturuuu.com'],
    'failed', '{}', 'unrelated text', now());
insert into private.mail_messages
  (mailbox_id, direction, provider, provider_message_id, from_address, subject, body_text,
   delivery_route, observed_recipient, envelope_to, received_at)
values
  ('adc90000-0000-4000-8000-000000000010', 'inbound', 'ses', 'mail-admin-delivery-fixture',
   'sender@example.invalid', 'content-marker', 'content-marker', 'exact',
   'mail-admin-shared-fixture@tuturuuu.com', 'mail-admin-shared-fixture@tuturuuu.com', now());

create function pg_temp.operation(
  action text, recipient text default 'mail-admin-shared-fixture@tuturuuu.com',
  member text default null, apply boolean default false,
  actor uuid default 'adc90000-0000-4000-8000-000000000001',
  ensure_owner boolean default false
) returns jsonb language sql as $$
  select private.mail_admin_operation(actor, action, recipient, member, apply, ensure_owner);
$$;

select ok(not has_function_privilege('authenticated', 'private.mail_admin_operation(uuid,text,text,text,boolean,boolean)', 'execute'),
  'client roles cannot call the admin function');
select ok(has_function_privilege('service_role', 'private.mail_admin_operation(uuid,text,text,text,boolean,boolean)', 'execute'),
  'the Web server may execute the admin function');
select ok(not has_table_privilege('service_role', 'private.mail_admin_audit', 'select'),
  'the service role cannot enumerate the private audit');
select is(pg_temp.operation('inspect', actor => 'adc90000-0000-4000-8000-000000000002')->>'error',
  'forbidden', 'a verified account without root admin access is refused');
select is(pg_temp.operation('inspect', 'qa@other.tuturuuu.com')->>'error',
  'invalid_input', 'a subdomain recipient is refused');
select is(pg_temp.operation('grant', 'mail-admin-absent-fixture@tuturuuu.com', 'mail-admin-member-fixture@tuturuuu.com')->>'error',
  'mailbox_not_found', 'grant never provisions a mailbox');
select is(pg_temp.operation('grant', 'mail-admin-disabled-fixture@tuturuuu.com', 'mail-admin-member-fixture@tuturuuu.com')->>'error',
  'mailbox_ineligible', 'grant does not reactivate disabled mailboxes');
select is(pg_temp.operation('grant', 'mail-admin-orphan-fixture@tuturuuu.com', 'mail-admin-member-fixture@tuturuuu.com')->>'error',
  'mailbox_ineligible', 'grant does not bypass personal-mailbox ownership recovery');
select is(pg_temp.operation('grant', member => 'mail-admin-unconfirmed-fixture@tuturuuu.com')->>'error',
  'member_ineligible', 'unconfirmed Auth accounts are refused');

insert into private.employee_creation_intents (user_id, staff_email, managed_name, actor_id)
values ('adc90000-0000-4000-8000-000000000090', 'mail-admin-pending-fixture@tuturuuu.com',
  'Mail QA pending', 'adc90000-0000-4000-8000-000000000001');
select is(pg_temp.operation('grant', 'mail-admin-pending-fixture@tuturuuu.com', 'mail-admin-member-fixture@tuturuuu.com')->>'error',
  'employee_mailbox', 'grant refuses a reserved employee address');
select is(pg_temp.operation('inspect', 'mail-admin-pending-fixture@tuturuuu.com')->>'employeeRoute',
  'unavailable', 'inspection identifies a fenced employee route without exposing the employee record');

create temp table mail_admin_fixture_inspection as select pg_temp.operation('inspect') as result;
select is((select result#>>'{mailbox,members,0,role}' from mail_admin_fixture_inspection), 'owner',
  'inspect returns the mailbox member role');
select is((select result#>>'{mailbox,ownerIds,0}' from mail_admin_fixture_inspection),
  'adc90000-0000-4000-8000-000000000001', 'inspect identifies the owner');
select ok((select result->'recentRouting' @> '[{"stage":"delivery","outcome":"exact"},{"stage":"job","outcome":"quarantined"}]'
    and jsonb_array_length(result->'recentRouting') = 2
    and result::text not like '%content-marker%' and result::text not like '%sender@example.invalid%'
  from mail_admin_fixture_inspection), 'routing is bounded to the exact recipient and omits content');
select is((select count(*) from private.mail_admin_audit where
  address = 'mail-admin-shared-fixture@tuturuuu.com' and operation = 'inspect'), 1::bigint, 'inspection is audited');

select is(pg_temp.operation('grant', member => 'mail-admin-member-fixture@tuturuuu.com')->>'outcome',
  'would_grant', 'default grant previews');
select ok(not exists(select 1 from private.mail_mailbox_members where
  mailbox_id = 'adc90000-0000-4000-8000-000000000010' and user_id = 'adc90000-0000-4000-8000-000000000002')
  and not exists (select 1 from private.mail_admin_audit where
    mailbox_id = 'adc90000-0000-4000-8000-000000000010' and operation = 'grant'),
  'preview changes neither membership nor durable grant audit');
select is(pg_temp.operation('grant', member => 'adc90000-0000-4000-8000-000000000002', apply => true)->>'outcome',
  'granted', 'apply adds the resolved viewer');
select is(pg_temp.operation('grant', member => 'adc90000-0000-4000-8000-000000000002', apply => true)->>'outcome',
  'already_member', 'repeating apply is idempotent');
select ok(pg_temp.operation('grant', member => 'mail-admin-actor-fixture@tuturuuu.com', apply => true)->>'role' = 'owner'
  and (select count(*) from private.mail_admin_audit where
    mailbox_id = 'adc90000-0000-4000-8000-000000000010' and operation = 'grant') = 1,
  'one grant audit is recorded and the existing owner role is preserved');

select is(pg_temp.operation('grant', member => 'mail-admin-member-fixture@tuturuuu.com', ensure_owner => true)->>'error',
  'owner_address_mismatch', 'ensure owner requires the verified account to match the address');
select is(pg_temp.operation('grant', 'mail-admin-member-fixture@tuturuuu.com',
  'mail-admin-member-fixture@tuturuuu.com', ensure_owner => true)->>'outcome', 'would_provision',
  'preview identifies a missing exact personal mailbox');
select ok(not exists(select 1 from private.mail_mailboxes where address = 'mail-admin-member-fixture@tuturuuu.com'),
  'ensure-owner preview does not create the mailbox');
select is(pg_temp.operation('grant', 'mail-admin-member-fixture@tuturuuu.com',
  'adc90000-0000-4000-8000-000000000002', true, ensure_owner => true)->>'outcome', 'provisioned',
  'apply provisions the exact address and owner');
select ok(pg_temp.operation('grant', 'mail-admin-member-fixture@tuturuuu.com',
    'adc90000-0000-4000-8000-000000000002', true, ensure_owner => true)->>'outcome' = 'already_member'
  and (select count(*) from private.mail_admin_audit where
    address = 'mail-admin-member-fixture@tuturuuu.com' and operation = 'ensure_owner') = 1,
  'ensure-owner retries preserve the sole owner and single audit');

-- Local parts accept every character of the mailbox address constraint.
select is(pg_temp.operation('inspect', 'mail-admin_underscore-fixture@tuturuuu.com')->>'address',
  'mail-admin_underscore-fixture@tuturuuu.com', 'inspection accepts an underscore in the local part');
select is(pg_temp.operation('inspect', 'Mail-Admin-Fixture@tuturuuu.com')->>'error',
  'invalid_input', 'a non-normalized address is refused');

-- Employee-bound and ambiguous mailboxes fail closed on every grant.
insert into private.mail_mailboxes (id, domain_id, address, type, status, created_by)
select fixtures.id, d.id, fixtures.address, 'personal', 'active', fixtures.creator
from private.mail_domains d cross join (values
  ('adc90000-0000-4000-8000-000000000020'::uuid, 'mail-admin-bound_fixture@tuturuuu.com',
    'adc90000-0000-4000-8000-000000000003'::uuid),
  ('adc90000-0000-4000-8000-000000000021'::uuid, 'mail-admin-adopted_fixture@tuturuuu.com',
    'adc90000-0000-4000-8000-000000000003'::uuid),
  ('adc90000-0000-4000-8000-000000000022'::uuid, 'mail-admin-actor-fixture@tuturuuu.com',
    'adc90000-0000-4000-8000-000000000001'::uuid)
) as fixtures(id, address, creator)
where d.domain = 'tuturuuu.com';
insert into private.infrastructure_employees (user_id, staff_email, managed_name, mailbox_id)
values ('adc90000-0000-4000-8000-000000000003', 'mail-admin-bound-staff-fixture@tuturuuu.com',
  'Mail QA bound', 'adc90000-0000-4000-8000-000000000020');
insert into private.employee_mailbox_adoptions (operation_id, request, mailbox_id, snapshot,
  content_snapshot, ownership_confirmed)
values (gen_random_uuid(), '{}', 'adc90000-0000-4000-8000-000000000021', repeat('a', 64), '', true);
insert into private.mail_mailbox_members (mailbox_id, user_id, role) values
  ('adc90000-0000-4000-8000-000000000022', 'adc90000-0000-4000-8000-000000000001', 'owner'),
  ('adc90000-0000-4000-8000-000000000022', 'adc90000-0000-4000-8000-000000000002', 'owner');

select is(pg_temp.operation('grant', 'mail-admin-bound_fixture@tuturuuu.com',
  'adc90000-0000-4000-8000-000000000002')->>'error', 'employee_mailbox',
  'a mailbox bound to an employee record is refused by address-independent identity');
select is(pg_temp.operation('grant', 'mail-admin-adopted_fixture@tuturuuu.com',
  'adc90000-0000-4000-8000-000000000002', true)->>'error', 'employee_mailbox',
  'an adopted employee mailbox is refused on apply');
select is(pg_temp.operation('grant', 'mail-admin-actor-fixture@tuturuuu.com',
  'adc90000-0000-4000-8000-000000000002')->>'error', 'owner_conflict',
  'a personal mailbox with an owner other than its creator fails closed');

-- A ban takes effect for the writer path.
update auth.users set banned_until = now() + interval '1 day'
where id = 'adc90000-0000-4000-8000-000000000001';
select ok(not private.mail_admin_actor_verified('adc90000-0000-4000-8000-000000000001'),
  'a banned operator is not verified');
select is(pg_temp.operation('grant', member => 'adc90000-0000-4000-8000-000000000003', apply => true)->>'error',
  'forbidden', 'a banned operator cannot apply a grant');

select * from finish();
rollback;
