-- GH-1681 pgTAP review regressions: Findings 1, 2, 3, 4, 5, 6, 7, 8, 9, 19, 25, 26, 29.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(39);

-- Users & roles for split confidential / wallet-window / manager scenarios
insert into public.users (id) values
  ('16815000-0000-4000-8000-000000000001'), -- creator / full manager
  ('16815000-0000-4000-8000-000000000002'), -- manager with create/update conf, NO view_confidential_amount
  ('16815000-0000-4000-8000-000000000003'); -- viewer with whitelist restrictions

insert into public.workspaces (id, name, personal, creator_id) values
  ('16815000-0000-4000-8000-000000000010', 'Synthetic Review WS', false, '16815000-0000-4000-8000-000000000001');

insert into public.workspace_members (ws_id, user_id, type) values
  ('16815000-0000-4000-8000-000000000010', '16815000-0000-4000-8000-000000000001', 'MEMBER'),
  ('16815000-0000-4000-8000-000000000010', '16815000-0000-4000-8000-000000000002', 'MEMBER'),
  ('16815000-0000-4000-8000-000000000010', '16815000-0000-4000-8000-000000000003', 'MEMBER')
on conflict (ws_id, user_id) do nothing;

delete from public.workspace_default_permissions
where ws_id = '16815000-0000-4000-8000-000000000010';

insert into public.workspace_roles (id, ws_id, name) values
  ('16815000-0000-4000-8000-000000000051', '16815000-0000-4000-8000-000000000010', 'Conf Writer No Amount'),
  ('16815000-0000-4000-8000-000000000052', '16815000-0000-4000-8000-000000000010', 'Scoped Viewer');

insert into public.workspace_role_permissions (role_id, ws_id, permission, enabled) values
  ('16815000-0000-4000-8000-000000000051', '16815000-0000-4000-8000-000000000010', 'manage_finance', true),
  ('16815000-0000-4000-8000-000000000051', '16815000-0000-4000-8000-000000000010', 'view_transactions', true),
  ('16815000-0000-4000-8000-000000000051', '16815000-0000-4000-8000-000000000010', 'create_confidential_transactions', true),
  ('16815000-0000-4000-8000-000000000051', '16815000-0000-4000-8000-000000000010', 'update_confidential_transactions', true),
  ('16815000-0000-4000-8000-000000000051', '16815000-0000-4000-8000-000000000010', 'view_confidential_description', true),
  ('16815000-0000-4000-8000-000000000052', '16815000-0000-4000-8000-000000000010', 'view_transactions', true);

insert into public.workspace_role_members (role_id, user_id) values
  ('16815000-0000-4000-8000-000000000051', '16815000-0000-4000-8000-000000000002'),
  ('16815000-0000-4000-8000-000000000052', '16815000-0000-4000-8000-000000000003');

insert into private.workspace_wallets (id, ws_id, name, type, currency, balance) values
  ('16815000-0000-4000-8000-000000000101', '16815000-0000-4000-8000-000000000010', 'Holding W1', 'STANDARD', 'VND', 0),
  ('16815000-0000-4000-8000-000000000102', '16815000-0000-4000-8000-000000000010', 'Funding W2', 'STANDARD', 'VND', 9000000000),
  ('16815000-0000-4000-8000-000000000103', '16815000-0000-4000-8000-000000000010', 'Coupon W3', 'STANDARD', 'VND', 0),
  ('16815000-0000-4000-8000-000000000104', '16815000-0000-4000-8000-000000000010', 'Sale W4', 'STANDARD', 'VND', 0);

-- Finding 9: reject unsupported product rules (floor, half_even, on_or_after_purchase)
select throws_ok(
  $$select private.create_finance_instrument_product(
    '16815000-0000-4000-8000-000000000010', '16815000-0000-4000-8000-000000000001',
    'Synthetic Bank', 'Bad Floor', '16815000-0000-4000-8000-000000000101',
    'VND', 100000000::bigint, 36::smallint, 6::smallint, 'strictly_after_purchase', 'floor'
  )$$,
  '22023', null,
  'Finding 9: rejects floor rounding_mode at product creation'
);

