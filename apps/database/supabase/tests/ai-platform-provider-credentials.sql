begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(30);

select is(
  (
    select count(*)::integer
    from pg_catalog.pg_class as relation
    where relation.oid in (
      'private.provider_credentials'::regclass,
      'private.provider_credential_payloads'::regclass,
      'private.provider_credential_defaults'::regclass,
      'private.provider_credential_events'::regclass
    )
      and relation.relrowsecurity
      and relation.relforcerowsecurity
  ),
  4,
  'all provider credential relations force row-level security'
);

select is_empty(
  $$
    select role_name, relation_name
    from unnest(array[
      'anon', 'authenticated', 'service_role',
      'ai_provider_credentials_admin', 'ai_provider_credentials_runtime',
      'ai_provider_credentials_verify'
    ]) as roles(role_name)
    cross join unnest(array[
      'private.provider_credentials',
      'private.provider_credential_payloads',
      'private.provider_credential_defaults',
      'private.provider_credential_events'
    ]) as relations(relation_name)
    where has_table_privilege(
      role_name, relation_name, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'
    )
  $$,
  'normal API roles have no direct access to credential tables'
);

select is_empty(
  $$
    select role_name
    from unnest(array['anon', 'authenticated', 'authenticator', 'service_role']) as roles(role_name)
    where has_any_column_privilege(
      role_name, 'private.provider_credential_payloads',
      'SELECT, INSERT, UPDATE, REFERENCES'
    )
  $$,
  'API roles have no effective privileges on encrypted payload columns'
);

select is_empty(
  $$
    select relation.relname
    from pg_catalog.pg_class as relation
    cross join lateral aclexplode(relation.relacl) as acl
    where relation.oid in (
      'private.provider_credentials'::regclass,
      'private.provider_credential_payloads'::regclass,
      'private.provider_credential_defaults'::regclass,
      'private.provider_credential_events'::regclass
    )
      and acl.grantee = 0
    union all
    select attribute.attname
    from pg_catalog.pg_attribute as attribute
    cross join lateral aclexplode(attribute.attacl) as acl
    where attribute.attrelid = 'private.provider_credential_payloads'::regclass
      and acl.grantee = 0
  $$,
  'PUBLIC has no credential relation or payload column ACL'
);

select is_empty(
  $$
    select api_role, broker_role
    from unnest(array['anon', 'authenticated', 'authenticator', 'service_role']) as api(api_role)
    cross join unnest(array[
      'ai_provider_credentials_definer', 'ai_provider_credentials_admin',
      'ai_provider_credentials_runtime', 'ai_provider_credentials_verify'
    ]) as broker(broker_role)
    where pg_has_role(api_role, broker_role, 'MEMBER')
  $$,
  'API roles have no direct or indirect membership in credential broker roles'
);

select is_empty(
  $$
    select column_name
    from information_schema.columns
    where table_schema = 'private'
      and table_name = 'provider_credential_payloads'
      and column_name not in ('credential_id', 'secret_revision', 'kek_version', 'wrapped_dek', 'ciphertext')
  $$,
  'credential payload records expose only envelope fields and version metadata'
);

insert into private.provider_credentials (id, provider, environment, display_name)
values (
  '77350000-0000-4000-8000-000000000001',
  'google_vertex', 'staging', 'Vertex test credential'
);

select throws_ok(
  $$
    insert into private.provider_credential_defaults (provider, environment, credential_id, managed)
    values ('google_vertex', 'production', '77350000-0000-4000-8000-000000000001', true)
  $$,
  '23503',
  null,
  'the default cannot refer to a credential from a different environment'
);

select throws_ok(
  $$
    update private.provider_credentials
    set status = 'active', last_verified_at = now()
    where id = '77350000-0000-4000-8000-000000000001'
  $$,
  '23514',
  null,
  'an active credential requires verification of its current secret revision'
);

select is(
  has_function_privilege(
    'ai_provider_credentials_admin',
    'private.claim_platform_provider_credential(text,text,bigint)',
    'EXECUTE'
  ),
  false,
  'the Admin connection cannot claim runtime ciphertext'
);

