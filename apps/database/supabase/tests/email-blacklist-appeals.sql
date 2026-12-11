begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(39);

select is(
  (select count(*)::integer
   from pg_catalog.pg_tables
   where schemaname = 'private'
     and tablename in (
       'email_blacklist_appeals',
       'email_blacklist_appeal_events',
       'email_appeal_transport_control',
       'email_appeal_feedback',
       'email_appeal_provider_status',
       'email_appeal_inventory_reservations',
       'email_appeal_report_dispatches'
     )),
  7,
  'all appeal tables exist in the private schema'
);

select ok(
  (select bool_and(c.relrowsecurity)
   from pg_catalog.pg_class c
   join pg_catalog.pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'private'
     and c.relkind = 'r'
     and (c.relname like 'email_blacklist_appeal%' or c.relname like 'email_appeal_%')),
  'row level security is enabled on every appeal table'
);

select ok(
  (select bool_and(
     not has_table_privilege('anon', c.oid, 'SELECT')
     and not has_table_privilege('authenticated', c.oid, 'SELECT')
     and not has_table_privilege('authenticated', c.oid, 'INSERT')
     and not has_table_privilege('authenticated', c.oid, 'UPDATE')
     and has_table_privilege('service_role', c.oid, 'SELECT')
   )
   from pg_catalog.pg_class c
   join pg_catalog.pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'private'
     and c.relkind = 'r'
     and (c.relname like 'email_blacklist_appeal%' or c.relname like 'email_appeal_%')),
  'clients have no table access and the service role can read'
);

select ok(
  (select count(*) >= 15
   from pg_catalog.pg_proc p
   join pg_catalog.pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname like 'email_appeal_%'),
  'the appeal RPCs exist'
);

select ok(
  (select bool_and(
     p.prosecdef
     and not has_function_privilege('anon', p.oid, 'EXECUTE')
     and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
     and has_function_privilege('service_role', p.oid, 'EXECUTE')
     and exists (
       select 1 from unnest(p.proconfig) as setting
       where setting = 'search_path=pg_catalog, pg_temp'
     )
   )
   from pg_catalog.pg_proc p
   join pg_catalog.pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname like 'email_appeal_%'),
  'appeal RPCs are pinned definers callable only by the service role'
);

-- Flag-off parity: a workspace without the secret keeps get_email_block_statuses
-- semantics, so bounce history and manual un-blacklisting behave as before.
insert into public.email_blacklist (entry_type, value, reason)
values
  ('email', 'appeal-listed@example.com', 'manual'),
  ('domain', 'appeal-blocked.example', 'manual');
insert into private.email_bounce_complaints (email_hash, event_type, bounce_type)
values
  (left(encode(sha256(convert_to('appeal-hard@example.com', 'UTF8')), 'hex'), 16), 'bounce', 'hard'),
  (left(encode(sha256(convert_to('appeal-complaint@example.com', 'UTF8')), 'hex'), 16), 'complaint', null);

create temporary table appeal_probe on commit drop as
select unnest(array[
  'appeal-hard@example.com',
  'appeal-complaint@example.com',
  'appeal-listed@example.com',
  'someone@appeal-blocked.example',
  'appeal-clean@example.com'
]) as email;

select is(
  (select jsonb_agg(
     jsonb_build_object(
       'email', item->>'email',
       'has_workspace_grant', (item->>'has_workspace_grant')::boolean,
       'is_blocked', (item->>'is_blocked')::boolean
     ) order by item->>'email')
   from jsonb_array_elements(
     public.email_appeal_block_statuses(
       gen_random_uuid(),
       (select array_agg(email) from appeal_probe)
     )
   ) as item),
  (select jsonb_agg(
     jsonb_build_object(
       'email', s.email,
       'has_workspace_grant', false,
       'is_blocked', s.is_blocked
     ) order by s.email)
   from public.get_email_block_statuses((select array_agg(email) from appeal_probe)) s),
  'a workspace without the flag matches get_email_block_statuses exactly'
);

select is(
  (select count(*)::integer
   from jsonb_array_elements(
     public.email_appeal_block_statuses(
       gen_random_uuid(),
       array['appeal-hard@example.com', 'appeal-complaint@example.com']
     )
   ) as item
   where (item->>'is_blocked')::boolean),
  0,
  'bounce and complaint history alone do not block a workspace without the flag'
);

select is(
  (select count(*)::integer
   from jsonb_array_elements(
     public.email_appeal_block_statuses(
       gen_random_uuid(),
       array['appeal-listed@example.com', 'someone@appeal-blocked.example']
     )
   ) as item
   where (item->>'is_blocked')::boolean),
  2,
  'blacklist rows and domain entries still block a workspace without the flag'
);

-- Account and workspace deletion must never be blocked by an appeal row.
create temporary view appeal_foreign_keys as
select c.conrelid::regclass::text as table_name,
       a.attname::text as column_name,
       c.confdeltype::text as on_delete
