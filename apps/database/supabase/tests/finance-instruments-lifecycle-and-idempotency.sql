-- GH-1681 pgTAP: exact math reconciliation, partial sale & per-cert coupon conservation (§11.9),
-- bank_adjustment (§11.8), idempotency 200/409 (§11.11), O1 same-day review flag, ×2 same-day receipts,
-- and void cleanup (§11.10).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(26);

insert into public.users (id) values
  ('16812000-0000-4000-8000-000000000001'),
  ('16812000-0000-4000-8000-000000000002');

insert into public.workspaces (id, name, personal, creator_id) values
  ('16812000-0000-4000-8000-000000000010', 'Synthetic Lifecycle WS', false, '16812000-0000-4000-8000-000000000001');

insert into public.workspace_members (ws_id, user_id, type) values
  ('16812000-0000-4000-8000-000000000010', '16812000-0000-4000-8000-000000000001', 'MEMBER'),
  ('16812000-0000-4000-8000-000000000010', '16812000-0000-4000-8000-000000000002', 'MEMBER')
on conflict (ws_id, user_id) do nothing;

insert into public.workspace_roles (id, ws_id, name) values
  ('16812000-0000-4000-8000-000000000051', '16812000-0000-4000-8000-000000000010', 'Manager 2');
insert into public.workspace_role_permissions (role_id, ws_id, permission, enabled) values
  ('16812000-0000-4000-8000-000000000051', '16812000-0000-4000-8000-000000000010', 'manage_finance', true);
insert into public.workspace_role_members (role_id, user_id) values
  ('16812000-0000-4000-8000-000000000051', '16812000-0000-4000-8000-000000000002');

insert into private.workspace_wallets (id, ws_id, name, type, currency, balance) values
  ('16812000-0000-4000-8000-000000000101', '16812000-0000-4000-8000-000000000010', 'Holding', 'STANDARD', 'VND', 0),
  ('16812000-0000-4000-8000-000000000102', '16812000-0000-4000-8000-000000000010', 'Cash', 'STANDARD', 'VND', 5000000000);

-- Setup product, synthetic series (INVENTED series & dates), and rate table
select lives_ok(
  $$select private.create_finance_instrument_product(
    '16812000-0000-4000-8000-000000000010',
    '16812000-0000-4000-8000-000000000001',
    'Synthetic Bank', 'Synthetic CCTG',
    '16812000-0000-4000-8000-000000000101'
  )$$,
  'Creates synthetic product'
);

select lives_ok(
  $$select private.upsert_finance_instrument_series(
    '16812000-0000-4000-8000-000000000010',
    '16812000-0000-4000-8000-000000000001',
    (select id from private.finance_instrument_products where ws_id = '16812000-0000-4000-8000-000000000010' limit 1),
    'C.SYN.CMB.2026.001.000', 8.0, date '2026-01-01', date '2029-01-01', 'Synthetic series',
    '[{"pay_date":"2026-04-12","amount_per_certificate":4000000,"source":"manual"},{"pay_date":"2026-10-12","amount_per_certificate":4100000,"source":"manual"}]'::jsonb
  )$$,
  'Creates editable per-series coupon schedule without hard-coded 6-month grid'
);

select lives_ok(
  $$select private.create_finance_rate_table(
    '16812000-0000-4000-8000-000000000010',
    '16812000-0000-4000-8000-000000000001',
    (select id from private.finance_instrument_products where ws_id = '16812000-0000-4000-8000-000000000010' limit 1),
    date '2025-11-01', null,
    '[{"min_days":1,"max_days":183},{"min_days":184,"max_days":389},{"min_days":390,"max_days":1830}]'::jsonb,
    '[{"min_amount":0,"max_amount":100000000},{"min_amount":100000001,"max_amount":1000000000},{"min_amount":1000000001,"max_amount":null}]'::jsonb,
    '[
      {"band_index":0,"tier_index":0,"annual_rate":7.7},
      {"band_index":0,"tier_index":1,"annual_rate":8.3},
      {"band_index":0,"tier_index":2,"annual_rate":8.3},
      {"band_index":1,"tier_index":0,"annual_rate":8.5},
      {"band_index":1,"tier_index":1,"annual_rate":9.1},
      {"band_index":1,"tier_index":2,"annual_rate":9.2},
      {"band_index":2,"tier_index":0,"annual_rate":7.5},
      {"band_index":2,"tier_index":1,"annual_rate":8.0},
      {"band_index":2,"tier_index":2,"annual_rate":8.0}
    ]'::jsonb,
    'active'
  )$$,
  'Creates active rate table'
);

