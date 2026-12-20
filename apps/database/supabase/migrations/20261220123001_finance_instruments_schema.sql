-- GH-1681: Finance instruments (CCTG) private schema, grants, and guards.
-- Additive only. All tables live in private with RLS on, no client policies,
-- and least-privilege service_role grants.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

create extension if not exists btree_gist with schema extensions;
set local search_path = public, extensions;

-- Attach the concurrently-built unique index as a constraint so composite (ws_id, id) FKs
-- can reference private.workspace_wallets directly. Fails automatically if the index is invalid.
alter table private.workspace_wallets
  add constraint workspace_wallets_ws_id_id_unique
  unique using index workspace_wallets_ws_id_id_key;

-- 1. Products (e.g., VPBank Certificate of Deposit)
create table private.finance_instrument_products (
  id uuid primary key default gen_random_uuid(),
  ws_id uuid not null references public.workspaces(id) on delete cascade,
  kind text not null default 'certificate_of_deposit'
    check (kind in ('certificate_of_deposit')),
  issuer_name text not null check (length(btrim(issuer_name)) between 1 and 200),
  product_name text not null check (length(btrim(product_name)) between 1 and 200),
  currency text not null default 'VND' check (currency ~ '^[A-Z]{3}$'),
  face_value bigint not null default 100000000
    check (face_value > 0 and face_value <= 100000000000000),
  underlying_term_months smallint not null default 36
    check (underlying_term_months between 1 and 600),
  coupon_interval_months smallint
    check (coupon_interval_months is null or coupon_interval_months between 1 and 120),
  coupon_record_rule text not null default 'strictly_after_purchase'
    check (coupon_record_rule in ('strictly_after_purchase')),
  rounding_mode text not null default 'half_up'
    check (rounding_mode in ('half_up')),
  day_count text not null default 'ACT_365' check (day_count in ('ACT_365')),
  holding_wallet_id uuid not null,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (ws_id, id),
  foreign key (ws_id, holding_wallet_id)
    references private.workspace_wallets(ws_id, id)
    on delete no action deferrable initially deferred
);

create index finance_instrument_products_ws_idx
  on private.finance_instrument_products (ws_id, created_at desc, id);

create index finance_instrument_products_holding_wallet_idx
  on private.finance_instrument_products (ws_id, holding_wallet_id);

-- 2. Series (per-series identity and editable projection metadata; no hard-coded 6-month grid)
create table private.finance_instrument_series (
  id uuid primary key default gen_random_uuid(),
  ws_id uuid not null references public.workspaces(id) on delete cascade,
  product_id uuid not null,
  series_code text not null check (length(btrim(series_code)) between 1 and 200),
  coupon_rate numeric(7,4)
    check (coupon_rate is null or (coupon_rate >= 0 and coupon_rate <= 50 and coupon_rate <> 'NaN'::numeric)),
  issue_date date
    check (issue_date is null or issue_date between date '2000-01-01' and date '2100-12-31'),
  maturity_date date
    check (
      maturity_date is null
      or (
        maturity_date between date '2000-01-01' and date '2100-12-31'
        and (issue_date is null or maturity_date >= issue_date)
      )
    ),
  note text check (note is null or length(note) <= 200),
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (ws_id, id),
  unique (ws_id, product_id, series_code),
  foreign key (ws_id, product_id)
    references private.finance_instrument_products(ws_id, id) on delete cascade
);

create index finance_instrument_series_product_idx
  on private.finance_instrument_series (ws_id, product_id, series_code);

-- 3. Per-series editable coupon schedule dates (data-driven, replaces hard-coded grids)
create table private.finance_instrument_series_coupon_dates (
  id uuid primary key default gen_random_uuid(),
  ws_id uuid not null references public.workspaces(id) on delete cascade,
  series_id uuid not null,
  pay_date date not null check (pay_date between date '2000-01-01' and date '2100-12-31'),
  amount_per_certificate bigint
    check (amount_per_certificate is null or (amount_per_certificate >= 0 and amount_per_certificate <= 9007199254740991)),
  source text not null default 'manual' check (source in ('manual', 'receipt')),
  note text check (note is null or length(note) <= 200),
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (ws_id, id),
  unique (ws_id, series_id, pay_date),
  foreign key (ws_id, series_id)
    references private.finance_instrument_series(ws_id, id) on delete cascade
);

create index finance_instrument_series_coupon_dates_series_idx
  on private.finance_instrument_series_coupon_dates (ws_id, series_id, pay_date);