select throws_ok(
  $$select private.create_finance_instrument_product(
    '16815000-0000-4000-8000-000000000010', '16815000-0000-4000-8000-000000000001',
    'Synthetic Bank', 'Bad HalfEven', '16815000-0000-4000-8000-000000000101',
    'VND', 100000000::bigint, 36::smallint, 6::smallint, 'strictly_after_purchase', 'half_even'
  )$$,
  '22023', null,
  'Finding 9: rejects half_even rounding_mode at product creation'
);

select throws_ok(
  $$select private.create_finance_instrument_product(
    '16815000-0000-4000-8000-000000000010', '16815000-0000-4000-8000-000000000001',
    'Synthetic Bank', 'Bad Inclusive', '16815000-0000-4000-8000-000000000101',
    'VND', 100000000::bigint, 36::smallint, 6::smallint, 'on_or_after_purchase', 'half_up'
  )$$,
  '22023', null,
  'Finding 9: rejects on_or_after_purchase coupon_record_rule at product creation'
);

-- Create valid product & active rate table with distinct rates per tier (for Finding 6)
select lives_ok(
  $$select private.create_finance_instrument_product(
    '16815000-0000-4000-8000-000000000010', '16815000-0000-4000-8000-000000000001',
    'Synthetic Bank', 'Synthetic CD', '16815000-0000-4000-8000-000000000101'
  )$$,
  'Creates valid half_up + strictly_after_purchase product'
);

select lives_ok(
  $$select private.create_finance_rate_table(
    '16815000-0000-4000-8000-000000000010', '16815000-0000-4000-8000-000000000001',
    (select id from private.finance_instrument_products where ws_id = '16815000-0000-4000-8000-000000000010' limit 1),
    date '2025-01-01', null,
    '[{"min_days":1,"max_days":389},{"min_days":390,"max_days":1830}]'::jsonb,
    '[{"min_amount":0,"max_amount":100000000},{"min_amount":100000001,"max_amount":null}]'::jsonb,
    '[
      {"band_index":0,"tier_index":0,"annual_rate":8.11},
      {"band_index":0,"tier_index":1,"annual_rate":9.22},
      {"band_index":1,"tier_index":0,"annual_rate":7.33},
      {"band_index":1,"tier_index":1,"annual_rate":8.44}
    ]'::jsonb,
    'active'
  )$$,
  'Creates active rate table with unique per-tier rates'
);

-- Finding 29: verify service_role has NO UPDATE on finance_instrument_series_coupon_dates while schedule replacement works
select ok(
  has_table_privilege('service_role', 'private.finance_instrument_series_coupon_dates', 'select')
  and has_table_privilege('service_role', 'private.finance_instrument_series_coupon_dates', 'insert')
  and has_table_privilege('service_role', 'private.finance_instrument_series_coupon_dates', 'delete')
  and not has_table_privilege('service_role', 'private.finance_instrument_series_coupon_dates', 'update,truncate'),
  'Finding 29: service_role lacks UPDATE/TRUNCATE on series_coupon_dates'
);

select lives_ok(
  $$select private.upsert_finance_instrument_series(
    '16815000-0000-4000-8000-000000000010', '16815000-0000-4000-8000-000000000001',
    (select id from private.finance_instrument_products where ws_id = '16815000-0000-4000-8000-000000000010' limit 1),
    'C.SYN.REG.001', 8.5, date '2025-01-01', date '2028-01-01', null,
    '[{"pay_date":"2026-06-15","amount_per_certificate":4000000}]'::jsonb
  )$$,
  'Finding 29: series schedule replace works without UPDATE privilege'
);

-- Finding 1 & Finding 4: confidential lot create, empty PATCH, replay masking, and quantity-free descriptions
select ok(
  (
    select
      (res->>'quantity') is null
      and (res->>'tier_index') is null
      and (res->>'bank_reference') is null
      and (res->>'rate_table_id') is null
      and not (res ? 'idempotency_fingerprint')
      and not (res ? 'idempotency_snapshot')
      and (res->>'is_redacted')::boolean = true
    from (
      select private.create_finance_instrument_lot(
        '16815000-0000-4000-8000-000000000010',
        '16815000-0000-4000-8000-000000000002',
        '16815000-0000-4000-8000-000000001001',
        (select id from private.finance_instrument_products where ws_id = '16815000-0000-4000-8000-000000000010' limit 1),
        3, date '2026-01-10', null, null, null, null, 'Secret Seller', 'SECRET-REF-1', true,
        '16815000-0000-4000-8000-000000000102'
      ) as res
    ) q
  ),
  'Finding 1: confidential lot creation masks private fields and omits fingerprints for writer without view_confidential_amount'
);