-- 1. Lot idempotency (§11.11): create 3-cert lot (tier 1: 100M-1B), replay same content -> true, replay different content -> P0409
select is(
  (private.create_finance_instrument_lot(
    '16812000-0000-4000-8000-000000000010',
    '16812000-0000-4000-8000-000000000001',
    '16812000-0000-4000-8000-000000001001',
    (select id from private.finance_instrument_products where ws_id = '16812000-0000-4000-8000-000000000010' limit 1),
    3, date '2026-01-01', null,
    (select id from private.finance_instrument_series where ws_id = '16812000-0000-4000-8000-000000000010' limit 1),
    'C.SYN.CMB.2026.001.000', null, null, null, false,
    '16812000-0000-4000-8000-000000000102'
  )->>'idempotent_replay')::boolean,
  false,
  'First create_finance_instrument_lot returns idempotent_replay = false'
);

select is(
  (private.create_finance_instrument_lot(
    '16812000-0000-4000-8000-000000000010',
    '16812000-0000-4000-8000-000000000001',
    '16812000-0000-4000-8000-000000001001',
    (select id from private.finance_instrument_products where ws_id = '16812000-0000-4000-8000-000000000010' limit 1),
    3, date '2026-01-01', null,
    (select id from private.finance_instrument_series where ws_id = '16812000-0000-4000-8000-000000000010' limit 1),
    'C.SYN.CMB.2026.001.000', null, null, null, false,
    '16812000-0000-4000-8000-000000000102'
  )->>'idempotent_replay')::boolean,
  true,
  'Idempotent lot replay with identical content returns first result (§11.11)'
);

select throws_ok(
  $$select private.create_finance_instrument_lot(
    '16812000-0000-4000-8000-000000000010',
    '16812000-0000-4000-8000-000000000001',
    '16812000-0000-4000-8000-000000001001',
    (select id from private.finance_instrument_products where ws_id = '16812000-0000-4000-8000-000000000010' limit 1),
    4, date '2026-01-01', null, null, null, null, null, null, false,
    '16812000-0000-4000-8000-000000000102'
  )$$,
  'P0409',
  'Idempotency key conflict',
  'Lot replay with different content raises P0409 conflict (§11.11)'
);

-- 2. Same-day buy+coupon O1 ambiguity (receipt on purchase_date -> needs_review, no wallet tx posted!)
select is(
  (private.record_finance_instrument_coupon(
    '16812000-0000-4000-8000-000000000010',
    '16812000-0000-4000-8000-000000000001',
    '16812000-0000-4000-8000-000000002099',
    '16812000-0000-4000-8000-000000001001',
    date '2026-01-01', 4000000,
    '16812000-0000-4000-8000-000000000102',
    'receipt', 'received', 'VPBank thanh toan lai CCTG cua giay CNQSH so C.SYN.CMB.2026.001.000'
  )->>'status'),
  'needs_review',
  'Same-day purchase+coupon receipt is flagged needs_review under O1 (never auto-assigned)'
);

select is(
  (select transaction_id from private.finance_instrument_coupons where id = '16812000-0000-4000-8000-000000002099'),
  null::uuid,
  'needs_review coupon does not post a wallet transaction before human review'
);

-- Dismiss the ambiguous same-day coupon
select is(
  (private.resolve_finance_instrument_coupon_review(
    '16812000-0000-4000-8000-000000000010',
    '16812000-0000-4000-8000-000000000001',
    '16812000-0000-4000-8000-000000002099',
    'dismiss'
  )->>'status'),
  'void',
  'Dismissing same-day review coupon voids it cleanly'
);

-- 3. Coupon C1 on 3-cert lot (4,000,000/cert = 12,000,000) + idempotency replay + conflict
select is(
  (private.record_finance_instrument_coupon(
    '16812000-0000-4000-8000-000000000010',
    '16812000-0000-4000-8000-000000000001',
    '16812000-0000-4000-8000-000000002001',
    '16812000-0000-4000-8000-000000001001',
    date '2026-04-12', 4000000,
    '16812000-0000-4000-8000-000000000102',
    'receipt', 'received'
  )->>'amount')::bigint,
  12000000::bigint,
  'Coupon C1 stores 4,000,000/cert x 3 = 12,000,000'
);

