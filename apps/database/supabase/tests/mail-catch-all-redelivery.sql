begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(25);

create temp table redelivery_fixture_users (id uuid, email text);
insert into redelivery_fixture_users values
  ('adc95000-0000-4000-8000-000000000001', 'redelivery-actor-fixture@tuturuuu.com'),
  ('adc95000-0000-4000-8000-000000000002', 'an-redelivery@tuturuuu.com'),
  ('adc95000-0000-4000-8000-000000000003', 'redelivery-reader-fixture@tuturuuu.com');

insert into auth.users (id, email, email_confirmed_at, is_anonymous, raw_app_meta_data, raw_user_meta_data)
select id, email, now(), false, '{}', '{}' from redelivery_fixture_users;
insert into auth.identities (id, provider_id, user_id, identity_data, provider)
select gen_random_uuid(), id::text, id, jsonb_build_object('sub', id::text, 'email', email), 'email'
from redelivery_fixture_users;
insert into public.users (id, display_name) select id, email from redelivery_fixture_users
on conflict (id) do nothing;
insert into public.workspaces (id, name, creator_id)
values ('00000000-0000-0000-0000-000000000000', 'Redelivery fixture root',
        'adc95000-0000-4000-8000-000000000001')
on conflict (id) do update set creator_id = excluded.creator_id;
insert into public.workspace_members (ws_id, user_id, type)
values ('00000000-0000-0000-0000-000000000000', 'adc95000-0000-4000-8000-000000000001', 'MEMBER')
on conflict (ws_id, user_id) do update set type = excluded.type;
update private.mail_domains set status = 'active', verified_at = now()
where domain = 'tuturuuu.com';

insert into private.mail_mailboxes (id, domain_id, address, type, status, created_by)
select fixtures.id, d.id, fixtures.address, fixtures.type, fixtures.status, fixtures.owner
from private.mail_domains d cross join (values
  ('adc95000-0000-4000-8000-000000000010'::uuid, 'redelivery-catchall-fixture@tuturuuu.com', 'shared', 'active', null::uuid),
  ('adc95000-0000-4000-8000-000000000020'::uuid, 'an-redelivery@tuturuuu.com', 'personal', 'active', 'adc95000-0000-4000-8000-000000000002'::uuid),
  ('adc95000-0000-4000-8000-000000000021'::uuid, 'redelivery-disabled-fixture@tuturuuu.com', 'personal', 'disabled', null),
  ('adc95000-0000-4000-8000-000000000022'::uuid, 'redelivery-orphan-fixture@tuturuuu.com', 'personal', 'active', null),
  ('adc95000-0000-4000-8000-000000000023'::uuid, 'redelivery-pending-fixture@tuturuuu.com', 'personal', 'active', null)
) as fixtures(id, address, type, status, owner)
where d.domain = 'tuturuuu.com';
insert into private.mail_mailbox_members (mailbox_id, user_id, role) values
  ('adc95000-0000-4000-8000-000000000010', 'adc95000-0000-4000-8000-000000000001', 'owner'),
  ('adc95000-0000-4000-8000-000000000010', 'adc95000-0000-4000-8000-000000000003', 'viewer'),
  ('adc95000-0000-4000-8000-000000000020', 'adc95000-0000-4000-8000-000000000002', 'owner')
on conflict (mailbox_id, user_id) do nothing;

insert into private.mail_raw_messages (id, provider, provider_message_id, sha256, status)
values
  ('adc95000-0000-4000-8000-000000000050', 'cloudflare', 'redelivery-raw-own', repeat('a', 64), 'imported'),
  ('adc95000-0000-4000-8000-000000000051', 'cloudflare', 'redelivery-raw-lookalike', repeat('b', 64), 'imported');

insert into private.mail_messages
  (id, mailbox_id, direction, provider, provider_message_id, internet_message_id, raw_message_id,
   from_address, subject, delivery_route, envelope_to, status, received_at)
values
  ('adc95000-0000-4000-8000-000000000030', 'adc95000-0000-4000-8000-000000000010', 'inbound', 'cloudflare',
   'redelivery-own', 'own@fixture', 'adc95000-0000-4000-8000-000000000050', 'sender@example.invalid',
   'fixture', 'catch_all', 'an-redelivery@tuturuuu.com', 'received', now()),
  ('adc95000-0000-4000-8000-000000000031', 'adc95000-0000-4000-8000-000000000010', 'inbound', 'cloudflare',
   'redelivery-lookalike', 'lookalike@fixture', 'adc95000-0000-4000-8000-000000000051', 'sender@example.invalid',
   'fixture', 'catch_all', 'dan-redelivery@tuturuuu.com', 'received', now());