select ok(
  (
    select
      (res->>'quantity') is null
      and (res->>'tier_index') is null
      and (res->>'bank_reference') is null
      and not (res ? 'idempotency_fingerprint')
      and (res->>'is_redacted')::boolean = true
    from (
      select private.update_finance_instrument_lot(
        '16815000-0000-4000-8000-000000000010',
        '16815000-0000-4000-8000-000000000002',
        '16815000-0000-4000-8000-000000001001'
      ) as res
    ) q
  ),
  'Finding 1: empty PATCH on confidential lot masks tier, quantity, bank_reference, and omits fingerprint'
);

select ok(
  not exists (
    select 1
    from private.finance_instrument_transactions fit
    join public.wallet_transactions wt on wt.id = fit.transaction_id
    where fit.ws_id = '16815000-0000-4000-8000-000000000010'
      and fit.lot_id = '16815000-0000-4000-8000-000000001001'
      and wt.description ~ '\([0-9]+ certs\)'
  ),
  'Finding 4: confidential purchase transaction descriptions omit certificate quantity'
);

-- Finding 1: replay permission check BEFORE returning replay when create_confidential_transactions is revoked
update public.workspace_role_permissions
   set enabled = false
 where role_id = '16815000-0000-4000-8000-000000000051'
   and permission = 'create_confidential_transactions';

select throws_ok(
  $$select private.create_finance_instrument_lot(
    '16815000-0000-4000-8000-000000000010',
    '16815000-0000-4000-8000-000000000002',
    '16815000-0000-4000-8000-000000001001',
    (select id from private.finance_instrument_products where ws_id = '16815000-0000-4000-8000-000000000010' limit 1),
    3, date '2026-01-10', null, null, null, null, 'Secret Seller', 'SECRET-REF-1', true,
    '16815000-0000-4000-8000-000000000102'
  )$$,
  '42501', null,
  'Finding 1: replay refuses actor who lost create_confidential_transactions'
);

update public.workspace_role_permissions
   set enabled = true
 where role_id = '16815000-0000-4000-8000-000000000051'
   and permission = 'create_confidential_transactions';

-- Finding 19: record coupon & partial-sell confidential lot 1001, then replay original lot create returns status='holding' snapshot (not 'sold')
select ok(
  (
    select
      (res->>'amount') is null
      and not (res ? 'idempotency_fingerprint')
    from (
      select private.record_finance_instrument_coupon(
        '16815000-0000-4000-8000-000000000010',
        '16815000-0000-4000-8000-000000000002',
        '16815000-0000-4000-8000-000000002001',
        '16815000-0000-4000-8000-000000001001',
        date '2026-05-01', 4000000, '16815000-0000-4000-8000-000000000103'
      ) as res
    ) q
  ),
  'Finding 1: confidential coupon response is masked and omits fingerprint'
);

select ok(
  not exists (
    select 1
    from private.finance_instrument_transactions fit
    join public.wallet_transactions wt on wt.id = fit.transaction_id
    where fit.ws_id = '16815000-0000-4000-8000-000000000010'
      and fit.coupon_id = '16815000-0000-4000-8000-000000002001'
      and wt.description ~ '\([0-9]+ certs\)'
  ),
  'Finding 4: confidential coupon description omits certificate quantity'
);

