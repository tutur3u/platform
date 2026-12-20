-- GH-1681 pgTAP round-2 regressions: H1, L3, M2 (F2/F3/F5), L1, L2, L4.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(49);

insert into public.users (id) values
  ('16816000-0000-4000-8000-000000000001'), -- creator / full owner
  ('16816000-0000-4000-8000-000000000002'), -- viewer without view_confidential_amount
  ('16816000-0000-4000-8000-000000000003'), -- manager WITHOUT update_confidential_transactions
  ('16816000-0000-4000-8000-000000000004'), -- viewer denied coupon wallet W3
  ('16816000-0000-4000-8000-000000000005'), -- viewer denied sale wallet W4
  ('16816000-0000-4000-8000-000000000006'), -- viewer with 7_days expired window
  ('16816000-0000-4000-8000-000000000007'); -- conf writer without view_confidential_amount

insert into public.workspaces (id, name, personal, creator_id) values
  ('16816000-0000-4000-8000-000000000010', 'Synthetic R2 WS', false, '16816000-0000-4000-8000-000000000001');

insert into public.workspace_members (ws_id, user_id, type) values
  ('16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000001', 'MEMBER'),
  ('16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000002', 'MEMBER'),
  ('16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000003', 'MEMBER'),
  ('16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000004', 'MEMBER'),
  ('16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000005', 'MEMBER'),
  ('16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000006', 'MEMBER'),
  ('16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000007', 'MEMBER')
on conflict (ws_id, user_id) do nothing;

delete from public.workspace_default_permissions
where ws_id = '16816000-0000-4000-8000-000000000010';

insert into public.workspace_roles (id, ws_id, name) values
  ('16816000-0000-4000-8000-000000000051', '16816000-0000-4000-8000-000000000010', 'Ordinary Viewer'),
  ('16816000-0000-4000-8000-000000000052', '16816000-0000-4000-8000-000000000010', 'Plain Manager'),
  ('16816000-0000-4000-8000-000000000053', '16816000-0000-4000-8000-000000000010', 'No Coupon Wallet'),
  ('16816000-0000-4000-8000-000000000054', '16816000-0000-4000-8000-000000000010', 'No Sale Wallet'),
  ('16816000-0000-4000-8000-000000000055', '16816000-0000-4000-8000-000000000010', 'Expired Window Viewer'),
  ('16816000-0000-4000-8000-000000000056', '16816000-0000-4000-8000-000000000010', 'Conf Writer No View');

insert into public.workspace_role_permissions (role_id, ws_id, permission, enabled) values
  ('16816000-0000-4000-8000-000000000051', '16816000-0000-4000-8000-000000000010', 'view_transactions', true),
  ('16816000-0000-4000-8000-000000000051', '16816000-0000-4000-8000-000000000010', 'view_confidential_description', true),
  ('16816000-0000-4000-8000-000000000052', '16816000-0000-4000-8000-000000000010', 'manage_finance', true),
  ('16816000-0000-4000-8000-000000000052', '16816000-0000-4000-8000-000000000010', 'view_transactions', true),
  ('16816000-0000-4000-8000-000000000053', '16816000-0000-4000-8000-000000000010', 'view_transactions', true),
  ('16816000-0000-4000-8000-000000000054', '16816000-0000-4000-8000-000000000010', 'view_transactions', true),
  ('16816000-0000-4000-8000-000000000055', '16816000-0000-4000-8000-000000000010', 'view_transactions', true),
  ('16816000-0000-4000-8000-000000000056', '16816000-0000-4000-8000-000000000010', 'manage_finance', true),
  ('16816000-0000-4000-8000-000000000056', '16816000-0000-4000-8000-000000000010', 'create_confidential_transactions', true);

insert into public.workspace_role_members (role_id, user_id) values
  ('16816000-0000-4000-8000-000000000051', '16816000-0000-4000-8000-000000000002'),
  ('16816000-0000-4000-8000-000000000052', '16816000-0000-4000-8000-000000000003'),
  ('16816000-0000-4000-8000-000000000053', '16816000-0000-4000-8000-000000000004'),
  ('16816000-0000-4000-8000-000000000054', '16816000-0000-4000-8000-000000000005'),
  ('16816000-0000-4000-8000-000000000055', '16816000-0000-4000-8000-000000000006'),
  ('16816000-0000-4000-8000-000000000056', '16816000-0000-4000-8000-000000000007');