select is(
  has_function_privilege(
    'ai_provider_credentials_runtime',
    'private.mutate_platform_provider_credential(text,uuid,uuid,uuid,text,text,bigint,bigint,bytea,bigint,text,text,integer,bytea,bytea)',
    'EXECUTE'
  ),
  false,
  'the runtime connection cannot mutate credentials'
);

select is(
  has_function_privilege(
    'service_role',
    'private.read_platform_provider_verification_envelope(uuid,text,text,bigint)',
    'EXECUTE'
  ),
  false,
  'a general service-role connection cannot read a verification envelope'
);

-- The transactional fixture can exercise both broker ports without changing deployed grants.
grant ai_provider_credentials_admin, ai_provider_credentials_runtime
  to current_user with inherit true;

insert into public.users (id, display_name)
values ('77350000-0000-4000-8000-000000000002', 'Provider credential tester');

select is(
  (select state from private.claim_platform_provider_credential('openai', 'staging')),
  'unmigrated',
  'an unused provider slot can use the migration fallback'
);

select is(
  (
    select revision from private.mutate_platform_provider_credential(
      'create', '77350000-0000-4000-8000-000000000011',
      '77350000-0000-4000-8000-000000000002', '77350000-0000-4000-8000-000000000003',
      'openai', 'staging', null, 0, decode(repeat('11', 32), 'hex'), null, 'Staging OpenAI', 'success', 1,
      decode(repeat('aa', 64), 'hex'), decode(repeat('bb', 48), 'hex')
    )
  ),
  1::bigint,
  'create stores a verified encrypted revision'
);

select is(
  (
    select epoch from private.mutate_platform_provider_credential(
      'set_default', '77350000-0000-4000-8000-000000000012',
      '77350000-0000-4000-8000-000000000002', '77350000-0000-4000-8000-000000000003',
      'openai', 'staging', 1, 0, decode(repeat('12', 32), 'hex')
    )
  ),
  1::bigint,
  'setting a default advances the provider epoch'
);

select ok(
  (
    select state = 'active' and secret_revision = 1 and ciphertext is not null
    from private.claim_platform_provider_credential('openai', 'staging', 1)
  ),
  'the current epoch can claim the active encrypted default'
);

select ok(
  (
    select state = 'stale' and ciphertext is null
    from private.claim_platform_provider_credential('openai', 'staging', 0)
  ),
  'a stale epoch cannot claim an envelope'
);

create function pg_temp.rotate_openai(
  operation_id uuid, expected_secret_revision bigint, verification_outcome text, request_fingerprint bytea
)
returns table (revision bigint, secret_revision bigint, epoch bigint, outcome text, replayed boolean)
language sql
as $$
  select * from private.mutate_platform_provider_credential(
    'rotate', operation_id, '77350000-0000-4000-8000-000000000002',
    '77350000-0000-4000-8000-000000000003', 'openai', 'staging',
    2, 1, request_fingerprint, expected_secret_revision, null, verification_outcome, 2,
    decode(repeat('cc', 64), 'hex'), decode(repeat('dd', 48), 'hex')
  );
$$;

select is(
  (select secret_revision from private.list_platform_provider_credentials('staging')
    where id = '77350000-0000-4000-8000-000000000003'),
  1::bigint,
  'Admin metadata distinguishes the secret revision from the operation revision'
);

select is(
  (select outcome from pg_temp.rotate_openai(
    '77350000-0000-4000-8000-000000000014', 1, 'unavailable', decode(repeat('14', 32), 'hex')
  )),
  'unavailable',
  'a failed verification preserves the active revision and records its outcome'
);

select ok(
  (select replayed and outcome = 'unavailable' and revision = 2 and secret_revision = 1
     from pg_temp.rotate_openai(
       '77350000-0000-4000-8000-000000000014', 1, 'unavailable', decode(repeat('14', 32), 'hex')
     )),
  'a replay returns the recorded failure'
);