-- 5. Rate tables (versioned; active/superseded effective ranges never overlap)
create table private.finance_rate_tables (
  id uuid primary key default gen_random_uuid(),
  ws_id uuid not null references public.workspaces(id) on delete cascade,
  product_id uuid not null,
  version integer not null check (version > 0),
  effective_from date not null
    check (effective_from between date '2000-01-01' and date '2100-12-31'),
  effective_to date
    check (
      effective_to is null
      or (
        effective_to between date '2000-01-01' and date '2100-12-31'
        and effective_to >= effective_from
      )
    ),
  status text not null default 'draft' check (status in ('draft', 'active', 'superseded')),
  source text not null default 'manual' check (source in ('manual', 'cli')),
  note text check (note is null or length(note) <= 200),
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (ws_id, id),
  unique (ws_id, product_id, version),
  foreign key (ws_id, product_id)
    references private.finance_instrument_products(ws_id, id) on delete cascade,
  exclude using gist (
    ws_id with =,
    product_id with =,
    daterange(effective_from, effective_to, '[]') with &&
  ) where (status in ('active', 'superseded'))
);

create index finance_rate_tables_product_status_idx
  on private.finance_rate_tables (ws_id, product_id, status, version desc);

-- 6. Rate table bands (max 40 bands: 0..39)
create table private.finance_rate_table_bands (
  ws_id uuid not null references public.workspaces(id) on delete cascade,
  table_id uuid not null,
  band_index smallint not null check (band_index between 0 and 39),
  min_days integer not null check (min_days between 1 and 36500),
  max_days integer not null check (max_days >= min_days and max_days <= 36500),
  primary key (ws_id, table_id, band_index),
  foreign key (ws_id, table_id)
    references private.finance_rate_tables(ws_id, id) on delete cascade
);

-- 7. Rate table tiers (max 10 tiers: 0..9, inclusive bounds)
create table private.finance_rate_table_tiers (
  ws_id uuid not null references public.workspaces(id) on delete cascade,
  table_id uuid not null,
  tier_index smallint not null check (tier_index between 0 and 9),
  min_amount bigint not null check (min_amount >= 0),
  max_amount bigint check (max_amount is null or max_amount >= min_amount),
  primary key (ws_id, table_id, tier_index),
  foreign key (ws_id, table_id)
    references private.finance_rate_tables(ws_id, id) on delete cascade
);

-- 8. Rate table cells (annual rate % in 0..50)
create table private.finance_rate_table_cells (
  ws_id uuid not null references public.workspaces(id) on delete cascade,
  table_id uuid not null,
  band_index smallint not null,
  tier_index smallint not null,
  annual_rate numeric(7,4) not null
    check (annual_rate >= 0 and annual_rate <= 50 and annual_rate <> 'NaN'::numeric),
  primary key (ws_id, table_id, band_index, tier_index),
  foreign key (ws_id, table_id, band_index)
    references private.finance_rate_table_bands(ws_id, table_id, band_index) on delete cascade,
  foreign key (ws_id, table_id, tier_index)
    references private.finance_rate_table_tiers(ws_id, table_id, tier_index) on delete cascade
);

-- 9. Instrument lots (rate_table_id and tier_index pinned at purchase, write-once)
create table private.finance_instrument_lots (
  id uuid primary key default gen_random_uuid(),
  ws_id uuid not null references public.workspaces(id) on delete cascade,
  product_id uuid not null,
  series_id uuid,
  rate_table_id uuid not null,
  tier_index smallint not null check (tier_index between 0 and 9),
  quantity integer not null check (quantity between 1 and 100000),
  face_value bigint not null check (face_value > 0 and face_value <= 100000000000000),
  purchase_date date not null
    check (purchase_date between date '2000-01-01' and date '2100-12-31'),
  underlying_series text check (underlying_series is null or length(underlying_series) <= 200),
  coupon_anchor_date date
    check (coupon_anchor_date is null or coupon_anchor_date between date '2000-01-01' and date '2100-12-31'),
  seller_name text check (seller_name is null or length(seller_name) <= 200),
  bank_reference text check (bank_reference is null or length(bank_reference) <= 200),
  is_confidential boolean not null default false,
  parent_lot_id uuid,
  status text not null default 'holding' check (status in ('holding', 'sold', 'void')),
  idempotency_fingerprint text,
  idempotency_snapshot jsonb,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (ws_id, id),
  foreign key (ws_id, product_id)
    references private.finance_instrument_products(ws_id, id)
    on delete no action deferrable initially deferred,
  foreign key (ws_id, series_id)
    references private.finance_instrument_series(ws_id, id)
    on delete no action deferrable initially deferred,
  foreign key (ws_id, rate_table_id)
    references private.finance_rate_tables(ws_id, id)
    on delete no action deferrable initially deferred,
  foreign key (ws_id, rate_table_id, tier_index)
    references private.finance_rate_table_tiers(ws_id, table_id, tier_index)
    on delete no action deferrable initially deferred,
  foreign key (ws_id, parent_lot_id)
    references private.finance_instrument_lots(ws_id, id)
    on delete no action deferrable initially deferred
);

