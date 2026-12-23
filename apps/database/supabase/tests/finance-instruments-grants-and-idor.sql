-- GH-1681 pgTAP: grants (§11.1), composite keys & cross-workspace IDOR (§11.3),
-- input caps (§11.12), STANDARD holding wallet (§11.13), personal workspace owner-only.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(38);

-- 1. All 11 private tables exist with RLS enabled
select is(
  (select count(*) from pg_catalog.pg_class c
     join pg_catalog.pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'private'
       and c.relname in (
         'finance_instrument_products',
         'finance_instrument_series',
         'finance_instrument_series_coupon_dates',
         'finance_rate_tables',
         'finance_rate_table_bands',
         'finance_rate_table_tiers',
         'finance_rate_table_cells',
         'finance_instrument_lots',
         'finance_instrument_coupons',
         'finance_instrument_disposals',
         'finance_instrument_transactions'
       )
       and c.relrowsecurity),
  11::bigint,
  'All 11 finance instrument tables live in private with RLS enabled'
);

-- 2. Zero privilege for public, anon, and authenticated on ALL 11 tables (§11.1)
select is(
  (select count(*)
     from unnest(array[
       'private.finance_instrument_products',
       'private.finance_instrument_series',
       'private.finance_instrument_series_coupon_dates',
       'private.finance_rate_tables',
       'private.finance_rate_table_bands',
       'private.finance_rate_table_tiers',
       'private.finance_rate_table_cells',
       'private.finance_instrument_lots',
       'private.finance_instrument_coupons',
       'private.finance_instrument_disposals',
       'private.finance_instrument_transactions'
     ]) as tbl
     cross join unnest(array['public', 'anon', 'authenticated']) as role_name
     where has_table_privilege(role_name, tbl, 'select,insert,update,delete,truncate,references,trigger')),
  0::bigint,
  'public, anon, and authenticated have zero privileges on all 11 tables'
);

-- 3. Per-table least-privilege service_role grants (§11.1)
select ok(
  not has_table_privilege('service_role', 'private.finance_instrument_lots', 'delete,truncate')
  and not has_table_privilege('service_role', 'private.finance_instrument_coupons', 'delete,truncate')
  and not has_table_privilege('service_role', 'private.finance_instrument_disposals', 'delete,truncate')
  and not has_table_privilege('service_role', 'private.finance_instrument_products', 'delete,truncate')
  and not has_table_privilege('service_role', 'private.finance_rate_tables', 'delete,truncate'),
  'service_role cannot DELETE core ledger tables'
);

select ok(
  not has_table_privilege('service_role', 'private.finance_rate_table_bands', 'update,truncate')
  and not has_table_privilege('service_role', 'private.finance_rate_table_tiers', 'update,truncate')
  and not has_table_privilege('service_role', 'private.finance_rate_table_cells', 'update,truncate'),
  'service_role has no UPDATE on rate-table grid tables'
);

select ok(
  not has_table_privilege('service_role', 'private.finance_instrument_series_coupon_dates', 'update,truncate'),
  'service_role has no UPDATE on series coupon schedule rows (Finding 29)'
);

-- 4. Zero EXECUTE for anon/authenticated on private instrument functions
select is(
  (select count(*)
     from pg_catalog.pg_proc p
     join pg_catalog.pg_namespace n on n.oid = p.pronamespace
     cross join unnest(array['public', 'anon', 'authenticated']) as role_name
     where n.nspname = 'private'
       and (p.proname like '%finance_instrument%' or p.proname like '%finance_rate_table%')
       and has_function_privilege(role_name, p.oid, 'execute')),
  0::bigint,
  'public, anon, and authenticated cannot execute any private instrument function'
);

-- 5. Valid unique constraint on private.workspace_wallets (ws_id, id) (§11.3)
select ok(
  exists (
    select 1
    from pg_catalog.pg_constraint c
    join pg_catalog.pg_index i on i.indexrelid = c.conindid
    where c.conrelid = 'private.workspace_wallets'::regclass
      and c.conname = 'workspace_wallets_ws_id_id_unique'
      and i.indisvalid
      and i.indisready
  ),
  'workspace_wallets_ws_id_id_unique is attached and valid'
);

