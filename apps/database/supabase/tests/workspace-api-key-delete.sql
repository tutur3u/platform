-- Deleting a workspace API key (revocation control) must not depend on a
-- sequential scan of unrelated high-volume tables. Every foreign key that
-- references public.workspace_api_keys(id) is checked by Postgres on each key
-- delete (cascade or set null). Without an index on the referencing column
-- that check scans the whole child table, which can exceed the API statement
-- timeout and turn a revoke into HTTP 500 ("Error deleting workspace API key").
-- Deleting a key also cascades to workspace_ai_executions, and each cascaded
-- execution row triggers the same check for the tables that reference
-- workspace_ai_executions(id) (e.g. ai_credit_transactions), so those foreign
-- keys need an index too.
begin;

create extension if not exists pgtap with schema extensions;

set local search_path = public, extensions;

select plan(8);

-- 1. Every FK onto workspace_api_keys, or onto the cascaded
--    workspace_ai_executions, has a valid, ready index led by the FK column (a partial index is fine only when it excludes NULLs, which an
--    equality lookup on the key id always satisfies).
select is(
  (
    select coalesce(
      string_agg(
        format('%s(%s)', c.conrelid::regclass, a.attname),
        ', '
        order by c.conrelid::regclass::text, a.attname
      ),
      ''
    )
    from pg_constraint c
    join pg_attribute a
      on a.attrelid = c.conrelid
     and a.attnum = c.conkey[1]
    where c.contype = 'f'
      and c.confrelid in (
        'public.workspace_api_keys'::regclass,
        'public.workspace_ai_executions'::regclass
      )
      and not exists (
        select 1
        from pg_index i
        where i.indrelid = c.conrelid
          and i.indisvalid
          and i.indisready
          and i.indkey[0] = c.conkey[1]
          and (
            i.indpred is null
            or pg_get_expr(i.indpred, i.indrelid)
              ~ ('^\(?' || quote_ident(a.attname) || ' IS NOT NULL\)?$')
          )
      )
  ),
  '',
  'every foreign key reached by a key delete has a supporting index'
);

select ok(
  exists (
    select 1
    from pg_constraint
    where contype = 'f'
      and confrelid = 'public.workspace_api_keys'::regclass
      and conrelid = 'public.workspace_ai_executions'::regclass
  ),
  'control: workspace_ai_executions still references workspace_api_keys'
);

select ok(
  exists (
    select 1
    from pg_constraint
    where contype = 'f'
      and confrelid = 'public.workspace_api_keys'::regclass
      and conrelid = 'public.abuse_activity_signals'::regclass
  ),
  'control: abuse_activity_signals still references workspace_api_keys'
);

-- 2. Behavior: deleting a key that has rows in every referencing table works
--    for the service role (the role the DELETE route uses), cascades the
--    cascading children and nulls the set-null children.
insert into public.users (id, display_name)
values ('5a000000-0000-4000-8000-000000000001', 'API key delete owner')
on conflict (id) do nothing;

insert into public.workspaces (id, name, creator_id, personal)
values (
  '5a000000-0000-4000-8000-0000000000a1',
  'API key delete workspace',
  '5a000000-0000-4000-8000-000000000001',
  false
);

insert into public.workspace_api_keys (id, ws_id, name, key_prefix, key_hash)
values
  (
    '5a000000-0000-4000-8000-0000000000b1',
    '5a000000-0000-4000-8000-0000000000a1',
    'delete me',
    'ttr_del0001',
    'hash-delete-me'
  ),
  (
    '5a000000-0000-4000-8000-0000000000b2',
    '5a000000-0000-4000-8000-0000000000a1',
    'keep me',
    'ttr_keep001',
    'hash-keep-me'
  );

insert into public.workspace_api_key_usage_logs
  (api_key_id, ws_id, endpoint, method, status_code)
values
  ('5a000000-0000-4000-8000-0000000000b1',
   '5a000000-0000-4000-8000-0000000000a1', '/x', 'POST', 200),
  ('5a000000-0000-4000-8000-0000000000b2',
   '5a000000-0000-4000-8000-0000000000a1', '/x', 'POST', 200);

insert into public.workspace_ai_executions
  (ws_id, api_key_id, system_prompt, input, output, input_tokens,
   output_tokens, reasoning_tokens, total_tokens, finish_reason, model_id)
select
  '5a000000-0000-4000-8000-0000000000a1', k.id, '', '', '', 0, 0, 0, 0,
  'stop', (select id from private.ai_models order by id limit 1)
from (values
  ('5a000000-0000-4000-8000-0000000000b1'::uuid),
  ('5a000000-0000-4000-8000-0000000000b2'::uuid)
) as k(id);

insert into public.abuse_activity_signals
  (subject_type, subject_key, api_key_id, signal_type)
values
  ('api_key', '5a000000-0000-4000-8000-0000000000b1',
   '5a000000-0000-4000-8000-0000000000b1', 'auth_failure'),
  ('api_key', '5a000000-0000-4000-8000-0000000000b2',
   '5a000000-0000-4000-8000-0000000000b2', 'auth_failure');

insert into public.abuse_reputation_subjects
  (subject_type, subject_key, api_key_id)
values
  ('api_key', '5a000000-0000-4000-8000-0000000000b1',
   '5a000000-0000-4000-8000-0000000000b1');

set local role service_role;

select lives_ok(
  $$delete from public.workspace_api_keys
    where id = '5a000000-0000-4000-8000-0000000000b1'
      and ws_id = '5a000000-0000-4000-8000-0000000000a1'$$,
  'service role can delete an API key that has dependent rows'
);

select is(
  (select count(*)::int from public.workspace_api_keys
    where id = '5a000000-0000-4000-8000-0000000000b1'),
  0,
  'the revoked key is gone'
);

select is(
  (select (
      (select count(*) from public.workspace_api_key_usage_logs
        where api_key_id = '5a000000-0000-4000-8000-0000000000b1')
    + (select count(*) from public.workspace_ai_executions
        where api_key_id = '5a000000-0000-4000-8000-0000000000b1')
  )::int),
  0,
  'cascading children of the revoked key are removed'
);

select is(
  (select count(*)::int from public.abuse_activity_signals
    where subject_key = '5a000000-0000-4000-8000-0000000000b1'
      and api_key_id is null),
  1,
  'set-null children of the revoked key lose the reference but remain'
);

select is(
  (select count(*)::int from public.workspace_ai_executions
    where api_key_id = '5a000000-0000-4000-8000-0000000000b2'),
  1,
  'the other key keeps its rows'
);

reset role;

select * from finish();

rollback;