create index finance_instrument_lots_ws_status_idx
  on private.finance_instrument_lots (ws_id, status, purchase_date desc, id);

create index finance_instrument_lots_table_idx
  on private.finance_instrument_lots (ws_id, rate_table_id);

create index finance_instrument_lots_parent_idx
  on private.finance_instrument_lots (ws_id, parent_lot_id)
  where parent_lot_id is not null;

-- 10. Coupons (stored per certificate; supports multiple same-day receipts & O1 review queue)
create table private.finance_instrument_coupons (
  id uuid primary key default gen_random_uuid(),
  ws_id uuid not null references public.workspaces(id) on delete cascade,
  lot_id uuid not null,
  pay_date date not null check (pay_date between date '2000-01-01' and date '2100-12-31'),
  receipt_sequence smallint not null default 1 check (receipt_sequence between 1 and 100),
  quantity_held integer not null check (quantity_held between 1 and 100000),
  amount_per_certificate bigint not null
    check (amount_per_certificate >= 0 and amount_per_certificate <= 9007199254740991),
  amount bigint not null check (amount >= 0 and amount = amount_per_certificate * quantity_held),
  status text not null default 'received'
    check (status in ('projected', 'received', 'needs_review', 'void')),
  source text not null default 'manual'
    check (source in ('manual', 'schedule', 'receipt')),
  review_reason text check (review_reason is null or length(review_reason) <= 200),
  receipt_description text check (receipt_description is null or length(receipt_description) <= 200),
  receiving_wallet_id uuid,
  transaction_id uuid references public.wallet_transactions(id)
    on delete no action deferrable initially deferred,
  idempotency_fingerprint text,
  idempotency_snapshot jsonb,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (ws_id, id),
  foreign key (ws_id, lot_id)
    references private.finance_instrument_lots(ws_id, id)
    on delete no action deferrable initially deferred,
  foreign key (ws_id, receiving_wallet_id)
    references private.workspace_wallets(ws_id, id)
    on delete no action deferrable initially deferred
);

create unique index finance_instrument_coupons_active_lot_date_seq_key
  on private.finance_instrument_coupons (ws_id, lot_id, pay_date, receipt_sequence)
  where status <> 'void';

create index finance_instrument_coupons_lot_idx
  on private.finance_instrument_coupons (ws_id, lot_id, pay_date);

-- 11. Disposals (enforces proceeds = principal + table_return - coupons_netted + bank_adjustment)
create table private.finance_instrument_disposals (
  id uuid primary key default gen_random_uuid(),
  ws_id uuid not null references public.workspaces(id) on delete cascade,
  lot_id uuid not null,
  child_lot_id uuid,
  disposal_date date not null
    check (disposal_date between date '2000-01-01' and date '2100-12-31'),
  quantity integer not null check (quantity between 1 and 100000),
  days_held integer not null check (days_held between 0 and 36500),
  band_index smallint not null check (band_index between 0 and 39),
  applied_rate numeric(7,4) not null
    check (applied_rate >= 0 and applied_rate <= 50 and applied_rate <> 'NaN'::numeric),
  principal_returned bigint not null check (principal_returned > 0),
  table_return bigint not null check (table_return >= 0),
  coupons_netted bigint not null check (coupons_netted >= 0),
  bank_adjustment bigint not null default 0,
  bank_adjustment_by uuid references public.users(id) on delete set null,
  bank_adjustment_at timestamptz,
  proceeds bigint not null,
  counterparty_name text not null check (length(btrim(counterparty_name)) between 1 and 200),
  receiving_wallet_id uuid not null,
  source text not null default 'manual' check (source in ('manual', 'cli')),
  status text not null default 'settled' check (status in ('settled', 'void')),
  idempotency_fingerprint text,
  idempotency_snapshot jsonb,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (ws_id, id),
  check (proceeds = principal_returned + table_return - coupons_netted + bank_adjustment),
  check (
    (bank_adjustment = 0 and bank_adjustment_by is null and bank_adjustment_at is null)
    or (bank_adjustment <> 0 and bank_adjustment_at is not null)
  ),
  foreign key (ws_id, lot_id)
    references private.finance_instrument_lots(ws_id, id)
    on delete no action deferrable initially deferred,
  foreign key (ws_id, child_lot_id)
    references private.finance_instrument_lots(ws_id, id)
    on delete no action deferrable initially deferred,
  foreign key (ws_id, receiving_wallet_id)
    references private.workspace_wallets(ws_id, id)
    on delete no action deferrable initially deferred
);

