begin;
select plan(24);

select has_table('private', 'mail_sender_spam_rules', 'spam rules table exists');
select has_table('private', 'mail_spam_decisions', 'spam decisions table exists');

select ok(
  (select bool_and(relrowsecurity) from pg_class
   where oid in (
     'private.mail_sender_spam_rules'::regclass,
     'private.mail_spam_decisions'::regclass
   )),
  'row level security is on for both tables'
);

select ok(
  not has_table_privilege(r.role, t.name, 'select, insert, update, delete'),
  format('%s has no access to %s', r.role, t.name)
)
from (values ('anon'), ('authenticated')) as r(role)
cross join (values
  ('private.mail_sender_spam_rules'), ('private.mail_spam_decisions')
) as t(name);

select ok(
  has_table_privilege('service_role', 'private.mail_sender_spam_rules', 'insert')
    and has_table_privilege('service_role', 'private.mail_spam_decisions', 'insert'),
  'the service role writes rules and decisions'
);

insert into private.mail_mailboxes (id, domain_id, address, type, status)
select '5a1b0001-0000-4000-8000-0000000000b1', d.id, 'spam-filter-fixture@tuturuuu.com',
  'shared', 'active'
from private.mail_domains d where d.domain = 'tuturuuu.com';

select lives_ok(
  $$ insert into private.mail_sender_spam_rules (mailbox_id, kind, value, verdict)
     values ('5a1b0001-0000-4000-8000-0000000000b1', 'address', 'a@b.test', 'spam') $$,
  'a canonical address rule is stored'
);
select throws_ok(
  $$ insert into private.mail_sender_spam_rules (mailbox_id, kind, value, verdict)
     values ('5a1b0001-0000-4000-8000-0000000000b1', 'address', 'a@b.test', 'not_spam') $$,
  '23505', null, 'one rule per mailbox and sender'
);
select throws_ok(
  $$ insert into private.mail_sender_spam_rules (mailbox_id, kind, value, verdict)
     values ('5a1b0001-0000-4000-8000-0000000000b1', 'address', 'A@B.test', 'spam') $$,
  '23514', null, 'rule values are lowercase'
);
select throws_ok(
  $$ insert into private.mail_sender_spam_rules (mailbox_id, kind, value, verdict)
     values ('5a1b0001-0000-4000-8000-0000000000b1', 'domain', 'a@b.test', 'spam') $$,
  '23514', null, 'a domain rule rejects an address'
);

select ok(
  not has_table_privilege(r.role, 'private.mail_spam_classifier_usage', 'select, insert, update, delete')
    and not has_function_privilege(r.role, 'private.claim_mail_spam_classifier_call(integer)', 'execute'),
  format('%s cannot read or claim classifier calls', r.role)
)
from (values ('anon'), ('authenticated')) as r(role);
select ok(
  (select relrowsecurity from pg_class
   where oid = 'private.mail_spam_classifier_usage'::regclass),
  'row level security is on for the usage table'
);
set local role service_role;
delete from private.mail_spam_classifier_usage;
select is(private.claim_mail_spam_classifier_call(2), true, 'the first call of the day is allowed');
select is(private.claim_mail_spam_classifier_call(2), true, 'a call up to the limit is allowed');
select is(private.claim_mail_spam_classifier_call(2), false, 'a call past the limit is refused');
select is((select calls from private.mail_spam_classifier_usage), 2, 'a refused call is not counted');
select is(private.claim_mail_spam_classifier_call(0), false, 'a zero limit refuses every call');
select is(private.claim_mail_spam_classifier_call(null), false, 'a missing limit refuses every call');
update private.mail_spam_classifier_usage set day = day - 1;
select is(private.claim_mail_spam_classifier_call(2), true, 'a new day starts from zero');
reset role;
select col_is_null('private', 'mail_spam_decisions', 'sender_aligned', 'sender authentication is optional');
select col_is_unique('private', 'mail_spam_decisions', 'message_id', 'one decision per message');

select * from finish();
rollback;