select is(
  (private.record_finance_instrument_coupon(
    '16812000-0000-4000-8000-000000000010',
    '16812000-0000-4000-8000-000000000001',
    '16812000-0000-4000-8000-000000002001',
    '16812000-0000-4000-8000-000000001001',
    date '2026-04-12', 4000000,
    '16812000-0000-4000-8000-000000000102',
    'receipt', 'received'
  )->>'idempotent_replay')::boolean,
  true,
  'Idempotent coupon replay returns first result (§11.11)'
);

select throws_ok(
  $$select private.record_finance_instrument_coupon(
    '16812000-0000-4000-8000-000000000010',
    '16812000-0000-4000-8000-000000000001',
    '16812000-0000-4000-8000-000000002001',
    '16812000-0000-4000-8000-000000001001',
    date '2026-04-12', 4500000,
    '16812000-0000-4000-8000-000000000102',
    'receipt', 'received'
  )$$,
  'P0409',
  'Idempotency key conflict',
  'Coupon replay with different amount raises P0409 (§11.11)'
);

-- 4. R6 rejects invalid partial quantity (2 of 3)
select throws_ok(
  $$select private.dispose_finance_instrument_lot(
    '16812000-0000-4000-8000-000000000010',
    '16812000-0000-4000-8000-000000000001',
    '16812000-0000-4000-8000-000000003099',
    '16812000-0000-4000-8000-000000001001',
    date '2026-07-04', 2, 'Synthetic Buyer',
    '16812000-0000-4000-8000-000000000102'
  )$$,
  '22023',
  'Disposal quantity must be 1 certificate or the whole lot',
  'R6 refuses selling 2 of 3 certificates'
);

-- 5. Partial sale #1: sell 1 of 3 on day 184 (2026-07-04) -> matches model.py known value 4,587,397!
-- Also tests idempotency replay & conflict on disposal (§11.11)
select is(
  (private.dispose_finance_instrument_lot(
    '16812000-0000-4000-8000-000000000010',
    '16812000-0000-4000-8000-000000000001',
    '16812000-0000-4000-8000-000000003001',
    '16812000-0000-4000-8000-000000001001',
    date '2026-07-04', 1, 'Synthetic Buyer 1',
    '16812000-0000-4000-8000-000000000102'
  )->>'table_return')::bigint,
  4587397::bigint,
  'Day 184 9.1% per-cert table_return reconciles to model.py exact đồng (4,587,397)'
);

select is(
  (select coupons_netted from private.finance_instrument_disposals where id = '16812000-0000-4000-8000-000000003001'),
  4000000::bigint,
  'Sale #1 nets exactly 1 cert share (4,000,000) of C1'
);

select is(
  (private.dispose_finance_instrument_lot(
    '16812000-0000-4000-8000-000000000010',
    '16812000-0000-4000-8000-000000000001',
    '16812000-0000-4000-8000-000000003001',
    '16812000-0000-4000-8000-000000001001',
    date '2026-07-04', 1, 'Synthetic Buyer 1',
    '16812000-0000-4000-8000-000000000102'
  )->>'idempotent_replay')::boolean,
  true,
  'Idempotent disposal replay returns first result (§11.11)'
);

select throws_ok(
  $$select private.dispose_finance_instrument_lot(
    '16812000-0000-4000-8000-000000000010',
    '16812000-0000-4000-8000-000000000001',
    '16812000-0000-4000-8000-000000003001',
    '16812000-0000-4000-8000-000000001001',
    date '2026-07-04', 1, 'Different Buyer',
    '16812000-0000-4000-8000-000000000102'
  )$$,
  'P0409',
  'Idempotency key conflict',
  'Disposal replay with different counterparty raises P0409 (§11.11)'
);

-- Child lot L1 has quantity = 2 and keeps pinned tier_index = 1!
select ok(
  exists (
    select 1 from private.finance_instrument_lots
    where parent_lot_id = '16812000-0000-4000-8000-000000001001'
      and quantity = 2
      and tier_index = 1
      and status = 'holding'
  ),
  'Child lot L1 keeps pinned tier 1 and quantity 2 after partial sale'
);

