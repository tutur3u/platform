-- GH-1681 pgTAP: per-wallet whitelist & viewing window (§11.4), confidential rules (§11.5),
-- immutability triggers with all 3 approved exceptions (§11.6), linked tx refusal (§11.10).
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(31);

insert into public.users (id) values
  ('16811000-0000-4000-8000-000000000001'), -- manager with all perms (creator)
  ('16811000-0000-4000-8000-000000000002'), -- viewer (view_transactions only, no manage_finance, no conf)
  ('16811000-0000-4000-8000-000000000003'), -- manager WITHOUT confidential permissions
  ('16811000-0000-4000-8000-000000000004'); -- disposable user for user-delete test

insert into public.workspaces (id, name, personal, creator_id) values
  ('16811000-0000-4000-8000-000000000010', 'Synthetic Access WS', false, '16811000-0000-4000-8000-000000000001');

insert into public.workspace_members (ws_id, user_id, type) values
  ('16811000-0000-4000-8000-000000000010', '16811000-0000-4000-8000-000000000001', 'MEMBER'),
  ('16811000-0000-4000-8000-000000000010', '16811000-0000-4000-8000-000000000002', 'MEMBER'),
  ('16811000-0000-4000-8000-000000000010', '16811000-0000-4000-8000-000000000003', 'MEMBER'),
  ('16811000-0000-4000-8000-000000000010', '16811000-0000-4000-8000-000000000004', 'MEMBER')
on conflict (ws_id, user_id) do nothing;

delete from public.workspace_default_permissions
where ws_id = '16811000-0000-4000-8000-000000000010';

-- Role for viewer (view_transactions only)
insert into public.workspace_roles (id, ws_id, name) values
  ('16811000-0000-4000-8000-000000000051', '16811000-0000-4000-8000-000000000010', 'Viewer Role'),
  ('16811000-0000-4000-8000-000000000052', '16811000-0000-4000-8000-000000000010', 'Non-Conf Manager Role'),
  ('16811000-0000-4000-8000-000000000053', '16811000-0000-4000-8000-000000000010', 'Temp Manager Role');

insert into public.workspace_role_permissions (role_id, ws_id, permission, enabled) values
  ('16811000-0000-4000-8000-000000000051', '16811000-0000-4000-8000-000000000010', 'view_transactions', true),
  ('16811000-0000-4000-8000-000000000052', '16811000-0000-4000-8000-000000000010', 'manage_finance', true),
  ('16811000-0000-4000-8000-000000000052', '16811000-0000-4000-8000-000000000010', 'view_transactions', true),
  ('16811000-0000-4000-8000-000000000053', '16811000-0000-4000-8000-000000000010', 'manage_finance', true);

insert into public.workspace_role_members (role_id, user_id) values
  ('16811000-0000-4000-8000-000000000051', '16811000-0000-4000-8000-000000000002'),
  ('16811000-0000-4000-8000-000000000052', '16811000-0000-4000-8000-000000000003'),
  ('16811000-0000-4000-8000-000000000053', '16811000-0000-4000-8000-000000000004');

insert into private.workspace_wallets (id, ws_id, name, type, currency, balance) values
  ('16811000-0000-4000-8000-000000000101', '16811000-0000-4000-8000-000000000010', 'Holding W1', 'STANDARD', 'VND', 0),
  ('16811000-0000-4000-8000-000000000102', '16811000-0000-4000-8000-000000000010', 'Cash W2', 'STANDARD', 'VND', 2000000000);

-- Setup product & active rate table created by disposable user 0004 (for exception b user-delete test)
select lives_ok(
  $$select private.create_finance_instrument_product(
    '16811000-0000-4000-8000-000000000010',
    '16811000-0000-4000-8000-000000000004',
    'Synthetic Bank', 'Synthetic CD',
    '16811000-0000-4000-8000-000000000101'
  )$$,
  'Creates product under disposable user'
);