create index finance_instrument_disposals_lot_idx
  on private.finance_instrument_disposals (ws_id, lot_id, disposal_date desc);

-- 12. Transaction links (UNIQUE(transaction_id) prevents double-linking any cashflow)
create table private.finance_instrument_transactions (
  id uuid primary key default gen_random_uuid(),
  ws_id uuid not null references public.workspaces(id) on delete cascade,
  lot_id uuid,
  coupon_id uuid,
  disposal_id uuid,
  transaction_id uuid not null unique references public.wallet_transactions(id)
    on delete no action deferrable initially deferred,
  role text not null check (
    role in (
      'purchase_out',
      'purchase_in',
      'coupon',
      'sale_principal_out',
      'sale_principal_in',
      'sale_return'
    )
  ),
  ownership text not null check (ownership in ('created', 'linked')),
  created_at timestamptz not null default now(),
  check (
    (lot_id is not null)::int
    + (coupon_id is not null)::int
    + (disposal_id is not null)::int = 1
  ),
  foreign key (ws_id, lot_id)
    references private.finance_instrument_lots(ws_id, id)
    on delete no action deferrable initially deferred,
  foreign key (ws_id, coupon_id)
    references private.finance_instrument_coupons(ws_id, id)
    on delete no action deferrable initially deferred,
  foreign key (ws_id, disposal_id)
    references private.finance_instrument_disposals(ws_id, id)
    on delete no action deferrable initially deferred
);

create index finance_instrument_transactions_lot_idx
  on private.finance_instrument_transactions (ws_id, lot_id)
  where lot_id is not null;

create index finance_instrument_transactions_coupon_idx
  on private.finance_instrument_transactions (ws_id, coupon_id)
  where coupon_id is not null;

create index finance_instrument_transactions_disposal_idx
  on private.finance_instrument_transactions (ws_id, disposal_id)
  where disposal_id is not null;

-- Enable RLS on all 11 tables (no client policies; service_role only)
alter table private.finance_instrument_products enable row level security;
alter table private.finance_instrument_series enable row level security;
alter table private.finance_instrument_series_coupon_dates enable row level security;
alter table private.finance_rate_tables enable row level security;
alter table private.finance_rate_table_bands enable row level security;
alter table private.finance_rate_table_tiers enable row level security;
alter table private.finance_rate_table_cells enable row level security;
alter table private.finance_instrument_lots enable row level security;
alter table private.finance_instrument_coupons enable row level security;
alter table private.finance_instrument_disposals enable row level security;
alter table private.finance_instrument_transactions enable row level security;

-- Revoke all privileges from public, anon, authenticated, and service_role first (§11.1)
revoke all on table
  private.finance_instrument_products,
  private.finance_instrument_series,
  private.finance_instrument_series_coupon_dates,
  private.finance_rate_tables,
  private.finance_rate_table_bands,
  private.finance_rate_table_tiers,
  private.finance_rate_table_cells,
  private.finance_instrument_lots,
  private.finance_instrument_coupons,
  private.finance_instrument_disposals,
  private.finance_instrument_transactions
  from public, anon, authenticated, service_role;

-- Per-table least-privilege grants to service_role ONLY (§11.1)
-- Products: archive/update via create/update product RPCs
grant select, insert, update on table private.finance_instrument_products to service_role;
-- Series: editable metadata via upsert_finance_instrument_series
grant select, insert, update on table private.finance_instrument_series to service_role;
-- Series coupon dates: replace-only schedule (DELETE + INSERT, no UPDATE)
grant select, insert, delete on table private.finance_instrument_series_coupon_dates to service_role;
-- Rate tables: activate_finance_rate_table / update_finance_draft_rate_table update status & effective_to
grant select, insert, update on table private.finance_rate_tables to service_role;
-- Rate table grid: update_finance_draft_rate_table replaces rows on unused draft tables (blocked when used by trigger)
grant select, insert, delete on table
  private.finance_rate_table_bands,
  private.finance_rate_table_tiers,
  private.finance_rate_table_cells
  to service_role;
-- Lots: dispose/void/update_finance_instrument_lot update status/metadata
grant select, insert, update on table private.finance_instrument_lots to service_role;
-- Coupons: resolve_finance_instrument_coupon_review & void_finance_instrument_event update status
grant select, insert, update on table private.finance_instrument_coupons to service_role;
-- Disposals: void_finance_instrument_event updates status
grant select, insert, update on table private.finance_instrument_disposals to service_role;
-- Transaction links: void_finance_instrument_event deletes links when voiding an instrument event
grant select, insert, delete on table private.finance_instrument_transactions to service_role;

commit;