insert into private.workspace_wallets (id, ws_id, name, type, currency, balance) values
  ('16816000-0000-4000-8000-000000000101', '16816000-0000-4000-8000-000000000010', 'Holding W1', 'STANDARD', 'VND', 0),
  ('16816000-0000-4000-8000-000000000102', '16816000-0000-4000-8000-000000000010', 'Funding W2', 'STANDARD', 'VND', 9000000000),
  ('16816000-0000-4000-8000-000000000103', '16816000-0000-4000-8000-000000000010', 'Coupon W3', 'STANDARD', 'VND', 0),
  ('16816000-0000-4000-8000-000000000104', '16816000-0000-4000-8000-000000000010', 'Sale W4', 'STANDARD', 'VND', 0),
  ('16816000-0000-4000-8000-000000000105', '16816000-0000-4000-8000-000000000010', 'Other W5', 'STANDARD', 'VND', 0);

-- Whitelists:
-- Ordinary Viewer (0002): all 4 wallets, viewing_window='custom' (3650d; no view_confidential_amount)
-- No Coupon Wallet (0004): W1, W2, W4 (W3 denied!)
-- No Sale Wallet (0005): W1, W2, W3 (W4 denied!)
-- Expired Window Viewer (0006): W1, W2, W3, W4 with '7_days'
insert into public.workspace_role_wallet_whitelist (role_id, wallet_id, viewing_window, custom_days) values
  ('16816000-0000-4000-8000-000000000051', '16816000-0000-4000-8000-000000000101', 'custom', 3650),
  ('16816000-0000-4000-8000-000000000051', '16816000-0000-4000-8000-000000000102', 'custom', 3650),
  ('16816000-0000-4000-8000-000000000051', '16816000-0000-4000-8000-000000000103', 'custom', 3650),
  ('16816000-0000-4000-8000-000000000051', '16816000-0000-4000-8000-000000000104', 'custom', 3650),
  ('16816000-0000-4000-8000-000000000053', '16816000-0000-4000-8000-000000000101', 'custom', 3650),
  ('16816000-0000-4000-8000-000000000053', '16816000-0000-4000-8000-000000000102', 'custom', 3650),
  ('16816000-0000-4000-8000-000000000053', '16816000-0000-4000-8000-000000000104', 'custom', 3650),
  ('16816000-0000-4000-8000-000000000054', '16816000-0000-4000-8000-000000000101', 'custom', 3650),
  ('16816000-0000-4000-8000-000000000054', '16816000-0000-4000-8000-000000000102', 'custom', 3650),
  ('16816000-0000-4000-8000-000000000054', '16816000-0000-4000-8000-000000000103', 'custom', 3650),
  ('16816000-0000-4000-8000-000000000055', '16816000-0000-4000-8000-000000000101', '7_days', null),
  ('16816000-0000-4000-8000-000000000055', '16816000-0000-4000-8000-000000000102', '7_days', null),
  ('16816000-0000-4000-8000-000000000055', '16816000-0000-4000-8000-000000000103', '7_days', null),
  ('16816000-0000-4000-8000-000000000055', '16816000-0000-4000-8000-000000000104', '7_days', null);

select lives_ok(
  $$select private.create_finance_instrument_product(
    '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000001',
    'Synthetic Bank', 'Synthetic CD', '16816000-0000-4000-8000-000000000101'
  )$$,
  'R2 setup: creates standard product'
);

select lives_ok(
  $$select private.create_finance_rate_table(
    '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000001',
    (select id from private.finance_instrument_products where ws_id = '16816000-0000-4000-8000-000000000010' limit 1),
    date '2025-01-01', null,
    '[{"min_days":1,"max_days":1830}]'::jsonb,
    '[{"min_amount":0,"max_amount":null}]'::jsonb,
    '[{"band_index":0,"tier_index":0,"annual_rate":8.0}]'::jsonb,
    'active'
  )$$,
  'R2 setup: creates active rate table'
);

-- =========================================================================
-- H1 + M2 (F5): Public parent lot A (3 certs, recent) -> sell 1 -> child B (2 certs) -> coupon on child B
-- =========================================================================
select lives_ok(
  $$select private.create_finance_instrument_lot(
    '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000001',
    '16816000-0000-4000-8000-000000001001',
    (select id from private.finance_instrument_products where ws_id = '16816000-0000-4000-8000-000000000010' limit 1),
    3, (current_date - 4), null, null, null, null, null, null, false,
    '16816000-0000-4000-8000-000000000102'
  )$$,
  'H1 setup: creates public parent lot A (3 certs)'
);

select lives_ok(
  $$select private.record_finance_instrument_coupon(
    '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000001',
    '16816000-0000-4000-8000-000000002000', '16816000-0000-4000-8000-000000001001',
    (current_date - 3), 4000000, '16816000-0000-4000-8000-000000000103'
  )$$,
  'M2 F5 setup: records public coupon on parent A into W3 before split'
);