from pg_catalog.pg_constraint c
join pg_catalog.pg_class t on t.oid = c.conrelid
join pg_catalog.pg_namespace n on n.oid = t.relnamespace
join pg_catalog.pg_attribute a
  on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
where c.contype = 'f'
  and n.nspname = 'private'
  and (t.relname like 'email_blacklist_appeal%' or t.relname like 'email_appeal_%');

select is(
  (select count(*)::integer from appeal_foreign_keys),
  11,
  'every appeal foreign key has a delete-rule assertion below'
);

select is(
  (select on_delete from appeal_foreign_keys
   where table_name = 'private.email_appeal_flag_rows' and column_name = 'secret_id'),
  'c',
  'the flag record follows its secret row'
);

select is(
  (select on_delete from appeal_foreign_keys
   where table_name = 'private.email_blacklist_appeals' and column_name = 'ws_id'),
  'c',
  'deleting a workspace deletes its appeals'
);

select is(
  (select on_delete from appeal_foreign_keys
   where table_name = 'private.email_blacklist_appeals' and column_name = 'actor_id'),
  'n',
  'deleting the requesting admin keeps the appeal'
);

select is(
  (select on_delete from appeal_foreign_keys
   where table_name = 'private.email_blacklist_appeals' and column_name = 'recipient_id'),
  'n',
  'deleting the recipient account keeps the appeal'
);

select is(
  (select on_delete from appeal_foreign_keys
   where table_name = 'private.email_blacklist_appeal_events' and column_name = 'appeal_id'),
  'c',
  'appeal events follow their appeal'
);

select is(
  (select on_delete from appeal_foreign_keys
   where table_name = 'private.email_appeal_feedback' and column_name = 'appeal_id'),
  'c',
  'provider feedback follows its appeal'
);

select is(
  (select on_delete from appeal_foreign_keys
   where table_name = 'private.email_appeal_provider_status' and column_name = 'ws_id'),
  'c',
  'provider status follows its workspace'
);

select is(
  (select on_delete from appeal_foreign_keys
   where table_name = 'private.email_appeal_inventory_reservations' and column_name = 'ws_id'),
  'c',
  'inventory reservations follow their workspace'
);

select is(
  (select on_delete from appeal_foreign_keys
   where table_name = 'private.email_appeal_inventory_reservations' and column_name = 'actor_id'),
  'c',
  'deleting an admin removes their inventory reservations'
);

select is(
  (select on_delete from appeal_foreign_keys
   where table_name = 'private.email_appeal_report_dispatches' and column_name = 'appeal_id'),
  'c',
  'report dispatches follow their appeal'
);

select is(
  (select on_delete from appeal_foreign_keys
   where table_name = 'private.email_appeal_report_dispatches' and column_name = 'ws_id'),
  'c',
  'report dispatches follow their workspace'
);

select is(
  (select count(*)::integer
   from pg_catalog.pg_constraint c
   where c.contype = 'f'
     and c.confrelid = 'auth.users'::regclass
     and c.conrelid in (
       'private.email_blacklist_appeals'::regclass,
       'private.email_appeal_inventory_reservations'::regclass
     )),
  3,
  'the admin and recipient links follow the auth user'
);