select lives_ok(
  $$select private.create_finance_rate_table(
    '16811000-0000-4000-8000-000000000010',
    '16811000-0000-4000-8000-000000000004',
    (select id from private.finance_instrument_products where ws_id = '16811000-0000-4000-8000-000000000010' limit 1),
    date '2025-01-01', null,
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
  'Creates active v1 rate table'
);

-- Create a recent non-confidential lot (today - 2 days) and an older lot (today - 100 days)
select lives_ok(
  $$select private.create_finance_instrument_lot(
    '16811000-0000-4000-8000-000000000010',
    '16811000-0000-4000-8000-000000000001',
    '16811000-0000-4000-8000-000000001001',
    (select id from private.finance_instrument_products where ws_id = '16811000-0000-4000-8000-000000000010' limit 1),
    3, (current_date - 2), null, null, 'C.SYN.CMB.2026.001.000', null, 'Synthetic Seller', 'REF-RECENT',
    false, '16811000-0000-4000-8000-000000000102'
  )$$,
  'Creates recent public lot with funding transfer'
);

select lives_ok(
  $$select private.create_finance_instrument_lot(
    '16811000-0000-4000-8000-000000000010',
    '16811000-0000-4000-8000-000000000001',
    '16811000-0000-4000-8000-000000001002',
    (select id from private.finance_instrument_products where ws_id = '16811000-0000-4000-8000-000000000010' limit 1),
    2, (current_date - 100), null, null, 'C.SYN.CMB.2026.001.000', null, 'Synthetic Seller', 'REF-OLD',
    false
  )$$,
  'Creates older public lot (100 days ago)'
);

-- 1. §11.4 Per-wallet whitelist: viewer without whitelisted holding wallet sees 0 lots
select is(
  jsonb_array_length(
    private.read_finance_instruments_portfolio(
      '16811000-0000-4000-8000-000000000010',
      '16811000-0000-4000-8000-000000000002'
    )->'lots'
  ),
  0,
  'Viewer without whitelisted holding wallet sees zero lots (§11.4)'
);

-- Whitelist holding wallet + cash wallet with 7_days viewing window: viewer sees recent lot ONLY (not 100d old lot)
insert into public.workspace_role_wallet_whitelist (role_id, wallet_id, viewing_window) values
  ('16811000-0000-4000-8000-000000000051', '16811000-0000-4000-8000-000000000101', '7_days'),
  ('16811000-0000-4000-8000-000000000051', '16811000-0000-4000-8000-000000000102', '7_days');

select is(
  jsonb_array_length(
    private.read_finance_instruments_portfolio(
      '16811000-0000-4000-8000-000000000010',
      '16811000-0000-4000-8000-000000000002'
    )->'lots'
  ),
  1,
  'Viewer with 7-day whitelist sees only the lot inside the viewing window (§11.4)'
);

-- 2. §11.5 Confidential writes require create_confidential_transactions (manage_finance alone refused)
select throws_ok(
  $$select private.create_finance_instrument_lot(
    '16811000-0000-4000-8000-000000000010',
    '16811000-0000-4000-8000-000000000003',
    '16811000-0000-4000-8000-000000001003',
    (select id from private.finance_instrument_products where ws_id = '16811000-0000-4000-8000-000000000010' limit 1),
    2, current_date, null, null, null, null, 'Secret Seller', 'SECRET-REF',
    true, '16811000-0000-4000-8000-000000000102'
  )$$,
  '42501',
  'Insufficient permissions for confidential instruments',
  'manage_finance without create_confidential_transactions cannot create confidential lot (§11.5)'
);

-- Creator (has all perms) creates confidential lot with atomic confidential postings
select lives_ok(
  $$select private.create_finance_instrument_lot(
    '16811000-0000-4000-8000-000000000010',
    '16811000-0000-4000-8000-000000000001',
    '16811000-0000-4000-8000-000000001003',
    (select id from private.finance_instrument_products where ws_id = '16811000-0000-4000-8000-000000000010' limit 1),
    2, current_date, null, null, null, null, 'Secret Seller', 'SECRET-REF',
    true, '16811000-0000-4000-8000-000000000102'
  )$$,
  'Creator creates confidential lot with funding transfer'
);

-- Verify posted transactions carry all 3 confidential flags in the same DB transaction (§11.5)
select is(
  (select count(*)
     from private.finance_instrument_transactions fit
     join public.wallet_transactions wt on wt.id = fit.transaction_id
     where fit.lot_id = '16811000-0000-4000-8000-000000001003'
       and wt.is_amount_confidential
       and wt.is_description_confidential
       and wt.is_category_confidential),
  2::bigint,
  'Posted buy transfer legs for confidential lot carry all confidential flags (§11.5)'
);

-- Reading confidential lot without view_confidential_amount hides quantity, tier, face_value, ref, seller (§11.5)
select ok(
  (
    select (lot->>'quantity') is null
       and (lot->>'tier_index') is null
       and (lot->>'face_value') is null
       and (lot->>'bank_reference') is null
       and (lot->>'seller_name') is null
       and (lot->>'is_redacted')::boolean = true
    from jsonb_array_elements(
      private.read_finance_instruments_portfolio(
        '16811000-0000-4000-8000-000000000010',
        '16811000-0000-4000-8000-000000000003'
      )->'lots'
    ) as lot
    where lot->>'id' = '16811000-0000-4000-8000-000000001003'
  ),
  'Confidential lot hides quantity, tier, face_value, bank_reference, seller_name without view_confidential_amount (§11.5)'
);

select is(
  (private.read_finance_instruments_portfolio(
    '16811000-0000-4000-8000-000000000010',
    '16811000-0000-4000-8000-000000000003'
  )->>'has_hidden_confidential_lots')::boolean,
  true,
  'Portfolio flags has_hidden_confidential_lots = true so totals become null (§11.5)'
);

-- Clearing is_confidential requires update_confidential_transactions (§11.5)
select throws_ok(
  $$select private.update_finance_instrument_lot(
    '16811000-0000-4000-8000-000000000010',
    '16811000-0000-4000-8000-000000000003',
    '16811000-0000-4000-8000-000000001003',
    null, null, null, null, null, false
  )$$,
  '42501',
  'Insufficient permissions for confidential instruments',
  'Clearing is_confidential without update_confidential_transactions is refused (§11.5)'
);

-- Grant create_confidential_transactions (still NO view_confidential_amount) to user 0003 and check p_received mismatch leaks NO amount (§11.5)
insert into public.workspace_role_permissions (role_id, ws_id, permission, enabled) values
  ('16811000-0000-4000-8000-000000000052', '16811000-0000-4000-8000-000000000010', 'create_confidential_transactions', true);

select throws_ok(
  $$select private.dispose_finance_instrument_lot(
    '16811000-0000-4000-8000-000000000010',
    '16811000-0000-4000-8000-000000000003',
    '16811000-0000-4000-8000-000000003001',
    '16811000-0000-4000-8000-000000001003',
    current_date, 1, 'Synthetic Buyer',
    '16811000-0000-4000-8000-000000000102',
    99999999, false
  )$$,
  '22000',
  'Received amount does not match computed proceeds',
  'Confidential disposal p_received mismatch leaks no amount without view_confidential_amount (§11.5)'
);

-- Voiding confidential lot without delete_confidential_transactions is refused (§11.5)
select throws_ok(
  $$select private.void_finance_instrument_event(
    '16811000-0000-4000-8000-000000000010',
    '16811000-0000-4000-8000-000000000003',
    'lot',
    '16811000-0000-4000-8000-000000001003'
  )$$,
  '42501',
  'Insufficient permissions for confidential instruments',
  'Voiding confidential lot without delete_confidential_transactions is refused (§11.5)'
);

-- 3. §11.10 Linked transactions refuse direct UPDATE and DELETE naming the lot
select throws_ok(
  $$update public.wallet_transactions
       set amount = amount + 1
     where id = (
       select transaction_id from private.finance_instrument_transactions
       where lot_id = '16811000-0000-4000-8000-000000001001' limit 1
     )$$,
  '55000',
  null,
  'Direct UPDATE on linked wallet_transaction is refused (§11.10)'
);

select throws_ok(
  $$delete from public.wallet_transactions
     where id = (
       select transaction_id from private.finance_instrument_transactions
       where lot_id = '16811000-0000-4000-8000-000000001001' limit 1
     )$$,
  '55000',
  null,
  'Direct DELETE on linked wallet_transaction is refused (§11.10)'
);

-- Lookup RPC identifies the linked lot for API route guard
select is(
  (private.lookup_finance_instrument_transaction_link(
    '16811000-0000-4000-8000-000000000010',
    (select transaction_id from private.finance_instrument_transactions where lot_id = '16811000-0000-4000-8000-000000001001' limit 1)
  )->>'lot_id'),
  '16811000-0000-4000-8000-000000001001',
  'lookup_finance_instrument_transaction_link returns linked lot id'
);

-- Direct DELETE on lot with links is refused (§11.10)
select throws_ok(
  $$delete from private.finance_instrument_lots where id = '16811000-0000-4000-8000-000000001001'$$,
  '23503',
  null,
  'Direct DELETE on lot with linked transactions is refused (§11.10)'
);

-- Write-once lot guard blocks changing tier_index or rate_table_id
select throws_ok(
  $$update private.finance_instrument_lots set tier_index = 0 where id = '16811000-0000-4000-8000-000000001001'$$,
  '55000',
  null,
  'Lot tier_index is write-once'
);

-- 4. §11.6 Immutability triggers on in-use rate table (INSERT, UPDATE, DELETE blocked)
select throws_ok(
  $$insert into private.finance_rate_table_bands (ws_id, table_id, band_index, min_days, max_days)
    values (
      '16811000-0000-4000-8000-000000000010',
      (select id from private.finance_rate_tables where ws_id = '16811000-0000-4000-8000-000000000010' limit 1),
      2, 1831, 2000
    )$$,
  '55000',
  null,
  'INSERT on bands of an in-use rate table is blocked (§11.6)'
);

select throws_ok(
  $$update private.finance_rate_table_cells
       set annual_rate = 10.0
     where table_id = (select id from private.finance_rate_tables where ws_id = '16811000-0000-4000-8000-000000000010' limit 1)
       and band_index = 0 and tier_index = 0$$,
  '55000',
  null,
  'UPDATE on cells of an in-use rate table is blocked (§11.6)'
);

select throws_ok(
  $$delete from private.finance_rate_table_tiers
     where table_id = (select id from private.finance_rate_tables where ws_id = '16811000-0000-4000-8000-000000000010' limit 1)
       and tier_index = 1$$,
  '55000',
  null,
  'DELETE on tiers of an in-use rate table is blocked (§11.6)'
);

select throws_ok(
  $$update private.finance_rate_tables
       set note = 'tampered'
     where ws_id = '16811000-0000-4000-8000-000000000010'$$,
  '55000',
  null,
  'Arbitrary UPDATE on an in-use rate table header is blocked (§11.6)'
);

select throws_ok(
  $$delete from private.finance_rate_tables
     where ws_id = '16811000-0000-4000-8000-000000000010'$$,
  '55000',
  null,
  'Direct DELETE on an in-use rate table is blocked (§11.6)'
);

-- Exception (a): activate_finance_rate_table closing an in-use version (effective_to + status) succeeds!
select lives_ok(
  $$select private.create_finance_rate_table(
    '16811000-0000-4000-8000-000000000010',
    '16811000-0000-4000-8000-000000000001',
    (select id from private.finance_instrument_products where ws_id = '16811000-0000-4000-8000-000000000010' limit 1),
    date '2026-06-01', null,
    '[{"min_days":1,"max_days":1830}]'::jsonb,
    '[{"min_amount":0,"max_amount":null}]'::jsonb,
    '[{"band_index":0,"tier_index":0,"annual_rate":8.8}]'::jsonb,
    'draft'
  )$$,
  'Creates draft v2 rate table'
);

select lives_ok(
  $$select private.activate_finance_rate_table(
    '16811000-0000-4000-8000-000000000010',
    '16811000-0000-4000-8000-000000000001',
    (select id from private.finance_rate_tables where ws_id = '16811000-0000-4000-8000-000000000010' and version = 2)
  )$$,
  'Exception (a): activate_finance_rate_table supersedes in-use v1 table (§11.6)'
);

select is(
  (select status || ':' || effective_to::text from private.finance_rate_tables
   where ws_id = '16811000-0000-4000-8000-000000000010' and version = 1),
  'superseded:2026-05-31',
  'Superseded v1 has effective_to closed to day before v2'
);

-- Exception (b): user deletion sets created_by -> null on in-use rate table!
delete from public.workspace_members
where user_id = '16811000-0000-4000-8000-000000000004';
delete from public.workspaces
where creator_id = '16811000-0000-4000-8000-000000000004' and personal;

select lives_ok(
  $$delete from public.users where id = '16811000-0000-4000-8000-000000000004'$$,
  'Exception (b): deleting a user sets created_by to null on an in-use rate table (§11.6)'
);

select is(
  (select created_by from private.finance_rate_tables
   where ws_id = '16811000-0000-4000-8000-000000000010' and version = 1),
  null::uuid,
  'created_by is now null after user delete'
);

-- Exception (c): workspace deletion cascades cleanly across wallets, transactions, lots, and in-use rate tables!
select lives_ok(
  $$delete from public.workspaces where id = '16811000-0000-4000-8000-000000000010'$$,
  'Exception (c): deleting workspace cascades cleanly across all 11 tables and linked transactions (§11.6)'
);

select is(
  (select count(*) from private.finance_instrument_lots where ws_id = '16811000-0000-4000-8000-000000000010'),
  0::bigint,
  'All instrument rows cascaded on workspace deletion'
);

select * from finish();
rollback;