select lives_ok(
  $$select private.dispose_finance_instrument_lot(
    '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000001',
    '16816000-0000-4000-8000-000000003001', '16816000-0000-4000-8000-000000001001',
    (current_date - 2), 1, 'Split Buyer', '16816000-0000-4000-8000-000000000104'
  )$$,
  'H1 setup: partial-sells 1 of 3 certs creating public child B (2 certs)'
);

select lives_ok(
  $$select private.record_finance_instrument_coupon(
    '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000001',
    '16816000-0000-4000-8000-000000002001',
    (select id from private.finance_instrument_lots where ws_id = '16816000-0000-4000-8000-000000000010' and parent_lot_id = '16816000-0000-4000-8000-000000001001' limit 1),
    (current_date - 1), 4000000, '16816000-0000-4000-8000-000000000103'
  )$$,
  'H1 setup: records public coupon on child B into W3'
);

-- M2 (F5): Coupon wallet denied (user 0004 lacks W3) -> parent & child B both hidden in portfolio
select is(
  jsonb_array_length(
    private.read_finance_instruments_portfolio(
      '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000004', null
    )->'lots'
  ),
  0,
  'M2 Finding 5: denied coupon wallet W3 hides both child lot and ancestor from portfolio'
);

-- M2 (F5): Sale wallet denied (user 0005 lacks W4) -> parent & child B both hidden in portfolio
select is(
  jsonb_array_length(
    private.read_finance_instruments_portfolio(
      '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000005', null
    )->'lots'
  ),
  0,
  'M2 Finding 5: denied sale wallet W4 hides both parent lot and split child from portfolio'
);

-- M2 (F5) + L-A3: isolated expired coupon window (recent purchase+sale inside 7_days; ONLY old W3 coupon tx outside 7_days)
insert into public.wallet_transactions (id, amount, description, taken_at, wallet_id, platform_creator_id) values
  ('16816000-0000-4000-8000-000000006099', 8000000, 'Old W3 Coupon Tx', now() - interval '60 days', '16816000-0000-4000-8000-000000000103', '16816000-0000-4000-8000-000000000001');

select lives_ok(
  $$select private.create_finance_instrument_lot(
    '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000001',
    '16816000-0000-4000-8000-000000001002',
    (select id from private.finance_instrument_products where ws_id = '16816000-0000-4000-8000-000000000010' limit 1),
    2, (current_date - 3), null, null, null, null, null, null, false,
    '16816000-0000-4000-8000-000000000102'
  )$$,
  'L-A3 setup: creates recent lot 1002 inside 7_days window'
);

select lives_ok(
  $$select private.record_finance_instrument_coupon(
    '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000001',
    '16816000-0000-4000-8000-000000002099', '16816000-0000-4000-8000-000000001002',
    (current_date - 2), 4000000, '16816000-0000-4000-8000-000000000103',
    'manual', 'received', null, '16816000-0000-4000-8000-000000006099'
  )$$,
  'L-A3 setup: links 60-day-old W3 coupon tx onto recent lot 1002'
);

select lives_ok(
  $$select private.dispose_finance_instrument_lot(
    '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000001',
    '16816000-0000-4000-8000-000000003002', '16816000-0000-4000-8000-000000001002',
    (current_date - 1), 1, 'Recent Buyer', '16816000-0000-4000-8000-000000000104'
  )$$,
  'L-A3 setup: splits recent lot 1002 inside 7_days window'
);

select is(
  (
    select count(*)::int
    from jsonb_array_elements(
      private.read_finance_instruments_portfolio(
        '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000006', null
      )->'lots'
    ) l
    where l->>'id' = '16816000-0000-4000-8000-000000001002'
       or l->>'parent_lot_id' = '16816000-0000-4000-8000-000000001002'
  ),
  0,
  'M2 Finding 5 (L-A3): expired 7_days coupon window alone hides recent parent and split child'
);

-- H1: toggle parent lot A (1001) to confidential -> child B coupon posting must be confidential & quantity-free via ordinary reader!
select lives_ok(
  $$select private.update_finance_instrument_lot(
    '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000001',
    '16816000-0000-4000-8000-000000001001', null, null, null, null, null, true
  )$$,
  'H1: toggles split parent lot A to confidential'
);

select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role","sub":"16816000-0000-4000-8000-000000000002"}', true);

