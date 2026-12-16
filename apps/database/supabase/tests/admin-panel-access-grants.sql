begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(41);

-- Fixtures: a root administrator, a confirmed grantee, an unconfirmed address
-- and a confirmed account that signs up after its grant was made.
insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values
  ('13800000-0000-4000-8000-000000000001', 'd138-root@example.com', now(), '{}', '{}'),
  ('13800000-0000-4000-8000-000000000002', 'd138-auditor@example.com', now(), '{}', '{}'),
  ('13800000-0000-4000-8000-000000000003', 'd138-unconfirmed@example.com', null, '{}', '{}'),
  ('13800000-0000-4000-8000-000000000004', 'd138-staff@example.com', now(), '{}', '{}');

-- Runs one statement as a role; returns its scalar result, 'ok', or the SQLSTATE.
create function pg_temp.as_role(p_role text, p_sql text, p_user uuid default null)
returns text language plpgsql as $$
declare r text;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', p_role)::text, true);
  execute format('set local role %I', p_role);
  begin
    if p_sql ~* '^\s*select' then execute p_sql into r; else execute p_sql; end if;
    r := coalesce(r, 'ok');
  exception when others then r := sqlstate;
  end;
  execute 'reset role';
  return r;
end $$;

-- 1-4: shape and row level security
select ok(
  (select relrowsecurity from pg_class where oid = 'private.admin_panel_access_grants'::regclass),
  'grants have row level security'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'private.admin_panel_access_audit'::regclass),
  'audit has row level security'
);
select ok(
  not has_table_privilege('authenticated', 'private.admin_panel_access_grants', 'SELECT,INSERT,UPDATE,DELETE')
  and not has_table_privilege('anon', 'private.admin_panel_access_grants', 'SELECT,INSERT,UPDATE,DELETE'),
  'browser roles have no privilege on grants'
);
select ok(
  not has_table_privilege('authenticated', 'private.admin_panel_access_audit', 'SELECT,INSERT,UPDATE,DELETE')
  and not has_table_privilege('anon', 'private.admin_panel_access_audit', 'SELECT,INSERT,UPDATE,DELETE'),
  'browser roles have no privilege on the audit log'
);