select throws_ok(
  $$ select * from pg_temp.rotate_openai(
    '77350000-0000-4000-8000-000000000014', 1, 'success', decode(repeat('14', 32), 'hex')
  ) $$,
  '23505', 'platform_provider_credential_operation_conflict',
  'a failure receipt cannot be replayed as a successful rotation'
);

select throws_ok(
  $$ select * from pg_temp.rotate_openai(
    '77350000-0000-4000-8000-000000000014', 1, 'unavailable', decode(repeat('24', 32), 'hex')
  ) $$,
  '23505', 'platform_provider_credential_operation_conflict',
  'an operation ID cannot be reused with a different normalized request'
);

select throws_ok(
  $$ select * from pg_temp.rotate_openai(
    '77350000-0000-4000-8000-000000000015', 2, 'success', decode(repeat('15', 32), 'hex')
  ) $$,
  '40001', 'platform_provider_credential_revision_conflict',
  'rotation rejects an envelope sealed for the wrong secret revision'
);

select ok(
  (select outcome = 'success' and revision = 3 and secret_revision = 2 and epoch = 2
     from pg_temp.rotate_openai(
       '77350000-0000-4000-8000-000000000016', 1, 'success', decode(repeat('16', 32), 'hex')
     )),
  'verified rotation advances the secret revision and claim epoch together'
);

select ok(
  (
    select revision = 4 and epoch = 3
    from private.mutate_platform_provider_credential(
      'disable', '77350000-0000-4000-8000-000000000013',
      '77350000-0000-4000-8000-000000000002', '77350000-0000-4000-8000-000000000003',
      'openai', 'staging', 3, 2, decode(repeat('13', 32), 'hex')
    )
  ),
  'disabling a managed default advances its epoch'
);

select ok(
  (
    select state = 'unavailable' and ciphertext is null
    from private.claim_platform_provider_credential('openai', 'staging')
  ),
  'disabling a managed default revokes its claim and does not restore environment fallback'
);

select ok(
  (select managed and epoch = 3 and default_credential_id is null
   from private.list_platform_provider_credential_slots('staging') where provider = 'openai')
  and not exists (select 1 from private.list_platform_provider_credentials(
    'staging', 'ffffffff-ffff-ffff-ffff-ffffffffffff', 10)),
  'an empty credential page preserves the disabled managed slot'
);

select ok(
  (select not managed and epoch = 0 and default_credential_id is null
   from private.list_platform_provider_credential_slots('development') where provider = 'openai'),
  'a never-managed environment has its own empty slot'
);

select is_empty(
  $$
    select signature, role_name
    from (values
      ('private.list_platform_provider_credential_slots(text)'),
      ('private.platform_provider_credential_provider(uuid,text)'),
      ('private.replay_platform_provider_operation(uuid,uuid,uuid,text,text,bytea)')
    ) as routines(signature)
    cross join unnest(array[
      'anon', 'authenticated', 'authenticator', 'service_role',
      'ai_provider_credentials_runtime', 'ai_provider_credentials_verify',
      'ai_provider_credentials_admin'
    ]) as roles(role_name)
    where has_function_privilege(role_name, signature, 'EXECUTE')
      is distinct from (role_name = 'ai_provider_credentials_admin')
  $$,
  'only the scoped admin caller has effective EXECUTE on slot and replay routines'
);

select ok(
  (select replayed and revision = 2 and outcome = 'unavailable'
   from private.replay_platform_provider_operation(
     '77350000-0000-4000-8000-000000000014','77350000-0000-4000-8000-000000000002',
     '77350000-0000-4000-8000-000000000003','staging','rotate',decode(repeat('14',32),'hex'))),
  'the broker can recover a durable failed verification without contacting the provider again'
);

select throws_ok(
  $$ select * from private.replay_platform_provider_operation(
     '77350000-0000-4000-8000-000000000014','77350000-0000-4000-8000-000000000002',
     '77350000-0000-4000-8000-000000000003','development','rotate',decode(repeat('14',32),'hex')) $$,
  '23505','platform_provider_credential_operation_conflict',
  'the replay lookup is bound to the deployment environment'
);

select * from finish();
rollback;
