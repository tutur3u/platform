begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

select is(has_function_privilege(role, 'private.manage_platform_shortener_links(uuid,text,jsonb)', 'execute'),
  role = 'service_role', role || ' Shortener RPC grant')
from unnest(array['anon','authenticated','service_role']) role;
select ok(not has_table_privilege(role, 'private.platform_shortener_link_audit', privilege),
  role || ' cannot ' || privilege || ' the audit')
from unnest(array['anon','authenticated','service_role']) role
cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) privilege;

select ok(not has_table_privilege(role, 'public.shortened_links', 'TRUNCATE'),
  role || ' cannot truncate past the protected-link guard')
from unnest(array['anon','authenticated','service_role']) role;

insert into auth.users (id, email, role, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values
  ('97000000-0000-4000-8000-000000000001', 'shortener-admin-fixture@tuturuuu.com', 'authenticated', now(), '{}', '{}'),
  ('97000000-0000-4000-8000-000000000002', 'shortener-member-fixture@tuturuuu.com', 'authenticated', now(), '{}', '{}');
insert into auth.identities (provider_id, user_id, identity_data, provider)
select id::text, id, jsonb_build_object('sub', id::text, 'email', email), 'email'
from auth.users where id in ('97000000-0000-4000-8000-000000000001', '97000000-0000-4000-8000-000000000002');
insert into public.workspace_members (ws_id, user_id, type)
values
  ('00000000-0000-0000-0000-000000000000', '97000000-0000-4000-8000-000000000001', 'MEMBER'),
  ('00000000-0000-0000-0000-000000000000', '97000000-0000-4000-8000-000000000002', 'MEMBER')
on conflict (ws_id, user_id) do update set type = excluded.type;
update public.workspaces set creator_id = '97000000-0000-4000-8000-000000000001'
where id = '00000000-0000-0000-0000-000000000000';
update public.platform_user_roles set enabled = true, allow_role_management = true
where user_id = '97000000-0000-4000-8000-000000000001';

-- Invoke through the same role and actor header as the HTTP handler.
set local role service_role;
set local request.headers = '{"x-ttr-audit-actor-id":"97000000-0000-4000-8000-000000000002"}';
select throws_ok($$select private.manage_platform_shortener_links('97000000-0000-4000-8000-000000000002', 'list', '{}')$$,
  '42501', 'Forbidden', 'verified root staff membership alone cannot manage links');
select throws_ok($$select private.manage_platform_shortener_links('97000000-0000-4000-8000-000000000001', 'list', '{}')$$,
  '42501', 'Forbidden', 'the RPC actor must match the bound actor header');

set local request.headers = '{"x-ttr-audit-actor-id":"97000000-0000-4000-8000-000000000001"}';
select is(
  private.manage_platform_shortener_links('97000000-0000-4000-8000-000000000001', 'create',
    '{"slug":"shortener-test-fixture","url":"https://test.example/path","domain":"test.example","protected":true,"expiresInSeconds":300,"dryRun":true}') ->> 'wouldChange',
  'true', 'create dry run plans an insert'
);
select ok(not exists (select from public.shortened_links where slug = 'shortener-test-fixture'),
  'create dry run writes no link');
select is(
  private.manage_platform_shortener_links('97000000-0000-4000-8000-000000000001', 'create',
    '{"slug":"shortener-test-fixture","url":"https://test.example/path","domain":"test.example","protected":true,"expiresInSeconds":300}') ->> 'created',
  'true', 'first create inserts a protected link'
);
select is(
  private.manage_platform_shortener_links('97000000-0000-4000-8000-000000000001', 'create',
    '{"slug":"shortener-test-fixture","url":"https://test.example/path","domain":"test.example","protected":true,"expiresInSeconds":300}') ->> 'created',
  'false', 'an identical relative-expiry create is idempotent'
);
select throws_ok($$select private.manage_platform_shortener_links('97000000-0000-4000-8000-000000000001', 'create',
  '{"slug":"shortener-test-fixture","url":"https://other.example","domain":"other.example"}')$$,
  '23505', 'Slug already taken', 'a different create cannot replace an existing alias');

select throws_ok($$select private.manage_platform_shortener_links('97000000-0000-4000-8000-000000000001', 'update',
  '{"slug":"shortener-test-fixture","protected":false,"forceProtected":"true"}')$$,
  '55000', 'Protected short link requires explicit override', 'a string override cannot unprotect a link');
select throws_ok($$select private.manage_platform_shortener_links('97000000-0000-4000-8000-000000000001', 'delete',
  '{"slug":"shortener-test-fixture","yes":true}')$$,
  '55000', 'Protected short link requires explicit override', 'protected deletes require an override');
select throws_ok($$select private.manage_platform_shortener_links('97000000-0000-4000-8000-000000000001', 'delete',
  '{"slug":"shortener-test-fixture","forceProtected":true}')$$,
  '22023', 'Invalid input', 'the RPC requires delete confirmation');

select set_config('ttr.shortener_write_id', (select id::text from public.shortened_links where slug = 'shortener-test-fixture'), true);
select throws_ok($$update public.shortened_links set title = 'bypass' where slug = 'shortener-test-fixture'$$,
  '42501', 'Protected short link requires the platform Shortener manager', 'a direct service write cannot bypass link protection');
select throws_ok($$delete from public.shortened_links where slug = 'shortener-test-fixture'$$,
  '42501', 'Protected short link requires the platform Shortener manager', 'a direct service delete cannot bypass link protection');

select is(private.manage_platform_shortener_links('97000000-0000-4000-8000-000000000001', 'update',
  '{"slug":"shortener-test-fixture","title":"Proposed","forceProtected":true,"dryRun":true}') #>> '{after,title}',
  'Proposed', 'update dry run previews the title');
select is(private.manage_platform_shortener_links('97000000-0000-4000-8000-000000000001', 'delete',
  '{"slug":"shortener-test-fixture","yes":true,"forceProtected":true,"dryRun":true}') ->> 'after',
  null::text, 'delete dry run previews removal');
select is((select title from public.shortened_links where slug = 'shortener-test-fixture'),
  null::text, 'dry runs leave the existing protected row untouched');
reset role;
select is((select count(*) from private.platform_shortener_link_audit where slug = 'shortener-test-fixture'),
  1::bigint, 'only the first create records an audit row so far');

set local role service_role;
select is(private.manage_platform_shortener_links('97000000-0000-4000-8000-000000000001', 'update',
  '{"slug":"shortener-test-fixture","title":"Persisted","forceProtected":true}') ->> 'title',
  'Persisted', 'an explicit override allows update');
select is(private.manage_platform_shortener_links('97000000-0000-4000-8000-000000000001', 'list', '{"search":"pErSiStEd"}')
  #>> '{links,0,slug}', 'shortener-test-fixture', 'search matches titles case insensitively');
select is(private.manage_platform_shortener_links('97000000-0000-4000-8000-000000000001', 'stats',
  '{"slug":"shortener-test-fixture"}') ->> 'total_clicks', '0', 'stats return aggregate counts');
select is(private.manage_platform_shortener_links('97000000-0000-4000-8000-000000000001', 'delete',
  '{"slug":"shortener-test-fixture","yes":true,"forceProtected":true}') ->> 'deleted',
  'true', 'an explicit override allows deletion');
reset role;
select is((select count(*) from private.platform_shortener_link_audit where slug = 'shortener-test-fixture'
  and actor_id = '97000000-0000-4000-8000-000000000001' and protected),
  3::bigint, 'create, update and delete each retain attribution');
select ok((select bool_and(row_to_json(a)::text not like '%test.example%'
    and row_to_json(a)::text not like '%Persisted%')
  from private.platform_shortener_link_audit a where slug = 'shortener-test-fixture'),
  'audit excludes destinations and titles');
select is((select after_metadata ->> 'has_title' from private.platform_shortener_link_audit
  where slug = 'shortener-test-fixture' and action = 'update'), 'true', 'audit includes change metadata');

insert into public.user_suspensions (user_id, reason)
values ('97000000-0000-4000-8000-000000000001', 'Shortener fixture');
set local role service_role;
select throws_ok($$select private.manage_platform_shortener_links('97000000-0000-4000-8000-000000000001', 'list', '{}')$$,
  '42501', 'Forbidden', 'a current user suspension invalidates admin authority');
reset role;
update public.user_suspensions set lifted_at = now() where user_id = '97000000-0000-4000-8000-000000000001';
update auth.users set banned_until = now() + interval '1 day' where id = '97000000-0000-4000-8000-000000000001';
set local role service_role;
select throws_ok($$select private.manage_platform_shortener_links('97000000-0000-4000-8000-000000000001', 'list', '{}')$$,
  '42501', 'Forbidden', 'a current Auth ban invalidates admin authority');
reset role;

select * from finish();
rollback;