-- Synthetic fixtures: two workspaces (wsA, wsB) + personal workspace (wsP)
insert into public.users (id) values
  ('16810000-0000-4000-8000-000000000001'),
  ('16810000-0000-4000-8000-000000000002');

-- Replace the trigger-provisioned personal workspace for user 1 with a fixed UUID
delete from public.workspaces
where creator_id = '16810000-0000-4000-8000-000000000001' and personal;

insert into public.workspaces (id, name, personal, creator_id) values
  ('16810000-0000-4000-8000-000000000010', 'Synthetic WS A', false, '16810000-0000-4000-8000-000000000001'),
  ('16810000-0000-4000-8000-000000000020', 'Synthetic WS B', false, '16810000-0000-4000-8000-000000000002'),
  ('16810000-0000-4000-8000-000000000030', 'Synthetic Personal', true, '16810000-0000-4000-8000-000000000001');

insert into public.workspace_members (ws_id, user_id, type) values
  ('16810000-0000-4000-8000-000000000010', '16810000-0000-4000-8000-000000000001', 'MEMBER'),
  ('16810000-0000-4000-8000-000000000020', '16810000-0000-4000-8000-000000000002', 'MEMBER')
on conflict (ws_id, user_id) do nothing;

insert into private.workspace_wallets (id, ws_id, name, type, currency, balance) values
  ('16810000-0000-4000-8000-000000000101', '16810000-0000-4000-8000-000000000010', 'Synthetic Holding A', 'STANDARD', 'VND', 0),
  ('16810000-0000-4000-8000-000000000102', '16810000-0000-4000-8000-000000000010', 'Synthetic Cash A', 'STANDARD', 'VND', 5000000000),
  ('16810000-0000-4000-8000-000000000103', '16810000-0000-4000-8000-000000000010', 'Synthetic Credit A', 'CREDIT', 'VND', 0),
  ('16810000-0000-4000-8000-000000000201', '16810000-0000-4000-8000-000000000020', 'Synthetic Holding B', 'STANDARD', 'VND', 0),
  ('16810000-0000-4000-8000-000000000301', '16810000-0000-4000-8000-000000000030', 'Personal Holding', 'STANDARD', 'VND', 0);

-- 6. Reject non-STANDARD holding wallet (§11.13)
select throws_ok(
  $$select private.create_finance_instrument_product(
    '16810000-0000-4000-8000-000000000010',
    '16810000-0000-4000-8000-000000000001',
    'Synthetic Bank', 'Synthetic CD',
    '16810000-0000-4000-8000-000000000103'
  )$$,
  '22023',
  'Holding wallet must be a STANDARD wallet',
  'Non-STANDARD holding wallet is rejected'
);

-- 7. Cross-workspace wallet id and unknown wallet id return the EXACT same error (§11.3)
select throws_ok(
  $$select private.create_finance_instrument_product(
    '16810000-0000-4000-8000-000000000010',
    '16810000-0000-4000-8000-000000000001',
    'Synthetic Bank', 'Synthetic CD',
    '16810000-0000-4000-8000-000000000201'
  )$$,
  'P0002',
  'Resource not found',
  'Cross-workspace holding wallet returns Resource not found'
);

select throws_ok(
  $$select private.create_finance_instrument_product(
    '16810000-0000-4000-8000-000000000010',
    '16810000-0000-4000-8000-000000000001',
    'Synthetic Bank', 'Synthetic CD',
    '99999999-9999-4999-8999-999999999999'
  )$$,
  'P0002',
  'Resource not found',
  'Unknown holding wallet returns identical Resource not found'
);

-- Create valid products in WS A and WS B
select lives_ok(
  $$select private.create_finance_instrument_product(
    '16810000-0000-4000-8000-000000000010',
    '16810000-0000-4000-8000-000000000001',
    'Synthetic Bank A', 'Synthetic CD A',
    '16810000-0000-4000-8000-000000000101'
  )$$,
  'Creates product in WS A'
);