select ok(
  (
    with child_coupon_tx as (
      select fit.transaction_id
      from private.finance_instrument_transactions fit
      where fit.ws_id = '16816000-0000-4000-8000-000000000010'
        and fit.coupon_id = '16816000-0000-4000-8000-000000002001'
    ),
    reader_row as (
      select r.is_amount_confidential, r.is_description_confidential, r.is_category_confidential,
             r.amount, r.description
      from public.get_wallet_transactions_with_permissions(
        p_ws_id => '16816000-0000-4000-8000-000000000010',
        p_user_id => '16816000-0000-4000-8000-000000000002',
        p_transaction_ids => array(select transaction_id from child_coupon_tx)
      ) r
    )
    select count(*) = 1
       and bool_and(
         is_amount_confidential
         and is_description_confidential
         and is_category_confidential
         and amount is null
         and coalesce(description, '') !~ '\([0-9]+ certs\)'
       )
    from reader_row
  ),
  'H1: parent toggle flags child coupon confidential with no quantity through ordinary transaction reader'
);

-- =========================================================================
-- L3: Symmetric confidential -> public toggle
-- =========================================================================
-- L3a: refusal without update_confidential_transactions (user 0003 has manage_finance only)
select throws_ok(
  $$select private.update_finance_instrument_lot(
    '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000003',
    '16816000-0000-4000-8000-000000001001', null, null, null, null, null, false
  )$$,
  '42501', 'Insufficient permissions for confidential instruments',
  'L3: confidential->public toggle refused without update_confidential_transactions'
);

-- L3b: child B toggled to false under still-confidential parent A raises 55000 and rolls back all fields
select throws_ok(
  $$select private.update_finance_instrument_lot(
    '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000001',
    (select id from private.finance_instrument_lots where ws_id = '16816000-0000-4000-8000-000000000010' and parent_lot_id = '16816000-0000-4000-8000-000000001001' limit 1),
    null, null, null, null, 'SHOULD-ROLLBACK', false
  )$$,
  '55000',
  'Clear the confidential parent lot first',
  'L3-child-refusal: clearing child B under still-confidential parent A raises 55000'
);

select ok(
  (
    select is_confidential and bank_reference is null
    from private.finance_instrument_lots
    where ws_id = '16816000-0000-4000-8000-000000000010'
      and parent_lot_id = '16816000-0000-4000-8000-000000001001'
    limit 1
  ) and (
    select bool_and(wt.is_amount_confidential and wt.is_description_confidential and wt.is_category_confidential)
    from private.finance_instrument_transactions fit
    join public.wallet_transactions wt on wt.id = fit.transaction_id
    where fit.ws_id = '16816000-0000-4000-8000-000000000010'
      and fit.coupon_id = '16816000-0000-4000-8000-000000002001'
  ) and (
    select (l->>'is_redacted')::boolean = true
    from jsonb_array_elements(
      private.read_finance_instruments_portfolio(
        '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000002', null
      )->'lots'
    ) l
    where l->>'parent_lot_id' = '16816000-0000-4000-8000-000000001001'
    limit 1
  ),
  'L3: child under still-confidential parent rolls back fields, keeps flag+postings confidential, and stays hidden'
);

-- L3c: root clear on parent A clears created postings across A & B; separate borrowed confidential posting stays untouched
insert into public.wallet_transactions (id, amount, description, taken_at, wallet_id, platform_creator_id, is_amount_confidential, is_description_confidential, is_category_confidential) values
  ('16816000-0000-4000-8000-000000006101', -100000000, 'Borrowed Conf Out', now() - interval '2 days', '16816000-0000-4000-8000-000000000102', '16816000-0000-4000-8000-000000000001', true, true, true),
  ('16816000-0000-4000-8000-000000006102',  100000000, 'Borrowed Conf In',  now() - interval '2 days', '16816000-0000-4000-8000-000000000101', '16816000-0000-4000-8000-000000000001', true, true, true);
insert into public.workspace_wallet_transfers (from_transaction_id, to_transaction_id) values
  ('16816000-0000-4000-8000-000000006101', '16816000-0000-4000-8000-000000006102');

select lives_ok(
  $$select private.create_finance_instrument_lot(
    '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000001',
    '16816000-0000-4000-8000-000000001003',
    (select id from private.finance_instrument_products where ws_id = '16816000-0000-4000-8000-000000000010' limit 1),
    1, (current_date - 2), null, null, null, null, null, null, true,
    null, '16816000-0000-4000-8000-000000006101', '16816000-0000-4000-8000-000000006102'
  )$$,
  'L3 setup: creates confidential lot 1003 with borrowed confidential transfer'
);

select lives_ok(
  $$select private.update_finance_instrument_lot(
    '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000001',
    '16816000-0000-4000-8000-000000001001', null, null, null, null, null, false
  )$$,
  'L3: clears root parent lot A (1001) to public'
);