select ok(
  (
    select
      (res->>'proceeds') is null
      and (res->>'band_index') is null
      and (res->>'applied_rate') is null
      and not (res ? 'idempotency_fingerprint')
    from (
      select private.dispose_finance_instrument_lot(
        '16815000-0000-4000-8000-000000000010',
        '16815000-0000-4000-8000-000000000002',
        '16815000-0000-4000-8000-000000003001',
        '16815000-0000-4000-8000-000000001001',
        date '2026-07-04', 1, 'Secret Buyer', '16815000-0000-4000-8000-000000000104'
      ) as res
    ) q
  ),
  'Finding 1 & 6: confidential disposal response masks proceeds, band_index, applied_rate, and omits fingerprint'
);

select ok(
  not exists (
    select 1
    from private.finance_instrument_transactions fit
    join public.wallet_transactions wt on wt.id = fit.transaction_id
    where fit.ws_id = '16815000-0000-4000-8000-000000000010'
      and fit.disposal_id = '16815000-0000-4000-8000-000000003001'
      and wt.description ~ '\([0-9]+ certs\)'
  ),
  'Finding 4: confidential sale principal & return descriptions omit certificate quantity'
);

select is(
  (private.create_finance_instrument_lot(
    '16815000-0000-4000-8000-000000000010',
    '16815000-0000-4000-8000-000000000001',
    '16815000-0000-4000-8000-000000001001',
    (select id from private.finance_instrument_products where ws_id = '16815000-0000-4000-8000-000000000010' limit 1),
    3, date '2026-01-10', null, null, null, null, 'Secret Seller', 'SECRET-REF-1', true,
    '16815000-0000-4000-8000-000000000102'
  )->>'status'),
  'holding',
  'Finding 19: lot create replay returns original holding snapshot even after lot became sold'
);

-- Finding 6: clear child flag directly to create mixed-confidentiality parent(true)/child(false);
-- verify viewer without view_confidential_amount STILL sees child & parent coupon masked, disposal band/rate null, and grid redacted!
update private.finance_instrument_lots
   set is_confidential = false
 where ws_id = '16815000-0000-4000-8000-000000000010'
   and parent_lot_id = '16815000-0000-4000-8000-000000001001';

select ok(
  (
    with port as (
      select private.read_finance_instruments_portfolio(
        '16815000-0000-4000-8000-000000000010',
        '16815000-0000-4000-8000-000000000002',
        null
      ) as p
    )
    select
      -- Sold parent disposal has band_index & applied_rate null
      (select (d->>'band_index') is null and (d->>'applied_rate') is null
         from port, jsonb_array_elements(p->'lots') l, jsonb_array_elements(l->'disposals') d
        where l->>'id' = '16815000-0000-4000-8000-000000001001' limit 1)
      -- Child with cleared flag STILL redacted & inherits parent coupon masked
      and (select (l->>'is_redacted')::boolean = true and (l->>'tier_index') is null
             and (c->>'amount') is null and (c->>'quantity_held') is null
             from port, jsonb_array_elements(p->'lots') l, jsonb_array_elements(l->'coupons') c
            where l->>'parent_lot_id' = '16815000-0000-4000-8000-000000001001' limit 1)
      -- Rate table used only by confidential lots has grid redacted to []
      and (select jsonb_array_length(t->'cells') = 0 and (t->>'is_redacted')::boolean = true
             from port, jsonb_array_elements(p->'rate_tables') t limit 1)
  ),
  'Finding 6: redacts disposal band/rate, masks child & inherited coupons by confidential ancestor, and redacts hidden-only grid'
);

-- Finding 7: coupon backdate onto sold parent & voiding netted coupon on parent are BLOCKED while disposal is settled
select throws_ok(
  $$select private.record_finance_instrument_coupon(
    '16815000-0000-4000-8000-000000000010', '16815000-0000-4000-8000-000000000001',
    '16815000-0000-4000-8000-000000002002', '16815000-0000-4000-8000-000000001001',
    date '2026-06-01', 4000000, '16815000-0000-4000-8000-000000000103'
  )$$,
  '55000', null,
  'Finding 7: blocks backdating a coupon onto a sold parent lot'
);

select throws_ok(
  $$select private.void_finance_instrument_event(
    '16815000-0000-4000-8000-000000000010', '16815000-0000-4000-8000-000000000001',
    'coupon', '16815000-0000-4000-8000-000000002001'
  )$$,
  '55000', null,
  'Finding 7: blocks voiding a coupon netted by a settled disposal'
);