select lives_ok(
  $$select private.create_finance_instrument_product(
    '16810000-0000-4000-8000-000000000020',
    '16810000-0000-4000-8000-000000000002',
    'Synthetic Bank B', 'Synthetic CD B',
    '16810000-0000-4000-8000-000000000201'
  )$$,
  'Creates product in WS B'
);

-- 8. Personal workspace stays owner-only
select throws_ok(
  $$select private.create_finance_instrument_product(
    '16810000-0000-4000-8000-000000000030',
    '16810000-0000-4000-8000-000000000002',
    'Synthetic Bank', 'Synthetic CD',
    '16810000-0000-4000-8000-000000000301'
  )$$,
  '42501',
  'Insufficient permissions',
  'Non-owner is refused on personal workspace'
);

select lives_ok(
  $$select private.create_finance_instrument_product(
    '16810000-0000-4000-8000-000000000030',
    '16810000-0000-4000-8000-000000000001',
    'Synthetic Bank P', 'Synthetic CD P',
    '16810000-0000-4000-8000-000000000301'
  )$$,
  'Owner succeeds on personal workspace'
);

-- 9. Cross-workspace product_id on rate table matches unknown product_id (§11.3)
select throws_ok(
  $$select private.create_finance_rate_table(
    '16810000-0000-4000-8000-000000000010',
    '16810000-0000-4000-8000-000000000001',
    (select id from private.finance_instrument_products where ws_id = '16810000-0000-4000-8000-000000000020' limit 1),
    date '2025-11-01', null,
    '[{"min_days":1,"max_days":30}]'::jsonb,
    '[{"min_amount":0,"max_amount":null}]'::jsonb,
    '[{"band_index":0,"tier_index":0,"annual_rate":5.0}]'::jsonb,
    'active'
  )$$,
  'P0002',
  'Resource not found',
  'Cross-workspace product_id on create_finance_rate_table returns Resource not found'
);

select throws_ok(
  $$select private.create_finance_rate_table(
    '16810000-0000-4000-8000-000000000010',
    '16810000-0000-4000-8000-000000000001',
    '99999999-9999-4999-8999-999999999999',
    date '2025-11-01', null,
    '[{"min_days":1,"max_days":30}]'::jsonb,
    '[{"min_amount":0,"max_amount":null}]'::jsonb,
    '[{"band_index":0,"tier_index":0,"annual_rate":5.0}]'::jsonb,
    'active'
  )$$,
  'P0002',
  'Resource not found',
  'Unknown product_id on create_finance_rate_table returns identical Resource not found'
);

-- 10. Input caps (§11.12): >40 bands, >10 tiers, band gap, rate > 50, text > 200, dates out of 2000..2100
select throws_ok(
  $$select private.create_finance_rate_table(
    '16810000-0000-4000-8000-000000000010',
    '16810000-0000-4000-8000-000000000001',
    (select id from private.finance_instrument_products where ws_id = '16810000-0000-4000-8000-000000000010' limit 1),
    date '2025-11-01', null,
    (select jsonb_agg(jsonb_build_object('min_days', i, 'max_days', i)) from generate_series(1, 41) as i),
    '[{"min_amount":0,"max_amount":null}]'::jsonb,
    (select jsonb_agg(jsonb_build_object('band_index', i - 1, 'tier_index', 0, 'annual_rate', 5.0)) from generate_series(1, 41) as i),
    'draft'
  )$$,
  '22023',
  'Rate table must have between 1 and 40 bands',
  'Rejects >40 bands'
);