select lives_ok(
  $$select private.update_finance_instrument_lot(
    '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000001',
    '16816000-0000-4000-8000-000000001003', null, null, null, null, null, false
  )$$,
  'L3: clears root lot 1003 (borrowed links) to public'
);

select ok(
  (
    select bool_and(not wt.is_amount_confidential and not wt.is_description_confidential and not wt.is_category_confidential)
    from private.finance_instrument_transactions fit
    join public.wallet_transactions wt on wt.id = fit.transaction_id
    where fit.ws_id = '16816000-0000-4000-8000-000000000010'
      and to_jsonb(fit)->>'ownership' = 'created'
      and (fit.lot_id = '16816000-0000-4000-8000-000000001001'
           or fit.disposal_id = '16816000-0000-4000-8000-000000003001'
           or fit.coupon_id = '16816000-0000-4000-8000-000000002000')
  ) and (
    select bool_and(wt.is_amount_confidential and wt.is_description_confidential and wt.is_category_confidential)
    from public.wallet_transactions wt
    where wt.id in ('16816000-0000-4000-8000-000000006101', '16816000-0000-4000-8000-000000006102')
  ),
  'L3: root clear clears parent own created postings while leaving borrowed postings confidential'
);

-- L3 descendant preservation (RED on 967672bf): clearing parent P leaves child C flag=true and C coupon confidential through ordinary reader
select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', '{"role":"service_role","sub":"16816000-0000-4000-8000-000000000002"}', true);

select ok(
  (
    select is_confidential
    from private.finance_instrument_lots
    where ws_id = '16816000-0000-4000-8000-000000000010'
      and parent_lot_id = '16816000-0000-4000-8000-000000001001'
    limit 1
  ) and (
    with child_coupon_tx as (
      select fit.transaction_id
      from private.finance_instrument_transactions fit
      where fit.ws_id = '16816000-0000-4000-8000-000000000010'
        and fit.coupon_id = '16816000-0000-4000-8000-000000002001'
    )
    select count(*) = 1
       and bool_and(r.is_amount_confidential and r.is_description_confidential and r.is_category_confidential and r.amount is null)
    from public.get_wallet_transactions_with_permissions(
      p_ws_id => '16816000-0000-4000-8000-000000000010',
      p_user_id => '16816000-0000-4000-8000-000000000002',
      p_transaction_ids => array(select transaction_id from child_coupon_tx)
    ) r
  ),
  'L3-descendant: clearing parent P keeps child C flag true and child C coupon confidential via ordinary reader'
);

-- L3 top-down child clear: once parent P is public, explicitly clearing child C clears C own created postings
select lives_ok(
  $$select private.update_finance_instrument_lot(
    '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000001',
    (select id from private.finance_instrument_lots where ws_id = '16816000-0000-4000-8000-000000000010' and parent_lot_id = '16816000-0000-4000-8000-000000001001' limit 1),
    null, null, null, null, null, false
  )$$,
  'L3: explicitly clears child C after parent P is public'
);

select ok(
  (
    select not is_confidential
    from private.finance_instrument_lots
    where ws_id = '16816000-0000-4000-8000-000000000010'
      and parent_lot_id = '16816000-0000-4000-8000-000000001001'
    limit 1
  ) and (
    select bool_and(not wt.is_amount_confidential and not wt.is_description_confidential and not wt.is_category_confidential)
    from private.finance_instrument_transactions fit
    join public.wallet_transactions wt on wt.id = fit.transaction_id
    where fit.ws_id = '16816000-0000-4000-8000-000000000010'
      and fit.coupon_id = '16816000-0000-4000-8000-000000002001'
  ),
  'L3: clearing child C after parent P clears child C flag and own created coupon posting'
);

-- =========================================================================
-- M2 (F3): Refusal of unlinked transfer counterpart leg on toggle + rollback assertion
-- =========================================================================
insert into public.wallet_transactions (id, amount, description, taken_at, wallet_id, platform_creator_id) values
  ('16816000-0000-4000-8000-000000006201', -100000000, 'Partial Link Out', now() - interval '2 days', '16816000-0000-4000-8000-000000000102', '16816000-0000-4000-8000-000000000001'),
  ('16816000-0000-4000-8000-000000006202',  100000000, 'Unlinked Counterpart In', now() - interval '2 days', '16816000-0000-4000-8000-000000000101', '16816000-0000-4000-8000-000000000001');
insert into public.workspace_wallet_transfers (from_transaction_id, to_transaction_id) values
  ('16816000-0000-4000-8000-000000006201', '16816000-0000-4000-8000-000000006202');