-- Finding 8: child with a coupon blocks parent disposal void; then void child coupon, void disposal A, resell as B, retry void A must FAIL
select lives_ok(
  $$select private.record_finance_instrument_coupon(
    '16815000-0000-4000-8000-000000000010', '16815000-0000-4000-8000-000000000001',
    '16815000-0000-4000-8000-000000002003',
    (select id from private.finance_instrument_lots where ws_id = '16815000-0000-4000-8000-000000000010' and parent_lot_id = '16815000-0000-4000-8000-000000001001' limit 1),
    date '2026-08-01', 4000000, '16815000-0000-4000-8000-000000000103'
  )$$,
  'Records coupon on split child lot'
);

select throws_ok(
  $$select private.void_finance_instrument_event(
    '16815000-0000-4000-8000-000000000010', '16815000-0000-4000-8000-000000000001',
    'disposal', '16815000-0000-4000-8000-000000003001'
  )$$,
  '55000', null,
  'Finding 8: blocks parent disposal void while split child has active coupon'
);

select lives_ok(
  $$select private.void_finance_instrument_event(
    '16815000-0000-4000-8000-000000000010', '16815000-0000-4000-8000-000000000001',
    'coupon', '16815000-0000-4000-8000-000000002003'
  )$$,
  'Voids child coupon'
);

select lives_ok(
  $$select private.void_finance_instrument_event(
    '16815000-0000-4000-8000-000000000010', '16815000-0000-4000-8000-000000000001',
    'disposal', '16815000-0000-4000-8000-000000003001'
  )$$,
  'Voids disposal A cleanly once child has no active coupons/disposals'
);

select lives_ok(
  $$select private.dispose_finance_instrument_lot(
    '16815000-0000-4000-8000-000000000010', '16815000-0000-4000-8000-000000000001',
    '16815000-0000-4000-8000-000000003002', '16815000-0000-4000-8000-000000001001',
    date '2026-07-05', 1, 'Resale Buyer B', '16815000-0000-4000-8000-000000000104'
  )$$,
  'Resells lot as disposal B'
);

select throws_ok(
  $$select private.void_finance_instrument_event(
    '16815000-0000-4000-8000-000000000010', '16815000-0000-4000-8000-000000000001',
    'disposal', '16815000-0000-4000-8000-000000003001'
  )$$,
  '55000', null,
  'Finding 8: retrying void on already-void disposal A fails and does not resurrect sold lot B'
);

-- Finding 5: scoped viewer denied funding wallet W2 cannot see split child of lot 1001!
insert into public.workspace_role_wallet_whitelist (role_id, wallet_id, viewing_window, custom_days) values
  ('16815000-0000-4000-8000-000000000052', '16815000-0000-4000-8000-000000000101', 'custom', 3650),
  ('16815000-0000-4000-8000-000000000052', '16815000-0000-4000-8000-000000000103', 'custom', 3650),
  ('16815000-0000-4000-8000-000000000052', '16815000-0000-4000-8000-000000000104', 'custom', 3650);
-- Note: W2 (funding wallet) is NOT whitelisted for viewer 0003!
select is(
  jsonb_array_length(
    private.read_finance_instruments_portfolio(
      '16815000-0000-4000-8000-000000000010',
      '16815000-0000-4000-8000-000000000003',
      null
    )->'lots'
  ),
  0,
  'Finding 5: viewer denied ancestor funding wallet W2 sees neither parent nor split child'
);

-- Finding 5 (Part D nit): expired 7_days viewing window on funding wallet W2 alone (W1/W3/W4 are custom 3650d) hides old parent 1001 + split child
insert into public.workspace_role_wallet_whitelist (role_id, wallet_id, viewing_window) values
  ('16815000-0000-4000-8000-000000000052', '16815000-0000-4000-8000-000000000102', '7_days');
select is(
  jsonb_array_length(
    private.read_finance_instruments_portfolio(
      '16815000-0000-4000-8000-000000000010',
      '16815000-0000-4000-8000-000000000003',
      null
    )->'lots'
  ),
  0,
  'Finding 5: expired 7_days funding wallet W2 window alone hides old parent 1001 and split child'
);

