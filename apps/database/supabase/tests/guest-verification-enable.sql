begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(10);

select is(has_function_privilege(role_name,
    'private.guest_verification_enable(text,text,uuid,text,uuid,text,text)', 'EXECUTE'),
  allowed, role_name || ' EXECUTE privilege on guest_verification_enable')
from (values ('public', false), ('anon', false), ('authenticated', false), ('service_role', true))
  as grants(role_name, allowed);

insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values ('eab10000-0000-4000-8000-000000000001', 'verification-staff@tuturuuu.com', now(), '{}', '{}');
insert into auth.identities (id, provider_id, user_id, identity_data, provider)
select gen_random_uuid(), id::text, id, jsonb_build_object('sub', id, 'email', email), 'email'
from auth.users where id = 'eab10000-0000-4000-8000-000000000001';
insert into public.workspaces (id, name, creator_id, personal)
values ('00000000-0000-0000-0000-000000000000', 'Root fixture', 'eab10000-0000-4000-8000-000000000001', false)
on conflict (id) do nothing;
insert into public.workspace_members (ws_id, user_id, type)
values ('00000000-0000-0000-0000-000000000000', 'eab10000-0000-4000-8000-000000000001', 'MEMBER')
on conflict (ws_id, user_id) do update set type = 'MEMBER';

create temp table responses (action text primary key, result jsonb not null);
grant insert on responses to service_role;
set local role service_role;
insert into responses values ('disable', private.guest_verification_disable(
  'meet', 'room', 'eab10000-0000-4000-8000-000000000002', 300, 'Disable for test',
  'eab10000-0000-4000-8000-000000000001', 'verification-staff@tuturuuu.com'));
insert into responses values ('enable', private.guest_verification_enable(
  'meet', 'room', 'eab10000-0000-4000-8000-000000000002', 'Restore verification',
  'eab10000-0000-4000-8000-000000000001', 'verification-staff@tuturuuu.com'));
insert into responses values ('repeat', private.guest_verification_enable(
  'meet', 'room', 'eab10000-0000-4000-8000-000000000002', 'Confirm verification',
  'eab10000-0000-4000-8000-000000000001', 'verification-staff@tuturuuu.com'));
reset role;

select is(result -> 'verificationRequired', 'true'::jsonb, 'enable restores guest verification')
from responses where action = 'enable';
select is(result -> 'revokedCount', '1'::jsonb, 'enable revokes exactly one override')
from responses where action = 'enable';
select is((result #>> '{audit,overrideId}')::uuid,
  (select (result #>> '{override,id}')::uuid from responses where action = 'disable'),
  'enable audit identifies the override returned by disable')
from responses where action = 'enable';
select ok(exists (
  select from private.guest_verification_overrides
  where id = (select (result #>> '{override,id}')::uuid from responses where action = 'disable')
    and revoked_at is not null
), 'the identified override is revoked');
select is(result -> 'revokedCount', '0'::jsonb, 'repeated enable revokes zero overrides')
from responses where action = 'repeat';
select is(result #> '{audit,overrideId}', 'null'::jsonb, 'repeated enable audits a null override ID')
from responses where action = 'repeat';

select * from finish();
rollback;