insert into private.mail_stored_objects
  (id, mailbox_id, message_id, provider, bucket_name, object_key, object_kind, content_type, size_bytes, sha256)
values ('adc95000-0000-4000-8000-000000000070', 'adc95000-0000-4000-8000-000000000010',
  'adc95000-0000-4000-8000-000000000030', 'r2', 'redelivery-fixture', 'redelivery-fixture/raw.eml',
  'raw_mime', 'message/rfc822', 1, repeat('a', 64));

create function pg_temp.target(
  recipient text default 'an-redelivery@tuturuuu.com',
  actor uuid default 'adc95000-0000-4000-8000-000000000001'
) returns jsonb language sql as $$
  select private.mail_redelivery_target(actor, recipient);
$$;
create function pg_temp.record(
  source uuid default 'adc95000-0000-4000-8000-000000000030',
  actor uuid default 'adc95000-0000-4000-8000-000000000001',
  copy uuid default 'adc95000-0000-4000-8000-000000000040'
) returns jsonb language sql as $$
  select private.record_mail_redelivery(
    actor, 'adc95000-0000-4000-8000-000000000099', 'an-redelivery@tuturuuu.com',
    source, copy);
$$;

select ok(
  not has_function_privilege('authenticated', 'private.mail_redelivery_target(uuid,text)', 'execute')
  and not has_function_privilege('anon', 'private.record_mail_redelivery(uuid,uuid,text,uuid,uuid)', 'execute')
  and not has_function_privilege('authenticated', 'private.record_mail_redelivery(uuid,uuid,text,uuid,uuid)', 'execute'),
  'client roles cannot call the redelivery functions');
select ok(
  has_function_privilege('service_role', 'private.mail_redelivery_target(uuid,text)', 'execute')
  and has_function_privilege('service_role', 'private.record_mail_redelivery(uuid,uuid,text,uuid,uuid)', 'execute'),
  'the Mail server may call them');
select ok(
  has_table_privilege('service_role', 'private.mail_redelivery_audit', 'select')
  and not has_table_privilege('service_role', 'private.mail_redelivery_audit', 'insert')
  and not has_table_privilege('service_role', 'private.mail_redelivery_audit', 'update')
  and not has_table_privilege('service_role', 'private.mail_redelivery_audit', 'delete')
  and not has_table_privilege('authenticated', 'private.mail_redelivery_audit', 'select'),
  'the audit is written only through the recording function');

select is(pg_temp.target(actor => 'adc95000-0000-4000-8000-000000000003')->>'error',
  'forbidden', 'a verified account without root admin access is refused');
select is(pg_temp.target(actor => null)->>'error', 'forbidden', 'a missing actor is refused');
select is(pg_temp.target('an-redelivery@other.test')->>'error', 'invalid_input',
  'only managed addresses are accepted');
select is(pg_temp.target('n-redelivery@tuturuuu.com')->>'error', 'mailbox_not_found',
  'a partial address names no mailbox');
select is(pg_temp.target('redelivery-disabled-fixture@tuturuuu.com')->>'error', 'mailbox_ineligible',
  'a disabled mailbox is refused');
select is(pg_temp.target('redelivery-orphan-fixture@tuturuuu.com')->>'error', 'identity_unverified',
  'a personal mailbox without a proven owner is refused');

insert into private.employee_creation_intents (user_id, staff_email, managed_name, actor_id)
values ('adc95000-0000-4000-8000-000000000090', 'redelivery-pending-fixture@tuturuuu.com',
  'Redelivery pending', 'adc95000-0000-4000-8000-000000000001');
select is(pg_temp.target('redelivery-pending-fixture@tuturuuu.com')->>'error', 'mailbox_ineligible',
  'an employee address that is not active yet is refused');
select is(pg_temp.target()->>'mailboxId', 'adc95000-0000-4000-8000-000000000020',
  'the proven active personal mailbox is the target');

select is(pg_temp.record('adc95000-0000-4000-8000-000000000031')->>'error', 'source_ineligible',
  'mail for a look-alike recipient is never recorded or archived');
select is(pg_temp.record()->>'error', 'delivery_unverified',
  'nothing is archived before the target copy exists');

insert into private.mail_labels (id, mailbox_id, name, slug, kind)
values ('adc95000-0000-4000-8000-000000000060', 'adc95000-0000-4000-8000-000000000020', 'Inbox', 'inbox', 'system')
on conflict (mailbox_id, slug) do nothing;

-- Same Message-ID, sender and subject in the target inbox, but other bytes.
insert into private.mail_raw_messages (id, provider, provider_message_id, sha256, status)
values ('adc95000-0000-4000-8000-000000000052', 'cloudflare', 'redelivery-raw-other', repeat('c', 64), 'imported');
insert into private.mail_messages
  (id, mailbox_id, direction, provider, provider_message_id, internet_message_id, raw_message_id,
   from_address, subject, delivery_route, envelope_to, status, received_at)