-- 5-8: browser roles cannot reach the functions
select ok(
  not has_function_privilege('authenticated', 'private.admin_panel_active_grants(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'private.admin_panel_active_grants(uuid)', 'EXECUTE'),
  'browser roles cannot read active grants'
);
select ok(
  not has_function_privilege('authenticated', 'private.admin_panel_grant_access(uuid, text, text, text[], boolean, timestamptz, text)', 'EXECUTE')
  and not has_function_privilege('anon', 'private.admin_panel_grant_access(uuid, text, text, text[], boolean, timestamptz, text)', 'EXECUTE'),
  'browser roles cannot grant'
);
select ok(
  not has_function_privilege('authenticated', 'private.admin_panel_revoke_access(uuid, uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'private.admin_panel_revoke_access(uuid, uuid)', 'EXECUTE'),
  'browser roles cannot revoke'
);
select is(
  pg_temp.as_role('authenticated',
    $q$select count(*)::text from private.admin_panel_access_grants$q$,
    '13800000-0000-4000-8000-000000000002'),
  '42501',
  'a signed-in grantee cannot read grants directly'
);

-- 9-12: an auditor grant binds to the confirmed account and audits the grant
select is(
  pg_temp.as_role('service_role', $q$
    select (private.admin_panel_grant_access(
      '13800000-0000-4000-8000-000000000001', ' D138-Auditor@Example.com ', 'auditor',
      array['deployments', 'billing', 'deployments'], false, now() + interval '30 days', 'external audit'
    )).user_id::text
  $q$),
  '13800000-0000-4000-8000-000000000002',
  'a grant binds to the confirmed account with the normalized address'
);
select is(
  (select sections from private.admin_panel_access_grants where email = 'd138-auditor@example.com'),
  array['billing', 'deployments']::text[],
  'sections are de-duplicated and sorted'
);
select is(
  (select count(*)::integer from private.admin_panel_access_audit
   where action = 'grant' and actor_id = '13800000-0000-4000-8000-000000000001'
     and details->>'email' = 'd138-auditor@example.com'),
  1,
  'the grant is audited with its actor and address'
);
select is(
  pg_temp.as_role('service_role', $q$
    select (private.admin_panel_grant_access(
      '13800000-0000-4000-8000-000000000001', 'd138-auditor@example.com', 'staff',
      array['billing'], true, null, null
    )).id::text
  $q$),
  '23505',
  'an address has at most one active grant'
);

-- 13-16: constraints refuse auditor writes, unknown sections, and bad input
select is(
  pg_temp.as_role('service_role', $q$
    select (private.admin_panel_grant_access(
      '13800000-0000-4000-8000-000000000001', 'd138-other@example.com', 'auditor',
      array['billing'], true, null, null
    )).id::text
  $q$),
  '23514',
  'an auditor grant can never write'
);
select is(
  pg_temp.as_role('service_role', $q$
    select (private.admin_panel_grant_access(
      '13800000-0000-4000-8000-000000000001', 'd138-other@example.com', 'staff',
      array['secrets'], false, null, null
    )).id::text
  $q$),
  '23514',
  'a section outside the catalog is refused'
);
select is(
  pg_temp.as_role('service_role', $q$
    select (private.admin_panel_grant_access(
      '13800000-0000-4000-8000-000000000001', 'not-an-email', 'staff',
      array['billing'], false, null, null
    )).id::text
  $q$),
  '23514',
  'a malformed address is refused'
);
select is(
  pg_temp.as_role('service_role', $q$
    select (private.admin_panel_grant_access(
      '13800000-0000-4000-8000-000000000001', 'd138-other@example.com', 'staff',
      array['billing'], false, now() - interval '1 day', null
    )).id::text
  $q$),
  '23514',
  'an expiry in the past is refused'
);

-- 17-19: active grants and page views
select is(
  pg_temp.as_role('service_role', $q$
    select count(*)::text from private.admin_panel_active_grants('13800000-0000-4000-8000-000000000002')
  $q$),
  '1',
  'the auditor has one active grant'
);
select is(
  (select count(*)::integer from private.admin_panel_access_audit where action = 'page_view'),
  0,
  'reading grants records no page view; the Admin server records allowed views'
);
select is(
  pg_temp.as_role('service_role', $q$
    insert into private.admin_panel_access_audit (actor_id, action, path)
    values ('13800000-0000-4000-8000-000000000002', 'page_view', '/x?token=secret')
  $q$),
  '23514',
  'the audit log refuses a path with a query string'
);

-- 20-22: a grant made before confirmation binds only once the address is confirmed
select is(
  pg_temp.as_role('service_role', $q$
    select coalesce((private.admin_panel_grant_access(
      '13800000-0000-4000-8000-000000000001', 'd138-unconfirmed@example.com', 'staff',
      array['changelog'], true, null, null
    )).user_id::text, 'unbound')
  $q$),
  'unbound',
  'an unconfirmed account is not bound at grant time'
);
select is(
  pg_temp.as_role('service_role', $q$
    select count(*)::text from private.admin_panel_active_grants('13800000-0000-4000-8000-000000000003')
  $q$),
  '0',
  'an unconfirmed address does not receive the grant'
);
update auth.users set email_confirmed_at = now() where id = '13800000-0000-4000-8000-000000000003';
select is(
  pg_temp.as_role('service_role', $q$
    select count(*)::text from private.admin_panel_active_grants('13800000-0000-4000-8000-000000000003')
  $q$),
  '1',
  'the grant binds on the first request after confirmation'
);

-- 23-24: expiry
insert into private.admin_panel_access_grants (email, user_id, role, sections, can_write, expires_at, created_at, granted_by)
values ('d138-staff@example.com', '13800000-0000-4000-8000-000000000004', 'staff', array['changelog'], true,
  now() - interval '1 minute', now() - interval '2 days', '13800000-0000-4000-8000-000000000001');
select is(
  pg_temp.as_role('service_role', $q$
    select count(*)::text from private.admin_panel_active_grants('13800000-0000-4000-8000-000000000004')
  $q$),
  '0',
  'an expired grant is not active'
);
select is(
  (select count(*)::integer from private.admin_panel_access_grants
   where email = 'd138-staff@example.com' and revoked_at is null),
  1,
  'an expired grant stays on record'
);

-- 25-28: revoke
select is(
  pg_temp.as_role('service_role', $q$
    select (private.admin_panel_revoke_access(
      '13800000-0000-4000-8000-000000000001',
      (select id from private.admin_panel_access_grants where email = 'd138-auditor@example.com')
    )).email
  $q$),
  'd138-auditor@example.com',
  'a revoke returns the revoked grant'
);
select is(
  pg_temp.as_role('service_role', $q$
    select count(*)::text from private.admin_panel_active_grants('13800000-0000-4000-8000-000000000002')
  $q$),
  '0',
  'a revoked grant is not active'
);
select is(
  pg_temp.as_role('service_role', $q$
    select coalesce((private.admin_panel_revoke_access(
      '13800000-0000-4000-8000-000000000001',
      (select id from private.admin_panel_access_grants where email = 'd138-auditor@example.com')
    )).id::text, 'none')
  $q$),
  'none',
  'revoking twice changes nothing'
);
select is(
  (select count(*)::integer from private.admin_panel_access_audit where action = 'revoke'),
  1,
  'one revoke is audited'
);

-- 29-31: grants are immutable apart from revoke; audit is append-only
select is(
  pg_temp.as_role('service_role', $q$
    update private.admin_panel_access_grants set sections = array['billing', 'changelog']
    where email = 'd138-unconfirmed@example.com'
  $q$),
  '42501',
  'a grant cannot be widened in place'
);
select is(
  pg_temp.as_role('service_role', $q$
    update private.admin_panel_access_grants set revoked_at = null
    where email = 'd138-auditor@example.com'
  $q$),
  '42501',
  'a revoke cannot be undone'
);
select is(
  pg_temp.as_role('service_role', $q$
    delete from private.admin_panel_access_audit where action = 'grant'
  $q$),
  '42501',
  'audit events cannot be deleted'
);

-- 32-34: account erasure revokes the grant and keeps the evidence
delete from auth.users where id = '13800000-0000-4000-8000-000000000003';
select ok(
  (select revoked_at is not null and user_id is null
   from private.admin_panel_access_grants where email = 'd138-unconfirmed@example.com'),
  'erasing the account revokes its grant'
);
insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values ('13800000-0000-4000-8000-000000000005', 'd138-unconfirmed@example.com', now(), '{}', '{}');
select is(
  pg_temp.as_role('service_role', $q$
    select count(*)::text from private.admin_panel_active_grants('13800000-0000-4000-8000-000000000005')
  $q$),
  '0',
  'a later account with the same address does not inherit access'
);
select is(
  (select count(*)::integer from private.admin_panel_access_audit where action = 'grant'),
  2,
  'grant events survive account erasure'
);

-- 35-37: grants stay immutable around binding and revoke
select is(
  pg_temp.as_role('service_role', $q$
    update private.admin_panel_access_grants
    set revoked_by = '13800000-0000-4000-8000-000000000001'
    where email = 'd138-staff@example.com' and revoked_at is null
  $q$),
  '42501',
  'an active grant cannot be marked revoked by someone without revoking it'
);
select is(
  pg_temp.as_role('service_role', $q$
    update private.admin_panel_access_grants
    set user_id = '13800000-0000-4000-8000-000000000005'
    where email = 'd138-unconfirmed@example.com'
  $q$),
  '42501',
  'a revoked grant cannot be bound to another account'
);
select ok(
  exists (
    select 1 from pg_trigger
    where tgname = 'admin_panel_access_grants_no_truncate'
      and tgrelid = 'private.admin_panel_access_grants'::regclass
  ),
  'grants cannot be truncated'
);

-- 38-40: an expired grant is renewed by granting again
select ok(
  pg_temp.as_role('service_role', $q$
    select (private.admin_panel_grant_access(
      '13800000-0000-4000-8000-000000000001', 'd138-staff@example.com', 'auditor',
      array['billing'], false, now() + interval '30 days', null
    )).id::text
  $q$) ~ '^[0-9a-f-]{36}$',
  'an address whose grant expired can be granted again'
);
select is(
  (select count(*)::integer from private.admin_panel_access_grants
   where email = 'd138-staff@example.com' and revoked_at is null),
  1,
  'the expired grant is revoked by the renewal'
);
select is(
  (select details ->> 'outcome' from private.admin_panel_access_audit
   where action = 'revoke' and details ->> 'email' = 'd138-staff@example.com'),
  'expired',
  'the renewal audits the expired grant as revoked'
);

-- 41: a soft-deleted account keeps no access
update auth.users set deleted_at = now() where id = '13800000-0000-4000-8000-000000000004';
select is(
  pg_temp.as_role('service_role', $q$
    select count(*)::text from private.admin_panel_active_grants('13800000-0000-4000-8000-000000000004')
  $q$),
  '0',
  'a soft-deleted account has no active grants'
);

select * from finish();
rollback;