select lives_ok(
  $$select private.create_finance_instrument_lot(
    '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000001',
    '16816000-0000-4000-8000-000000001004',
    (select id from private.finance_instrument_products where ws_id = '16816000-0000-4000-8000-000000000010' limit 1),
    1, (current_date - 2), null, null, null, null, null, null, false,
    null, '16816000-0000-4000-8000-000000006201', null
  )$$,
  'M2 F3 setup: links only one leg of an external transfer to public lot 1004'
);

select throws_ok(
  $$select private.update_finance_instrument_lot(
    '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000001',
    '16816000-0000-4000-8000-000000001004', null, null, null, null, null, true
  )$$,
  '55000', null,
  'M2 Finding 3: refuses marking lot confidential when a linked transfer has an unlinked leg'
);

select ok(
  not exists (
    select 1 from public.wallet_transactions
    where id in ('16816000-0000-4000-8000-000000006201', '16816000-0000-4000-8000-000000006202')
      and (is_amount_confidential or is_description_confidential or is_category_confidential)
  ) and not (
    select is_confidential from private.finance_instrument_lots
    where id = '16816000-0000-4000-8000-000000001004'
  ),
  'M2 Finding 3: rollback verified - neither lot nor postings flagged confidential after refusal'
);

-- =========================================================================
-- M2 (F2): validate_borrowed_tx wallet window checks + trigger leg checks
-- =========================================================================
insert into public.wallet_transactions (id, amount, description, taken_at, wallet_id, platform_creator_id) values
  ('16816000-0000-4000-8000-000000006301', 4000000, 'W3 Recent Tx', now() - interval '1 day', '16816000-0000-4000-8000-000000000103', '16816000-0000-4000-8000-000000000001'),
  ('16816000-0000-4000-8000-000000006302', 4000000, 'W3 Old Tx', now() - interval '60 days', '16816000-0000-4000-8000-000000000103', '16816000-0000-4000-8000-000000000001');

select throws_ok(
  $$select private.finance_instrument_validate_borrowed_tx(
    '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000004',
    '16816000-0000-4000-8000-000000006301', false
  )$$,
  '42501', 'Insufficient permissions for linked wallet',
  'M2 Finding 2: validate_borrowed_tx refuses actor with no wallet window on W3'
);

select throws_ok(
  $$select private.finance_instrument_validate_borrowed_tx(
    '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000006',
    '16816000-0000-4000-8000-000000006302', false
  )$$,
  '42501', 'Insufficient permissions for linked wallet',
  'M2 Finding 2: validate_borrowed_tx refuses actor with expired 7_days viewing window'
);

-- =========================================================================
-- L1: ownership has NO default -> omitting ownership raises 23502 NOT NULL
-- =========================================================================
insert into public.wallet_transactions (id, amount, description, taken_at, wallet_id) values
  ('16816000-0000-4000-8000-000000006401', 100000000, 'No Ownership Tx', now(), '16816000-0000-4000-8000-000000000101');

select throws_ok(
  $$insert into private.finance_instrument_transactions (ws_id, lot_id, transaction_id, role)
    values ('16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000001004', '16816000-0000-4000-8000-000000006401', 'purchase_in')$$,
  '23502', null,
  'L1: finance_instrument_transactions insert without ownership fails NOT NULL'
);

-- =========================================================================
-- M2 (F2) + L2: link trigger wallet, sign, purchase principal, coupon wallet & sale leg checks
-- =========================================================================
insert into public.wallet_transactions (id, amount, description, taken_at, wallet_id) values
  ('16816000-0000-4000-8000-000000006501',  100000000, 'Wrong Wallet PurchaseIn',  now(), '16816000-0000-4000-8000-000000000105'),
  ('16816000-0000-4000-8000-000000006502', -100000000, 'Wrong Sign PurchaseIn',    now(), '16816000-0000-4000-8000-000000000101'),
  ('16816000-0000-4000-8000-000000006503',   50000000, 'Wrong Amt PurchaseIn',     now(), '16816000-0000-4000-8000-000000000101'),
  ('16816000-0000-4000-8000-000000006504',    4000000, 'Wrong Wallet Coupon',      now(), '16816000-0000-4000-8000-000000000105'),
  ('16816000-0000-4000-8000-000000006505',   -4000000, 'Wrong Sign Coupon',        now(), '16816000-0000-4000-8000-000000000103'),
  ('16816000-0000-4000-8000-000000006506',  100000000, 'Wrong Sign SalePrinOut',   now(), '16816000-0000-4000-8000-000000000101'),
  ('16816000-0000-4000-8000-000000006507',  100000000, 'Wrong Wallet SalePrinIn',  now(), '16816000-0000-4000-8000-000000000105'),
  ('16816000-0000-4000-8000-000000006508',     100000, 'Wrong Wallet SaleReturn',  now(), '16816000-0000-4000-8000-000000000105');

