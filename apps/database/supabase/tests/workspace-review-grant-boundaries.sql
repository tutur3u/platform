begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(15);

insert into public.calendar_event_colors (value)
values ('BLUE'), ('PURPLE'), ('GREEN')
on conflict do nothing;

insert into auth.users (id)
values ('5c460000-0000-4000-8000-000000000001');

insert into public.workspaces (id, name, personal, creator_id)
values
  ('5c460000-0000-4000-8000-000000000002', 'Review grant team', false,
    '5c460000-0000-4000-8000-000000000001'),
  ('5c460000-0000-4000-8000-000000000003', 'Paid Pro team', false,
    '5c460000-0000-4000-8000-000000000001');

insert into public.workspace_members (ws_id, user_id, type)
values ('5c460000-0000-4000-8000-000000000002',
  '5c460000-0000-4000-8000-000000000001', 'MEMBER')
on conflict (ws_id, user_id) do nothing;

insert into private.workspace_subscription_products (id, tier, pricing_model, price)
values
  ('5c460000-0000-4000-8000-000000000004', 'PLUS', 'fixed', 9),
  ('5c460000-0000-4000-8000-000000000005', 'PRO', 'fixed', 19);

insert into public.workspace_subscriptions (ws_id, product_id, status, polar_subscription_id)
values
  ('5c460000-0000-4000-8000-000000000002',
    '5c460000-0000-4000-8000-000000000004', 'active', 't4-review-paid-plus'),
  ('5c460000-0000-4000-8000-000000000003',
    '5c460000-0000-4000-8000-000000000005', 'active', 't4-review-paid-pro');

-- Both queries share the enclosing statement timestamp.
create function pg_temp.resolve_at_grant_boundary(
  created_offset interval,
  expires_offset interval,
  revoked boolean
)
returns public.workspace_product_tier
language plpgsql
as $$
begin
  insert into private.workspace_review_plan_grants
    (id, ws_id, tier, created_at, created_by, reason, expires_at, revoked_at, revoked_by)
  values
    ('5c460000-0000-4000-8000-000000000006',
     '5c460000-0000-4000-8000-000000000002', 'PRO',
     statement_timestamp() + created_offset, '5c460000-0000-4000-8000-000000000001',
     'Exact boundary fixture', statement_timestamp() + expires_offset,
     case when revoked then statement_timestamp() end,
     case when revoked then '5c460000-0000-4000-8000-000000000001'::uuid end)
  on conflict (id) do update set
    created_at = excluded.created_at, expires_at = excluded.expires_at,
    revoked_at = excluded.revoked_at, revoked_by = excluded.revoked_by;

  return public._resolve_workspace_tier('5c460000-0000-4000-8000-000000000002');
end;
$$;

select is(pg_temp.resolve_at_grant_boundary('1 microsecond', '1 day', false)::text,
  'PLUS', 'a grant does not apply before its creation instant');
select is(pg_temp.resolve_at_grant_boundary('0 seconds', '1 day', false)::text,
  'PRO', 'a grant applies at its creation instant');
select is(pg_temp.resolve_at_grant_boundary('-1 day', '0 seconds', false)::text,
  'PLUS', 'a grant stops at its exact expiry instant');
select is(pg_temp.resolve_at_grant_boundary('-1 day', '1 day', true)::text,
  'PLUS', 'a revoked grant loses to the active paid tier before expiry');

insert into private.workspace_review_plan_grants
  (id, ws_id, tier, created_by, reason, expires_at)
values
  ('5c460000-0000-4000-8000-000000000007',
    '5c460000-0000-4000-8000-000000000003', 'PLUS',
    '5c460000-0000-4000-8000-000000000001', 'Lower review grant', now() + interval '1 day');

select is(public._resolve_workspace_tier('5c460000-0000-4000-8000-000000000003')::text,
  'PRO', 'a higher paid tier takes precedence over a lower active grant');

select is(pg_temp.resolve_at_grant_boundary('-1 day', '1 day', false)::text,
  'PRO', 'a higher grant takes precedence over a lower paid tier');

insert into private.workspace_review_plan_grants
  (id, ws_id, tier, created_by, reason, expires_at)
values
  ('5c460000-0000-4000-8000-000000000008',
    '5c460000-0000-4000-8000-000000000002', 'PLUS',
    '5c460000-0000-4000-8000-000000000001', 'Longer lower grant', now() + interval '2 days');

select is(public._resolve_workspace_tier('5c460000-0000-4000-8000-000000000002')::text,
  'PRO', 'the highest active grant wins even when a lower grant expires later');

select results_eq(
  $$select public._resolve_workspace_tier(id)::text
    from public.workspaces
    where creator_id = '5c460000-0000-4000-8000-000000000001' and personal$$,
  $$values ('FREE'::text)$$,
  'a granted team does not raise its owner''s personal workspace tier'
);

select ok(
  (select relrowsecurity from pg_class where oid = 'private.workspace_review_plan_grants'::regclass)
  and not has_table_privilege('authenticated', 'private.workspace_review_plan_grants', 'INSERT')
  and not has_table_privilege('authenticated', 'private.workspace_review_plan_grants', 'UPDATE')
  and not has_function_privilege('authenticated',
    'public.revoke_workspace_review_plan_grant(uuid,uuid,uuid)', 'EXECUTE'),
  'authenticated members lack direct grant writes and revoke RPC access'
);

select is(
  public.get_workspace_storage_limit('5c460000-0000-4000-8000-000000000002'),
  public.get_workspace_storage_limit('5c460000-0000-4000-8000-000000000003'),
  'grant-backed Pro and subscription-backed Pro receive the same default storage limit'
);

select is(
  public.get_workspace_storage_limit('5c460000-0000-4000-8000-000000000002'),
  107374182400::bigint,
  'a Pro review grant gives the workspace 100 GiB'
);

select ok(
  not has_function_privilege('anon', 'public.get_workspace_storage_limit(uuid)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public._resolve_workspace_tier(uuid)', 'EXECUTE')
  and has_function_privilege('service_role', 'public._resolve_workspace_tier(uuid)', 'EXECUTE'),
  'quota and tier resolver retain their execute boundaries'
);

set local role authenticated;
set local request.jwt.claim.sub = '5c460000-0000-4000-8000-000000000001';
select is(
  public.get_workspace_storage_limit('5c460000-0000-4000-8000-000000000002'),
  107374182400::bigint,
  'a workspace member can read the effective quota'
);
set local request.jwt.claim.sub = '5c460000-0000-4000-8000-000000000009';
select throws_ok(
  $$select public.get_workspace_storage_limit('5c460000-0000-4000-8000-000000000002')$$,
  '42501', 'Workspace access denied', 'a nonmember cannot learn the effective quota'
);
reset role;

set local role service_role;
select is(
  public.get_workspace_storage_limit('5c460000-0000-4000-8000-000000000002'),
  107374182400::bigint,
  'the service role can read the effective quota without a workspace member session'
);
reset role;

select * from finish();
rollback;