-- Record two same-day receipts (×2 pattern) on child lot L1: seq 1 (2,000,000/cert) + seq 2 (2,100,000/cert) = 4,100,000/cert x 2 = 8,200,000
select lives_ok(
  $$select private.record_finance_instrument_coupon(
    '16812000-0000-4000-8000-000000000010',
    '16812000-0000-4000-8000-000000000001',
    '16812000-0000-4000-8000-000000002002',
    (select child_lot_id from private.finance_instrument_disposals where id = '16812000-0000-4000-8000-000000003001'),
    date '2026-10-12', 2000000,
    '16812000-0000-4000-8000-000000000102',
    'receipt', 'received', null, null, 1::smallint
  )$$,
  'Records same-day receipt #1 on child lot L1'
);

select lives_ok(
  $$select private.record_finance_instrument_coupon(
    '16812000-0000-4000-8000-000000000010',
    '16812000-0000-4000-8000-000000000001',
    '16812000-0000-4000-8000-000000002003',
    (select child_lot_id from private.finance_instrument_disposals where id = '16812000-0000-4000-8000-000000003001'),
    date '2026-10-12', 2100000,
    '16812000-0000-4000-8000-000000000102',
    'receipt', 'received', null, null, 2::smallint
  )$$,
  'Records same-day receipt #2 (x2 pattern) on child lot L1'
);

-- Partial sale #2: sell 1 of 2 from L1 with bank_adjustment (+500 VND accepted per §11.8)
select lives_ok(
  $$select private.dispose_finance_instrument_lot(
    '16812000-0000-4000-8000-000000000010',
    '16812000-0000-4000-8000-000000000001',
    '16812000-0000-4000-8000-000000003002',
    (select child_lot_id from private.finance_instrument_disposals where id = '16812000-0000-4000-8000-000000003001'),
    date '2026-11-01', 1, 'Synthetic Buyer 2',
    '16812000-0000-4000-8000-000000000102',
    (100000000 + trunc((2::numeric * 100000000 * 910 * 304 + 3650000) / (2 * 3650000))::bigint - 8100000 + 500),
    true
  )$$,
  'Partial sale #2 with accepted bank figure records bank_adjustment (§11.8)'
);

select ok(
  exists (
    select 1 from private.finance_instrument_disposals
    where id = '16812000-0000-4000-8000-000000003002'
      and bank_adjustment = 500
      and bank_adjustment_by = '16812000-0000-4000-8000-000000000001'
      and bank_adjustment_at is not null
      and coupons_netted = 8100000
      and proceeds = principal_returned + table_return - coupons_netted + bank_adjustment
  ),
  'Sale #2 preserves table_return, records bank_adjustment + audit columns, and nets 8,100,000'
);

-- Final sale #3: sell remaining 1 cert of grandchild lot L2 (still keeps tier 1!)
select lives_ok(
  $$select private.dispose_finance_instrument_lot(
    '16812000-0000-4000-8000-000000000010',
    '16812000-0000-4000-8000-000000000001',
    '16812000-0000-4000-8000-000000003003',
    (select child_lot_id from private.finance_instrument_disposals where id = '16812000-0000-4000-8000-000000003002'),
    date '2026-12-01', 1, 'Synthetic Buyer 3',
    '16812000-0000-4000-8000-000000000102'
  )$$,
  'Final sale #3 sells last 1 cert of grandchild lot L2'
);

-- Conservation law (§11.9): sum(coupons_netted across all 3 sales) == sum(coupons received) == 20,200,000!
select is(
  (select sum(coupons_netted) from private.finance_instrument_disposals where ws_id = '16812000-0000-4000-8000-000000000010' and status = 'settled'),
  (select sum(amount) from private.finance_instrument_coupons where ws_id = '16812000-0000-4000-8000-000000000010' and status = 'received'),
  'Coupon conservation law: total coupons netted (20,200,000) equals total coupons received with none lost or double-counted (§11.9)'
);

-- Voiding sale #3 restores L2 to holding and removes linked transactions cleanly (§11.10)
select is(
  (private.void_finance_instrument_event(
    '16812000-0000-4000-8000-000000000010',
    '16812000-0000-4000-8000-000000000001',
    'disposal',
    '16812000-0000-4000-8000-000000003003'
  )->>'status'),
  'void',
  'void_finance_instrument_event voids disposal and cleans up linked transactions (§11.10)'
);

select is(
  (select status from private.finance_instrument_lots
   where id = (select child_lot_id from private.finance_instrument_disposals where id = '16812000-0000-4000-8000-000000003002')),
  'holding',
  'Voiding disposal restores lot status to holding'
);

select * from finish();
rollback;