select throws_ok(
  $$insert into private.finance_instrument_transactions (ws_id, lot_id, transaction_id, role, ownership)
    values ('16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000001004', '16816000-0000-4000-8000-000000006501', 'purchase_in', 'linked')$$,
  '22023', 'Invalid purchase_in transaction leg',
  'M2 Finding 2: link trigger refuses purchase_in in wrong wallet'
);

select throws_ok(
  $$insert into private.finance_instrument_transactions (ws_id, lot_id, transaction_id, role, ownership)
    values ('16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000001004', '16816000-0000-4000-8000-000000006502', 'purchase_in', 'linked')$$,
  '22023', 'Invalid purchase_in transaction leg',
  'M2 Finding 2: link trigger refuses purchase_in with negative sign'
);

select throws_ok(
  $$insert into private.finance_instrument_transactions (ws_id, lot_id, transaction_id, role, ownership)
    values ('16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000001004', '16816000-0000-4000-8000-000000006503', 'purchase_in', 'linked')$$,
  '22023', 'Invalid purchase_in transaction leg',
  'L2: link trigger refuses borrowed purchase_in whose amount differs from lot principal'
);

select throws_ok(
  $$insert into private.finance_instrument_transactions (ws_id, coupon_id, transaction_id, role, ownership)
    values ('16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000002001', '16816000-0000-4000-8000-000000006504', 'coupon', 'linked')$$,
  '22023', 'Invalid coupon transaction leg',
  'L2: link trigger refuses borrowed coupon leg whose wallet differs from receiving_wallet_id'
);

select throws_ok(
  $$insert into private.finance_instrument_transactions (ws_id, coupon_id, transaction_id, role, ownership)
    values ('16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000002001', '16816000-0000-4000-8000-000000006505', 'coupon', 'linked')$$,
  '22023', 'Invalid coupon transaction leg',
  'M2 Finding 2: link trigger refuses negative coupon leg'
);

select throws_ok(
  $$insert into private.finance_instrument_transactions (ws_id, disposal_id, transaction_id, role, ownership)
    values ('16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000003001', '16816000-0000-4000-8000-000000006506', 'sale_principal_out', 'linked')$$,
  '22023', 'Invalid sale_principal_out transaction leg',
  'L2: link trigger refuses sale_principal_out with wrong sign'
);

select throws_ok(
  $$insert into private.finance_instrument_transactions (ws_id, disposal_id, transaction_id, role, ownership)
    values ('16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000003001', '16816000-0000-4000-8000-000000006507', 'sale_principal_in', 'linked')$$,
  '22023', 'Invalid sale_principal_in transaction leg',
  'L2: link trigger refuses sale_principal_in in wrong wallet'
);

select throws_ok(
  $$insert into private.finance_instrument_transactions (ws_id, disposal_id, transaction_id, role, ownership)
    values ('16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000003001', '16816000-0000-4000-8000-000000006508', 'sale_return', 'linked')$$,
  '22023', 'Invalid sale_return transaction leg',
  'L2: link trigger refuses sale_return in wrong wallet'
);

-- =========================================================================
-- L4: principal and table_return each <= MAX_SAFE_INTEGER, but sum > MAX_SAFE_INTEGER -> 22003
-- =========================================================================
select lives_ok(
  $$select private.create_finance_instrument_product(
    '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000001',
    'Synthetic Bank', 'Large Face CD', '16816000-0000-4000-8000-000000000101',
    'VND', 90000000000000
  )$$,
  'L4 setup: creates high-face-value product (9e13)'
);

select lives_ok(
  $$select private.create_finance_rate_table(
    '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000001',
    (select id from private.finance_instrument_products where ws_id = '16816000-0000-4000-8000-000000000010' and product_name = 'Large Face CD' limit 1),
    date '2025-01-01', null,
    '[{"min_days":1,"max_days":1830}]'::jsonb,
    '[{"min_amount":0,"max_amount":null}]'::jsonb,
    '[{"band_index":0,"tier_index":0,"annual_rate":5.0}]'::jsonb,
    'active'
  )$$,
  'L4 setup: creates 5% rate table for Large Face CD'
);

select lives_ok(
  $$select private.create_finance_instrument_lot(
    '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000001',
    '16816000-0000-4000-8000-000000001099',
    (select id from private.finance_instrument_products where ws_id = '16816000-0000-4000-8000-000000000010' and product_name = 'Large Face CD' limit 1),
    100, date '2025-01-01'
  )$$,
  'L4 setup: creates 100-cert lot with safe principal 9e15 <= MAX_SAFE_INTEGER'
);

