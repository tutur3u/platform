begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(6);

-- A disabled personal mailbox that kept its holder as the only owner member.
insert into auth.users (id, email, email_confirmed_at, created_at, raw_app_meta_data, raw_user_meta_data)
select id, id::text || chr(64) || 'tuturuuu.com', now(), now() - interval '1 hour', '{}'::jsonb, '{}'::jsonb
from unnest(array['5e7a1000-0000-4000-8000-000000000001'::uuid]) as fixture(id);

insert into private.mail_mailboxes (id, address, domain_id, status, created_by)
select '5e7a1000-0000-4000-8000-000000000010', u.email, d.id, 'disabled', u.id
from auth.users u
join private.mail_domains d on d.domain = split_part(u.email, chr(64), 2)
where u.id = '5e7a1000-0000-4000-8000-000000000001';

insert into private.mail_mailbox_members (id, mailbox_id, user_id, role, created_by)
values ('5e7a1000-0000-4000-8000-000000000020', '5e7a1000-0000-4000-8000-000000000010',
  '5e7a1000-0000-4000-8000-000000000001', 'owner', '5e7a1000-0000-4000-8000-000000000001');

select lives_ok(
  $$select private.restore_retained_personal_mailbox('5e7a1000-0000-4000-8000-000000000001', '5e7a1000-0000-4000-8000-000000000010')$$,
  'a mailbox with a retained owner membership is restored'
);
select results_eq(
  $$select m.status, m.ws_id, member.id, member.role
    from private.mail_mailboxes m
    join private.mail_mailbox_members member on member.mailbox_id = m.id
    where m.id = '5e7a1000-0000-4000-8000-000000000010'$$,
  $$select 'active'::text, w.id, '5e7a1000-0000-4000-8000-000000000020'::uuid, 'owner'::text
    from public.workspaces w
    where w.creator_id = '5e7a1000-0000-4000-8000-000000000001' and w.personal$$,
  'the same membership stays the only owner and the personal workspace is linked'
);
select is(
  (select previous_member_ids from private.mail_mailbox_restorations
    where mailbox_id = '5e7a1000-0000-4000-8000-000000000010'),
  array['5e7a1000-0000-4000-8000-000000000001'::uuid],
  'the receipt records the pre-existing membership'
);

select lives_ok(
  $$select private.rollback_retained_personal_mailbox_restoration('5e7a1000-0000-4000-8000-000000000001')$$,
  'the restoration is rolled back'
);
select results_eq(
  $$select m.status, m.created_by, m.ws_id, member.id, member.role, member.created_by
    from private.mail_mailboxes m
    join private.mail_mailbox_members member on member.mailbox_id = m.id
    where m.id = '5e7a1000-0000-4000-8000-000000000010'$$,
  $$values ('disabled'::text, '5e7a1000-0000-4000-8000-000000000001'::uuid, null::uuid,
    '5e7a1000-0000-4000-8000-000000000020'::uuid, 'owner'::text, '5e7a1000-0000-4000-8000-000000000001'::uuid)$$,
  'rollback keeps the owner membership and unlinks the workspace'
);
select is(
  (select count(*) from private.mail_mailbox_restorations
    where mailbox_id = '5e7a1000-0000-4000-8000-000000000010'),
  0::bigint, 'rollback consumes the receipt'
);

select * from finish();
rollback;