-- Finding 2: borrowed link confidentiality mismatch refused, and voiding a legitimate borrowed link preserves original tx & transfer
insert into public.wallet_transactions (id, amount, description, taken_at, wallet_id, platform_creator_id, is_amount_confidential, is_description_confidential, is_category_confidential) values
  ('16815000-0000-4000-8000-000000006001', -100000000, 'Ext Conf Out', timestamptz '2026-02-01T00:00:00Z', '16815000-0000-4000-8000-000000000102', '16815000-0000-4000-8000-000000000001', true, true, true),
  ('16815000-0000-4000-8000-000000006002', -100000000, 'Ext Pub Out', timestamptz '2026-02-01T00:00:00Z', '16815000-0000-4000-8000-000000000102', '16815000-0000-4000-8000-000000000001', false, false, false),
  ('16815000-0000-4000-8000-000000006003',  100000000, 'Ext Pub In',  timestamptz '2026-02-01T00:00:00Z', '16815000-0000-4000-8000-000000000101', '16815000-0000-4000-8000-000000000001', false, false, false);
insert into public.workspace_wallet_transfers (from_transaction_id, to_transaction_id) values
  ('16815000-0000-4000-8000-000000006002', '16815000-0000-4000-8000-000000006003');

select throws_ok(
  $$select private.create_finance_instrument_lot(
    '16815000-0000-4000-8000-000000000010', '16815000-0000-4000-8000-000000000001',
    '16815000-0000-4000-8000-000000001002',
    (select id from private.finance_instrument_products where ws_id = '16815000-0000-4000-8000-000000000010' limit 1),
    1, date '2026-02-01', null, null, null, null, null, null, false,
    null, '16815000-0000-4000-8000-000000006001', null
  )$$,
  '22023', null,
  'Finding 2: refuses linking confidential external transaction to non-confidential lot'
);

select throws_ok(
  $$select private.create_finance_instrument_lot(
    '16815000-0000-4000-8000-000000000010', '16815000-0000-4000-8000-000000000001',
    '16815000-0000-4000-8000-000000001003',
    (select id from private.finance_instrument_products where ws_id = '16815000-0000-4000-8000-000000000010' limit 1),
    1, date '2026-02-01', null, null, null, null, null, null, true,
    null, '16815000-0000-4000-8000-000000006002', null
  )$$,
  '22023', null,
  'Finding 2: refuses linking public external transaction to confidential lot'
);

select lives_ok(
  $$select private.create_finance_instrument_lot(
    '16815000-0000-4000-8000-000000000010', '16815000-0000-4000-8000-000000000001',
    '16815000-0000-4000-8000-000000001004',
    (select id from private.finance_instrument_products where ws_id = '16815000-0000-4000-8000-000000000010' limit 1),
    1, date '2026-02-01', null, null, null, null, null, null, false,
    null, '16815000-0000-4000-8000-000000006002', '16815000-0000-4000-8000-000000006003'
  )$$,
  'Links legitimate public external transfer to public lot'
);

select lives_ok(
  $$select private.void_finance_instrument_event(
    '16815000-0000-4000-8000-000000000010', '16815000-0000-4000-8000-000000000001',
    'lot', '16815000-0000-4000-8000-000000001004'
  )$$,
  'Voids lot with borrowed external links'
);

select ok(
  (select count(*) from public.wallet_transactions where id in ('16815000-0000-4000-8000-000000006002', '16815000-0000-4000-8000-000000006003')) = 2
  and exists (
    select 1 from public.workspace_wallet_transfers
    where from_transaction_id = '16815000-0000-4000-8000-000000006002'
      and to_transaction_id = '16815000-0000-4000-8000-000000006003'
  ),
  'Finding 2: voiding lot leaves borrowed transactions and their transfer relation completely intact'
);