select throws_ok(
  $$select private.dispose_finance_instrument_lot(
    '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000001',
    '16816000-0000-4000-8000-000000003099', '16816000-0000-4000-8000-000000001099',
    date '2026-01-01', 100, 'Safe Sum Overflow Buyer', '16816000-0000-4000-8000-000000000104'
  )$$,
  '22003', null,
  'L4: principal (9e15) and table_return (4.5e14) each safe, but sum > MAX_SAFE_INTEGER raises 22003'
);


-- L-A5: 3-level lineage A -> B -> C (sale on B, coupon on C) -> toggle A marks EVERY created posting in tree confidential with no quantity
select lives_ok(
  $$select private.create_finance_instrument_lot(
    '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000001',
    '16816000-0000-4000-8000-000000001005',
    (select id from private.finance_instrument_products where ws_id = '16816000-0000-4000-8000-000000000010' limit 1),
    3, (current_date - 4), null, null, null, null, null, null, false,
    '16816000-0000-4000-8000-000000000102'
  )$$,
  'L-A5 setup: creates root lot A (3 certs)'
);

select lives_ok(
  $$select private.dispose_finance_instrument_lot(
    '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000001',
    '16816000-0000-4000-8000-000000003005', '16816000-0000-4000-8000-000000001005',
    (current_date - 3), 1, 'Buyer B', '16816000-0000-4000-8000-000000000104'
  )$$,
  'L-A5 setup: splits A -> child B (2 certs)'
);

select lives_ok(
  $$select private.dispose_finance_instrument_lot(
    '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000001',
    '16816000-0000-4000-8000-000000003006',
    (select id from private.finance_instrument_lots where ws_id = '16816000-0000-4000-8000-000000000010' and parent_lot_id = '16816000-0000-4000-8000-000000001005' limit 1),
    (current_date - 2), 1, 'Buyer C', '16816000-0000-4000-8000-000000000104'
  )$$,
  'L-A5 setup: splits B -> grandchild C (1 cert)'
);

select lives_ok(
  $$select private.record_finance_instrument_coupon(
    '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000001',
    '16816000-0000-4000-8000-000000002006',
    (select c.id from private.finance_instrument_lots b join private.finance_instrument_lots c on c.parent_lot_id = b.id where b.parent_lot_id = '16816000-0000-4000-8000-000000001005' limit 1),
    (current_date - 1), 4000000, '16816000-0000-4000-8000-000000000103'
  )$$,
  'L-A5 setup: records coupon on grandchild C'
);

select lives_ok(
  $$select private.update_finance_instrument_lot(
    '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000001',
    '16816000-0000-4000-8000-000000001005', null, null, null, null, null, true
  )$$,
  'L-A5: toggles root A confidential across A->B->C'
);

select ok(
  (
    select count(*) >= 7
       and bool_and(wt.is_amount_confidential and wt.is_description_confidential and wt.is_category_confidential)
       and not bool_or(wt.description ~ '\([0-9]+ certs\)')
    from private.finance_instrument_transactions fit
    join public.wallet_transactions wt on wt.id = fit.transaction_id
    where fit.ws_id = '16816000-0000-4000-8000-000000000010'
      and to_jsonb(fit)->>'ownership' = 'created'
      and (fit.lot_id = '16816000-0000-4000-8000-000000001005'
           or fit.disposal_id in ('16816000-0000-4000-8000-000000003005', '16816000-0000-4000-8000-000000003006')
           or fit.coupon_id = '16816000-0000-4000-8000-000000002006')
  ),
  'L-A5: toggling A flags every created posting in A->B->C (purchase, sales, C coupon) confidential with no quantity'
);

-- L-C2: confidential lot proceeds mismatch raises static message with NO amounts when actor lacks view_confidential_amount
select throws_ok(
  $$select private.dispose_finance_instrument_lot(
    '16816000-0000-4000-8000-000000000010', '16816000-0000-4000-8000-000000000007',
    '16816000-0000-4000-8000-000000003007',
    (select c.id from private.finance_instrument_lots b join private.finance_instrument_lots c on c.parent_lot_id = b.id where b.parent_lot_id = '16816000-0000-4000-8000-000000001005' limit 1),
    current_date, 1, 'NoLeak Buyer', '16816000-0000-4000-8000-000000000104',
    1, false
  )$$,
  '22000',
  'Received amount does not match computed proceeds',
  'L-C2: confidential lot mismatch raises static message with no proceeds amount without view_confidential_amount'
);

select * from finish();
rollback;