select throws_ok(
  $$select private.create_finance_rate_table(
    '16810000-0000-4000-8000-000000000010',
    '16810000-0000-4000-8000-000000000001',
    (select id from private.finance_instrument_products where ws_id = '16810000-0000-4000-8000-000000000010' limit 1),
    date '2025-11-01', null,
    '[{"min_days":1,"max_days":30}]'::jsonb,
    (select jsonb_agg(
       jsonb_build_object(
         'min_amount', case when i = 1 then 0 else (i - 1) * 100 + 1 end,
         'max_amount', case when i = 11 then null else i * 100 end
       )
     ) from generate_series(1, 11) as i),
    (select jsonb_agg(jsonb_build_object('band_index', 0, 'tier_index', i - 1, 'annual_rate', 5.0)) from generate_series(1, 11) as i),
    'draft'
  )$$,
  '22023',
  'Rate table must have between 1 and 10 tiers',
  'Rejects >10 tiers'
);

select throws_ok(
  $$select private.create_finance_rate_table(
    '16810000-0000-4000-8000-000000000010',
    '16810000-0000-4000-8000-000000000001',
    (select id from private.finance_instrument_products where ws_id = '16810000-0000-4000-8000-000000000010' limit 1),
    date '2025-11-01', null,
    '[{"min_days":1,"max_days":29},{"min_days":31,"max_days":60}]'::jsonb,
    '[{"min_amount":0,"max_amount":null}]'::jsonb,
    '[{"band_index":0,"tier_index":0,"annual_rate":5.0},{"band_index":1,"tier_index":0,"annual_rate":6.0}]'::jsonb,
    'draft'
  )$$,
  '22023',
  'Rate table bands must start at day 1 and be contiguous without gaps or overlaps',
  'Rejects band gap'
);

select throws_ok(
  $$select private.create_finance_rate_table(
    '16810000-0000-4000-8000-000000000010',
    '16810000-0000-4000-8000-000000000001',
    (select id from private.finance_instrument_products where ws_id = '16810000-0000-4000-8000-000000000010' limit 1),
    date '2025-11-01', null,
    '[{"min_days":1,"max_days":30}]'::jsonb,
    '[{"min_amount":0,"max_amount":null}]'::jsonb,
    '[{"band_index":0,"tier_index":0,"annual_rate":55.0}]'::jsonb,
    'draft'
  )$$,
  '23514',
  null,
  'Rejects annual_rate > 50%'
);

select throws_ok(
  $$select private.create_finance_instrument_product(
    '16810000-0000-4000-8000-000000000010',
    '16810000-0000-4000-8000-000000000001',
    repeat('X', 201), 'Synthetic CD',
    '16810000-0000-4000-8000-000000000101'
  )$$,
  '23514',
  null,
  'Rejects issuer_name > 200 characters'
);

select throws_ok(
  $$select private.create_finance_rate_table(
    '16810000-0000-4000-8000-000000000010',
    '16810000-0000-4000-8000-000000000001',
    (select id from private.finance_instrument_products where ws_id = '16810000-0000-4000-8000-000000000010' limit 1),
    date '1999-12-31', null,
    '[{"min_days":1,"max_days":30}]'::jsonb,
    '[{"min_amount":0,"max_amount":null}]'::jsonb,
    '[{"band_index":0,"tier_index":0,"annual_rate":5.0}]'::jsonb,
    'draft'
  )$$,
  '23514',
  null,
  'Rejects effective_from before 2000-01-01'
);

-- Create valid active rate table in WS A (including falling rate across bands, allowed per DESIGN §3)
select lives_ok(
  $$select private.create_finance_rate_table(
    '16810000-0000-4000-8000-000000000010',
    '16810000-0000-4000-8000-000000000001',
    (select id from private.finance_instrument_products where ws_id = '16810000-0000-4000-8000-000000000010' limit 1),
    date '2025-11-01', null,
    '[{"min_days":1,"max_days":389},{"min_days":390,"max_days":1830}]'::jsonb,
    '[{"min_amount":0,"max_amount":100000000},{"min_amount":100000001,"max_amount":null}]'::jsonb,
    '[
      {"band_index":0,"tier_index":0,"annual_rate":8.5},
      {"band_index":0,"tier_index":1,"annual_rate":9.1},
      {"band_index":1,"tier_index":0,"annual_rate":7.5},
      {"band_index":1,"tier_index":1,"annual_rate":8.0}
    ]'::jsonb,
    'active'
  )$$,
  'Creates valid active rate table allowing falling rate across bands'
);

