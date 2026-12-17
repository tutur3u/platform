begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(7);

insert into private.mail_domains (id, domain, status, inbound_provider, verified_at)
values (
  'e24c0000-0000-4000-8000-000000000001',
  'retained-spam.tuturuuu.com',
  'active', 'cloudflare', now()
);
insert into private.mail_mailboxes (id, domain_id, address, type, status)
select f.id, 'e24c0000-0000-4000-8000-000000000001', f.address, 'personal', 'disabled'
from (values
  ('e24c0000-0000-4000-8000-000000000002'::uuid, 'rules@retained-spam.tuturuuu.com'),
  ('e24c0000-0000-4000-8000-000000000003'::uuid, 'decisions@retained-spam.tuturuuu.com')
) as f(id, address);

select lives_ok(
  format($$select private.employee_retained_mailbox_content(%L, %L)$$,
    mailbox, 'e24c0000-0000-4000-8000-000000000004'),
  format('the retained mailbox catalog admits a mailbox without %s', label))
from (values
  ('e24c0000-0000-4000-8000-000000000002', 'spam rules'),
  ('e24c0000-0000-4000-8000-000000000003', 'spam decisions')
) as f(mailbox, label);

insert into private.mail_sender_spam_rules (mailbox_id, kind, value, verdict)
values ('e24c0000-0000-4000-8000-000000000002', 'domain', 'spam.example.com', 'spam');
insert into private.mail_threads (id, mailbox_id, subject)
values ('e24c0000-0000-4000-8000-000000000005', 'e24c0000-0000-4000-8000-000000000003', 'Fixture');
insert into private.mail_messages (id, mailbox_id, thread_id, direction, status, from_address)
values ('e24c0000-0000-4000-8000-000000000006', 'e24c0000-0000-4000-8000-000000000003',
  'e24c0000-0000-4000-8000-000000000005', 'inbound', 'received', 'sender@example.com');
insert into private.mail_spam_decisions (message_id, mailbox_id, mode, rule, outcome, policy_version)
values ('e24c0000-0000-4000-8000-000000000006', 'e24c0000-0000-4000-8000-000000000003',
  'shadow', 'model_unavailable', 'inbox', 'fixture');

select throws_ok(
  format($$select private.employee_retained_mailbox_content(%L, %L)$$,
    mailbox, 'e24c0000-0000-4000-8000-000000000004'),
  '23514', 'Retained mailbox foreign access or dependency',
  format('%s prevent retained mailbox adoption', label))
from (values
  ('e24c0000-0000-4000-8000-000000000002', 'spam rules'),
  ('e24c0000-0000-4000-8000-000000000003', 'spam decisions')
) as f(mailbox, label);

-- A decision filed under another mailbox is found through its message.
update private.mail_spam_decisions
set mailbox_id = 'e24c0000-0000-4000-8000-000000000002'
where message_id = 'e24c0000-0000-4000-8000-000000000006';
select throws_ok(
  $$select private.employee_retained_mailbox_content(
    'e24c0000-0000-4000-8000-000000000003', 'e24c0000-0000-4000-8000-000000000004')$$,
  '23514', 'Retained mailbox graph unavailable',
  'a decision about its message refuses adoption');

-- A foreign key the catalog does not list refuses every mailbox.
create table private.unlisted_mailbox_reference (
  mailbox_id uuid references private.mail_mailboxes(id)
);
select throws_ok(
  $$select private.employee_retained_mailbox_content(
    'e24c0000-0000-4000-8000-000000000002', 'e24c0000-0000-4000-8000-000000000004')$$,
  '23514', 'Retained mailbox catalog unavailable',
  'an unlisted mailbox reference refuses adoption');
drop table private.unlisted_mailbox_reference;
create table private.unlisted_message_reference (
  message_id uuid references private.mail_messages(id)
);
select throws_ok(
  $$select private.employee_retained_mailbox_content(
    'e24c0000-0000-4000-8000-000000000002', 'e24c0000-0000-4000-8000-000000000004')$$,
  '23514', 'Retained mailbox graph catalog unavailable',
  'an unlisted message reference refuses adoption');

select * from finish();
rollback;