-- Account erasure deletes the auth.users row and keeps public.users.
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at)
values
  ('f9000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'appeal-erased@example.com', now()),
  ('f9000000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'appeal-keeper@example.com', now());
insert into public.users (id)
values ('f9000000-0000-4000-8000-000000000001'), ('f9000000-0000-4000-8000-000000000002')
on conflict (id) do nothing;
insert into public.workspaces (id, name, creator_id)
values ('f9000000-0000-4000-8000-0000000000a0', 'Appeal erasure probe', 'f9000000-0000-4000-8000-000000000002');
insert into private.email_blacklist_appeals
  (ws_id, actor_id, recipient_id, email, email_hash, reason, suppression, token_hash, status, confirmed_at)
values
  ('f9000000-0000-4000-8000-0000000000a0', 'f9000000-0000-4000-8000-000000000001',
   'f9000000-0000-4000-8000-000000000001', 'appeal-erased@example.com', 'erasurehash',
   'Account erasure probe row', '{}'::jsonb, repeat('f', 64), 'confirmed', now());
insert into private.email_appeal_inventory_reservations (ws_id, actor_id)
values ('f9000000-0000-4000-8000-0000000000a0', 'f9000000-0000-4000-8000-000000000001');

select lives_ok(
  $$delete from auth.users where id = 'f9000000-0000-4000-8000-000000000001'$$,
  'erasing an account with appeal rows succeeds'
);
select ok(
  exists (select 1 from public.users where id = 'f9000000-0000-4000-8000-000000000001'),
  'account erasure keeps the public.users row'
);
select is(
  (select count(*)::integer from private.email_blacklist_appeals
   where ws_id = 'f9000000-0000-4000-8000-0000000000a0' and status = 'confirmed'),
  1,
  'the appeal stays as consent evidence'
);
select ok(
  (select actor_id is null from private.email_blacklist_appeals
   where ws_id = 'f9000000-0000-4000-8000-0000000000a0'),
  'account erasure clears the admin link'
);
select ok(
  (select recipient_id is null from private.email_blacklist_appeals
   where ws_id = 'f9000000-0000-4000-8000-0000000000a0'),
  'account erasure clears the recipient link'
);
select is(
  (select count(*)::integer from private.email_appeal_inventory_reservations
   where ws_id = 'f9000000-0000-4000-8000-0000000000a0'),
  0,
  'account erasure removes the inventory reservations'
);

set local role anon;
select throws_ok(
  $$select public.email_appeal_block_statuses(gen_random_uuid(), array['someone@example.com'])$$,
  '42501',
  null,
  'anon cannot call the appeal suppression RPC'
);
reset role;
set local role authenticated;
select throws_ok(
  $$select public.email_appeal_block_statuses(gen_random_uuid(), array['someone@example.com'])$$,
  '42501',
  null,
  'authenticated cannot call the appeal suppression RPC'
);
reset role;

select is(
  private.workspace_secret_name_tier('email_blacklist_appeals'),
  'config',
  'the flag is config tier, so its value stays readable'
);

select is(
  (select client_visible from private.workspace_secret_name_tiers
   where match = 'email_blacklist_appeals'),
  false,
  'the flag value is never returned to a client'
);
insert into public.workspace_secrets (ws_id, name, value)
values ('f9000000-0000-4000-8000-0000000000a0', 'email_blacklist_appeals', 'true');
select is(
  (select value from public.workspace_secrets
   where ws_id = 'f9000000-0000-4000-8000-0000000000a0'
     and name = 'email_blacklist_appeals'),
  'true',
  'the server-only flag value is stored in plaintext'
);
select ok(
  public.email_appeal_is_enabled('f9000000-0000-4000-8000-0000000000a0'),
  'the database reads the stored flag'
);

-- A recovery block already on record still ends the claim that observes it.
insert into public.workspace_users (ws_id, email)
values ('f9000000-0000-4000-8000-0000000000a0', 'appeal-keeper@example.com');
update private.email_appeal_transport_control
set enabled = true,
    provider_policy_approved = true,
    binding = '{"source_account_id":"111111111111","source_region":"ap-southeast-1","account_id":"222222222222","region":"ap-southeast-1"}'::jsonb;
create temporary table appeal_recovery_block on commit drop as
select jsonb_build_object(
  'account_id', '222222222222',
  'region', 'ap-southeast-1',
  'suppressed', true,
  'reason', 'BOUNCE',
  'provider_generation', repeat('b', 64)
) as observation;
insert into private.email_appeal_provider_status (ws_id, email, status)
select 'f9000000-0000-4000-8000-0000000000a0', 'appeal-keeper@example.com', observation
from appeal_recovery_block;
insert into private.email_blacklist_appeals
  (id, ws_id, recipient_id, email, email_hash, reason, suppression, token_hash, status, cooldown_until)
values
  ('f9000000-0000-4000-8000-0000000000c0', 'f9000000-0000-4000-8000-0000000000a0',
   'f9000000-0000-4000-8000-000000000002', 'appeal-keeper@example.com', 'claimhash',
   'Recovery block probe row', '{"fingerprint":"claimed"}'::jsonb, repeat('a', 64),
   'verifying', now() + interval '1 hour');
create temporary view appeal_claim as
select a.status, a.cooldown_until,
  (select count(*)::integer from private.email_blacklist_appeal_events e
   where e.appeal_id = a.id) as events
from private.email_blacklist_appeals a
where a.id = 'f9000000-0000-4000-8000-0000000000c0';
create function pg_temp.end_claim(p_token_hash text) returns text
language sql as $$
  select public.email_appeal_reblock_claim(
    'f9000000-0000-4000-8000-0000000000c0',
    'f9000000-0000-4000-8000-000000000002',
    p_token_hash,
    'claimed',
    (select observation from appeal_recovery_block)
  )->>'status'
$$;

select is(pg_temp.end_claim(repeat('c', 64)), 'invalid', 'a stale owner cannot end the claim');
select ok(
  (select status = 'verifying' and events = 0 from appeal_claim),
  'a stale owner changes nothing'
);
select is(pg_temp.end_claim(repeat('a', 64)), 'reblocked', 'an unchanged recovery block ends the owned claim');
select ok(
  (select status = 'reblocked' and events = 1 and cooldown_until > now() + interval '47 hours'
   from appeal_claim),
  'the claim is reblocked with one event and the escalated cooldown'
);
create temporary table appeal_claim_before_replay on commit drop as
select * from appeal_claim;
select is(pg_temp.end_claim(repeat('a', 64)), 'reblocked', 'a replay reports the same result');
select results_eq(
  'select * from appeal_claim',
  'select * from appeal_claim_before_replay',
  'a replay adds no event and moves no cooldown'
);

select * from finish();
rollback;