-- Finding 3: public -> confidential toggle atomically flags purchase transfer legs & coupon confidential and strips certs from descriptions
select lives_ok(
  $$select private.create_finance_instrument_lot(
    '16815000-0000-4000-8000-000000000010', '16815000-0000-4000-8000-000000000001',
    '16815000-0000-4000-8000-000000001005',
    (select id from private.finance_instrument_products where ws_id = '16815000-0000-4000-8000-000000000010' limit 1),
    2, date '2026-02-05', null, null, null, null, null, null, false,
    '16815000-0000-4000-8000-000000000102'
  )$$,
  'Creates funded public lot for Finding 3 toggle'
);

select lives_ok(
  $$select private.record_finance_instrument_coupon(
    '16815000-0000-4000-8000-000000000010', '16815000-0000-4000-8000-000000000001',
    '16815000-0000-4000-8000-000000002005', '16815000-0000-4000-8000-000000001005',
    date '2026-04-05', 3000000, '16815000-0000-4000-8000-000000000103'
  )$$,
  'Records received coupon on public lot before toggle'
);

select lives_ok(
  $$select private.update_finance_instrument_lot(
    '16815000-0000-4000-8000-000000000010', '16815000-0000-4000-8000-000000000001',
    '16815000-0000-4000-8000-000000001005', null, null, null, null, null, true
  )$$,
  'Toggles funded public lot with coupon to confidential'
);

select ok(
  (
    select count(*) = 3
       and bool_and(wt.is_amount_confidential and wt.is_description_confidential and wt.is_category_confidential)
       and not bool_or(wt.description ~ '\([0-9]+ certs\)')
    from private.finance_instrument_transactions fit
    join public.wallet_transactions wt on wt.id = fit.transaction_id
    where fit.ws_id = '16815000-0000-4000-8000-000000000010'
      and (fit.lot_id = '16815000-0000-4000-8000-000000001005' or fit.coupon_id = '16815000-0000-4000-8000-000000002005')
  ),
  'Finding 3 & 4: toggling public->confidential marks all 3 linked postings confidential and removes cert count'
);

-- Finding 25: SQL bank adjustment safe-range check rejects out-of-range p_received_amount before posting
select throws_ok(
  $$select private.dispose_finance_instrument_lot(
    '16815000-0000-4000-8000-000000000010', '16815000-0000-4000-8000-000000000001',
    '16815000-0000-4000-8000-000000003099', '16815000-0000-4000-8000-000000001005',
    date '2026-07-04', 1, 'Overflow Buyer', '16815000-0000-4000-8000-000000000104',
    9223372036854775807::bigint, true
  )$$,
  '22003', null,
  'Finding 25: rejects bigint max received_amount with controlled 22003 safe-range error'
);

-- Finding 26: grid UPDATE moving a cell from an in-use table to an unused draft table is blocked
select lives_ok(
  $$select private.create_finance_rate_table(
    '16815000-0000-4000-8000-000000000010', '16815000-0000-4000-8000-000000000001',
    (select id from private.finance_instrument_products where ws_id = '16815000-0000-4000-8000-000000000010' limit 1),
    date '2027-01-01', null,
    '[{"min_days":1,"max_days":389},{"min_days":390,"max_days":1830}]'::jsonb,
    '[{"min_amount":0,"max_amount":100000000},{"min_amount":100000001,"max_amount":null}]'::jsonb,
    '[
      {"band_index":0,"tier_index":0,"annual_rate":6.0},
      {"band_index":0,"tier_index":1,"annual_rate":6.5},
      {"band_index":1,"tier_index":0,"annual_rate":5.5},
      {"band_index":1,"tier_index":1,"annual_rate":6.0}
    ]'::jsonb,
    'draft'
  )$$,
  'Creates unused draft rate table for Finding 26 move check'
);

select throws_ok(
  $$update private.finance_rate_table_cells
       set table_id = (
         select id from private.finance_rate_tables
         where ws_id = '16815000-0000-4000-8000-000000000010' and status = 'draft' limit 1
       )
     where ws_id = '16815000-0000-4000-8000-000000000010'
       and table_id = (
         select id from private.finance_rate_tables
         where ws_id = '16815000-0000-4000-8000-000000000010' and status = 'active' limit 1
       )
       and band_index = 0 and tier_index = 0$$,
  '55000', null,
  'Finding 26: grid UPDATE trigger checks source header and blocks moving cell out of in-use table'
);

select * from finish();
rollback;