values ('adc95000-0000-4000-8000-000000000041', 'adc95000-0000-4000-8000-000000000020', 'inbound',
  'cloudflare', 'redelivery-look-alike', 'own@fixture', 'adc95000-0000-4000-8000-000000000052',
  'sender@example.invalid', 'fixture', 'exact', 'an-redelivery@tuturuuu.com', 'received', now());
insert into private.mail_message_labels (message_id, label_id)
select 'adc95000-0000-4000-8000-000000000041', id from private.mail_labels
where mailbox_id = 'adc95000-0000-4000-8000-000000000020' and slug = 'inbox';
select is(pg_temp.record(copy => 'adc95000-0000-4000-8000-000000000041')->>'error',
  'delivery_unverified', 'matching Message-ID, sender and subject prove no delivery');
select ok(not exists (select 1 from private.mail_redelivery_audit)
  and not exists (select 1 from private.mail_message_user_state
    where message_id = 'adc95000-0000-4000-8000-000000000030'),
  'a look-alike archives nothing');
update private.mail_messages set internet_message_id = null
where id = 'adc95000-0000-4000-8000-000000000041';
select is(pg_temp.record(copy => 'adc95000-0000-4000-8000-000000000041')->>'error',
  'delivery_unverified', 'a copy with no Message-ID and other bytes proves no delivery');
delete from private.mail_messages where id = 'adc95000-0000-4000-8000-000000000041';

insert into private.mail_messages
  (id, mailbox_id, direction, provider, provider_message_id, internet_message_id, raw_message_id,
   from_address, subject, delivery_route, envelope_to, status, received_at)
values ('adc95000-0000-4000-8000-000000000040', 'adc95000-0000-4000-8000-000000000020', 'inbound',
  'cloudflare', 'redelivery-delivered', 'own@fixture', 'adc95000-0000-4000-8000-000000000050',
  'sender@example.invalid', 'fixture', 'exact', 'an-redelivery@tuturuuu.com', 'received', now());
select is(pg_temp.record()->>'error', 'delivery_unverified',
  'a copy without an inbox label is not a delivery');

insert into private.mail_message_labels (message_id, label_id)
select 'adc95000-0000-4000-8000-000000000040', id from private.mail_labels
where mailbox_id = 'adc95000-0000-4000-8000-000000000020' and slug = 'inbox';

select is(pg_temp.record(actor => 'adc95000-0000-4000-8000-000000000003')->>'error', 'forbidden',
  'recording re-verifies the operator');
select ok(not exists (select 1 from private.mail_redelivery_audit)
  and not exists (select 1 from private.mail_message_user_state
    where message_id = 'adc95000-0000-4000-8000-000000000030'),
  'refusals write no audit and archive nothing');

select is(pg_temp.record(), '{"outcome":"recorded","archivedMembers":2}'::jsonb,
  'a verified delivery is recorded and archived for both members');
select ok(exists (select 1 from private.mail_redelivery_audit where
    actor_id = 'adc95000-0000-4000-8000-000000000001'
    and operation_id = 'adc95000-0000-4000-8000-000000000099'
    and target_mailbox_id = 'adc95000-0000-4000-8000-000000000020'
    and target_message_id = 'adc95000-0000-4000-8000-000000000040'
    and source_mailbox_id = 'adc95000-0000-4000-8000-000000000010'
    and source_message_id = 'adc95000-0000-4000-8000-000000000030'
    and raw_sha256 = repeat('a', 64) and cardinality(archived_member_ids) = 2
    and created_at is not null),
  'the audit row names actor, operation, mailboxes, messages and digest');
select is((select count(*) from private.mail_message_user_state where
  message_id = 'adc95000-0000-4000-8000-000000000030' and archived_at is not null), 2::bigint,
  'the catch-all copy is archived per member');
select ok(exists (select 1 from private.mail_stored_objects where
  id = 'adc95000-0000-4000-8000-000000000070'
  and mailbox_id = 'adc95000-0000-4000-8000-000000000020'
  and message_id = 'adc95000-0000-4000-8000-000000000040'),
  'the stored MIME follows the recipient copy');
select ok(exists (select 1 from private.mail_messages
  where id = 'adc95000-0000-4000-8000-000000000030' and delivery_route = 'catch_all'),
  'the catch-all message itself is kept');
select ok(pg_temp.record()->>'outcome' = 'already_recorded'
  and (select count(*) from private.mail_redelivery_audit) = 1,
  'a repeat adds no second audit row');

select * from finish();
rollback;
