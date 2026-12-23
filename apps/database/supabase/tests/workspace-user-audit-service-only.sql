-- Only the service role can call the people audit functions.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(25);

create temp table audit_functions (signature text) on commit drop;
insert into audit_functions values
  ('public.workspace_user_audit_filtered_feed(uuid,timestamptz,timestamptz,text,text,text,text)'),
  ('public.list_workspace_user_audit_feed(uuid,timestamptz,timestamptz,text,text,text,text,integer,integer)'),
  ('public.summarize_workspace_user_audit_feed(uuid,timestamptz,timestamptz,text,text,text,text)'),
  ('public.list_workspace_user_audit_bucket_counts(uuid,timestamptz,timestamptz,text,text,text,text,text)'),
  ('public.get_workspace_user_audit_view(uuid,timestamptz,timestamptz,text,text,text,text,text,integer,integer)');

select ok(
  not has_function_privilege(r, signature, 'execute'),
  r || ' cannot call ' || signature
) from audit_functions cross join unnest(array['anon', 'authenticated']) r;
select ok(
  has_function_privilege('service_role', signature, 'execute'),
  'service_role can call ' || signature
) from audit_functions;
select ok(
  not exists (
    select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    where p.oid = signature::regprocedure and a.grantee = 0
  ),
  'public has no right to call ' || signature
) from audit_functions;

insert into public.users (id) values ('00000000-0000-4000-8000-0000000ad001');
insert into public.workspaces (id, name, creator_id) values
  ('00000000-0000-4000-8000-0000000ad010', 'Audit rights fixture', '00000000-0000-4000-8000-0000000ad001');

-- The workspace creator has every permission and is still refused.
set local role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-0000000ad001","role":"authenticated"}',
  true
);
select throws_ok(q, '42501', 'permission denied for function ' || f, 'a direct call is refused: ' || f)
from (values
  ('workspace_user_audit_filtered_feed', $$select public.workspace_user_audit_filtered_feed('00000000-0000-4000-8000-0000000ad010', '2026-03-01T00:00:00Z', '2026-04-01T00:00:00Z')$$),
  ('list_workspace_user_audit_feed', $$select public.list_workspace_user_audit_feed('00000000-0000-4000-8000-0000000ad010', '2026-03-01T00:00:00Z', '2026-04-01T00:00:00Z')$$),
  ('summarize_workspace_user_audit_feed', $$select public.summarize_workspace_user_audit_feed('00000000-0000-4000-8000-0000000ad010', '2026-03-01T00:00:00Z', '2026-04-01T00:00:00Z')$$),
  ('list_workspace_user_audit_bucket_counts', $$select public.list_workspace_user_audit_bucket_counts('00000000-0000-4000-8000-0000000ad010', '2026-03-01T00:00:00Z', '2026-04-01T00:00:00Z', 'monthly')$$),
  ('get_workspace_user_audit_view', $$select public.get_workspace_user_audit_view('00000000-0000-4000-8000-0000000ad010', '2026-03-01T00:00:00Z', '2026-04-01T00:00:00Z', 'monthly')$$)
) direct(f, q);

select * from finish();
rollback;