-- 11. Lot quantity cap (0 and 100001 rejected)
select throws_ok(
  $$select private.create_finance_instrument_lot(
    '16810000-0000-4000-8000-000000000010',
    '16810000-0000-4000-8000-000000000001',
    '16810000-0000-4000-8000-000000001001',
    (select id from private.finance_instrument_products where ws_id = '16810000-0000-4000-8000-000000000010' limit 1),
    0, date '2026-01-15'
  )$$,
  '22023',
  'Quantity must be between 1 and 100000',
  'Rejects quantity = 0'
);

select throws_ok(
  $$select private.create_finance_instrument_lot(
    '16810000-0000-4000-8000-000000000010',
    '16810000-0000-4000-8000-000000000001',
    '16810000-0000-4000-8000-000000001002',
    (select id from private.finance_instrument_products where ws_id = '16810000-0000-4000-8000-000000000010' limit 1),
    100001, date '2026-01-15'
  )$$,
  '22023',
  'Quantity must be between 1 and 100000',
  'Rejects quantity = 100001'
);

-- 12. Bigint safe-integer overflow check (100,000 certs * 100B face_value > 9e15)
select lives_ok(
  $$select private.create_finance_instrument_product(
    '16810000-0000-4000-8000-000000000010',
    '16810000-0000-4000-8000-000000000001',
    'Synthetic Big Bank', 'Synthetic Big CD',
    '16810000-0000-4000-8000-000000000101',
    'VND', 100000000000000
  )$$,
  'Creates high-face product for overflow check'
);

select lives_ok(
  $$select private.create_finance_rate_table(
    '16810000-0000-4000-8000-000000000010',
    '16810000-0000-4000-8000-000000000001',
    (select id from private.finance_instrument_products where product_name = 'Synthetic Big CD' limit 1),
    date '2025-11-01', null,
    '[{"min_days":1,"max_days":365}]'::jsonb,
    '[{"min_amount":0,"max_amount":null}]'::jsonb,
    '[{"band_index":0,"tier_index":0,"annual_rate":5.0}]'::jsonb,
    'active'
  )$$,
  'Creates rate table for high-face product'
);

select throws_ok(
  $$select private.create_finance_instrument_lot(
    '16810000-0000-4000-8000-000000000010',
    '16810000-0000-4000-8000-000000000001',
    '16810000-0000-4000-8000-000000001003',
    (select id from private.finance_instrument_products where product_name = 'Synthetic Big CD' limit 1),
    1000, date '2026-01-15'
  )$$,
  '22003',
  'Lot principal exceeds safe integer bounds',
  'Rejects lot principal exceeding safe integer bounds'
);

-- 13. Transaction link trigger rejects cross-workspace wallet_transaction (§11.3)
insert into public.wallet_transactions (id, amount, description, taken_at, wallet_id)
values ('16810000-0000-4000-8000-000000009001', 100000000, 'WS B tx', now(), '16810000-0000-4000-8000-000000000201');

select lives_ok(
  $$select private.create_finance_instrument_lot(
    '16810000-0000-4000-8000-000000000010',
    '16810000-0000-4000-8000-000000000001',
    '16810000-0000-4000-8000-000000001010',
    (select id from private.finance_instrument_products where product_name = 'Synthetic CD A' limit 1),
    1, date '2026-01-15'
  )$$,
  'Creates single-certificate lot (tier 0)'
);

select is(
  (select tier_index from private.finance_instrument_lots where id = '16810000-0000-4000-8000-000000001010'),
  0::smallint,
  'Single 100M certificate pins to tier 0 (R3 inclusive bound)'
);

select throws_ok(
  $$insert into private.finance_instrument_transactions (ws_id, lot_id, transaction_id, role, ownership)
    values (
      '16810000-0000-4000-8000-000000000010',
      '16810000-0000-4000-8000-000000001010',
      '16810000-0000-4000-8000-000000009001',
      'purchase_in',
      'linked'
    )$$,
  'P0002',
  'Resource not found',
  'Cross-workspace wallet_transaction link is blocked with Resource not found'
);

select throws_ok(
  $$insert into private.finance_instrument_transactions (ws_id, lot_id, transaction_id, role, ownership)
    values (
      '16810000-0000-4000-8000-000000000010',
      '16810000-0000-4000-8000-000000001010',
      '99999999-9999-4999-8999-999999999998',
      'purchase_in',
      'linked'
    )$$,
  'P0002',
  'Resource not found',
  'Unknown wallet_transaction link returns identical Resource not found'
);

-- 14. A transaction already explained in full cannot be linked again
insert into public.wallet_transactions (id, amount, description, taken_at, wallet_id)
values ('16810000-0000-4000-8000-000000009002', 100000000, 'WS A tx', now(), '16810000-0000-4000-8000-000000000101');

select lives_ok(
  $$insert into private.finance_instrument_transactions (ws_id, lot_id, transaction_id, role, ownership)
    values (
      '16810000-0000-4000-8000-000000000010',
      '16810000-0000-4000-8000-000000001010',
      '16810000-0000-4000-8000-000000009002',
      'purchase_in',
      'linked'
    )$$,
  'Links same-workspace transaction once'
);

select throws_ok(
  $$insert into private.finance_instrument_transactions (ws_id, lot_id, transaction_id, role, ownership)
    values (
      '16810000-0000-4000-8000-000000000010',
      '16810000-0000-4000-8000-000000001010',
      '16810000-0000-4000-8000-000000009002',
      'purchase_in',
      'linked'
    )$$,
  '22023',
  'Linked transaction is smaller than the entries it would pay for',
  'A fully explained transaction cannot be linked a second time'
);

-- 15. Cross-workspace lot_id on coupon & disposal matches unknown lot_id (§11.3)
select throws_ok(
  $$select private.record_finance_instrument_coupon(
    '16810000-0000-4000-8000-000000000020',
    '16810000-0000-4000-8000-000000000002',
    '16810000-0000-4000-8000-000000002001',
    '16810000-0000-4000-8000-000000001010',
    date '2026-03-10', 4000000
  )$$,
  'P0002',
  'Resource not found',
  'Cross-workspace lot_id on coupon returns Resource not found'
);

select throws_ok(
  $$select private.record_finance_instrument_coupon(
    '16810000-0000-4000-8000-000000000020',
    '16810000-0000-4000-8000-000000000002',
    '16810000-0000-4000-8000-000000002002',
    '99999999-9999-4999-8999-999999999997',
    date '2026-03-10', 4000000
  )$$,
  'P0002',
  'Resource not found',
  'Unknown lot_id on coupon returns identical Resource not found'
);

select throws_ok(
  $$select private.dispose_finance_instrument_lot(
    '16810000-0000-4000-8000-000000000020',
    '16810000-0000-4000-8000-000000000002',
    '16810000-0000-4000-8000-000000003001',
    '16810000-0000-4000-8000-000000001010',
    date '2026-06-15', 1, 'Synthetic Buyer',
    '16810000-0000-4000-8000-000000000201'
  )$$,
  'P0002',
  'Resource not found',
  'Cross-workspace lot_id on disposal returns Resource not found'
);

select throws_ok(
  $$select private.dispose_finance_instrument_lot(
    '16810000-0000-4000-8000-000000000020',
    '16810000-0000-4000-8000-000000000002',
    '16810000-0000-4000-8000-000000003002',
    '99999999-9999-4999-8999-999999999996',
    date '2026-06-15', 1, 'Synthetic Buyer',
    '16810000-0000-4000-8000-000000000201'
  )$$,
  'P0002',
  'Resource not found',
  'Unknown lot_id on disposal returns identical Resource not found'
);

select * from finish();
rollback;
