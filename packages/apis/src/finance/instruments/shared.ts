import type { TypedSupabaseClient } from '@tuturuuu/supabase';
import { isWholeUnitCurrency } from '@tuturuuu/utils/currencies';
import { NextResponse } from 'next/server';
import { z } from 'zod';

export const MAX_TEXT_LENGTH = 200;
export const MAX_BANDS = 40;
export const MAX_TIERS = 10;
export const MAX_QUANTITY = 100_000;
export const MAX_JSONB_BYTES = 65_536;
export const MIN_DATE = '2000-01-01';
export const MAX_DATE = '2100-12-31';

export function isFinanceInstrumentsEnabled(): boolean {
  return process.env.ENABLE_FINANCE_INSTRUMENTS === 'true';
}

export function instrumentsDisabledResponse(): NextResponse {
  return NextResponse.json({ message: 'Not found' }, { status: 404 });
}

export const IsoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/u, 'Date must be YYYY-MM-DD')
  .refine(
    (value) => value >= MIN_DATE && value <= MAX_DATE,
    `Date must fall between ${MIN_DATE} and ${MAX_DATE}`
  )
  .refine((value) => {
    const time = Date.parse(`${value}T00:00:00Z`);
    return (
      !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value
    );
  }, 'Date must exist in the calendar');

/** Rates are priced in whole hundredths of a percent. */
export function hasAtMostTwoDecimals(value: number): boolean {
  return Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;
}

export const RATE_DECIMALS_MESSAGE = 'Rates can have at most 2 decimals';

export const AnnualRateSchema = z
  .number()
  .min(0)
  .max(50)
  .refine(hasAtMostTwoDecimals, RATE_DECIMALS_MESSAGE);

export const BoundedTextSchema = z.string().trim().min(1).max(MAX_TEXT_LENGTH);

export const OptionalBoundedTextSchema = z
  .string()
  .trim()
  .max(MAX_TEXT_LENGTH)
  .nullish()
  .transform((val) => (val && val.length > 0 ? val : null));

export const QuantitySchema = z.number().int().min(1).max(MAX_QUANTITY);

export const NonNegativeMoneySchema = z
  .number()
  .int()
  .min(0)
  .max(Number.MAX_SAFE_INTEGER);

export const PositiveMoneySchema = z
  .number()
  .int()
  .min(1)
  .max(Number.MAX_SAFE_INTEGER);

export function exceedsJsonCap(value: unknown): boolean {
  return Buffer.byteLength(JSON.stringify(value), 'utf8') > MAX_JSONB_BYTES;
}

export interface RpcErrorLike {
  code?: string | null;
  message?: string | null;
  details?: string | null;
  hint?: string | null;
}

export function isMissingInstrumentSchemaError(
  error: RpcErrorLike | null | undefined
): boolean {
  if (!error) return false;
  const code = error.code ?? '';
  const msg = (error.message ?? '').toLowerCase();
  return (
    code === '42883' ||
    code === '42P01' ||
    code === 'PGRST202' ||
    code === 'PGRST205' ||
    msg.includes('could not find the function') ||
    msg.includes('does not exist')
  );
}

const SAFE_CLIENT_ERROR_PREFIXES = [
  'Resource not found',
  'Insufficient permissions',
  'Idempotency key conflict',
  'Holding wallet must be a STANDARD wallet',
  'Holding wallet is archived',
  'Quantity must be between 1 and 100000',
  'Rate table',
  'Disposal quantity must be 1 certificate or the whole lot',
  'Lot is no longer holding',
  'Holding period is outside the rate table bands',
  'Received amount does not match computed proceeds',
  'Received amount exceeds safe integer bounds',
  'Coupon pay_date cannot precede',
  'Disposal date cannot precede',
  'Funding wallet must differ from holding wallet',
  'Receiving wallet must differ from holding wallet',
  'Lot principal exceeds safe integer bounds',
  'Coupon total exceeds safe integer bounds',
  'Disposal amounts exceed safe integer bounds',
  'Client-generated id is required',
  'Counterparty name must be 1..200 characters',
  'Void active coupons',
  'Void child lot',
  'Void the sale that opened this lot',
  'Wallet currency must match the product currency',
  'Coupon is not awaiting review',
  'Cannot record coupon',
  'Cannot record sale',
  'Cannot confirm coupon review',
  'Cannot void coupon netted',
  'Cannot mark lot confidential',
  'Clear the confidential parent lot first',
  'Disposal is already void',
  'Lot is already void',
  'Coupon is already void',
  'Only strictly_after_purchase',
  'Only half_up rounding',
  'Bank adjustment exceeds safe integer bounds',
  'Confidential lot',
  'Non-confidential lot',
  'Linked transaction',
  'Invalid purchase_',
  'Invalid sale_',
  'New rate tables must be draft or active',
  'Invalid coupon',
  'No matching rate table tier',
  'Price paid must',
  'Purchase must have',
  'Purchase line',
  'Purchase and line',
  'Coupon amount must',
  'Coupon payment must',
  'Product is retired',
  'Product has lots',
  'Entry to remove',
  'Import ',
];

export function isSafeClientMessage(message: string): boolean {
  return SAFE_CLIENT_ERROR_PREFIXES.some((prefix) =>
    message.startsWith(prefix)
  );
}

export function mapInstrumentRpcError(
  error: RpcErrorLike,
  options?: { allowProceedsAmount?: boolean }
): NextResponse {
  if (isMissingInstrumentSchemaError(error)) {
    return NextResponse.json(
      { message: 'Instruments module is not yet migrated in this environment' },
      { status: 503 }
    );
  }

  const code = error.code ?? '';
  const rawMessage = error.message ?? '';

  if (code === '42501') {
    return NextResponse.json(
      {
        message: isSafeClientMessage(rawMessage)
          ? rawMessage
          : 'Insufficient permissions',
      },
      { status: 403 }
    );
  }

  if (code === 'P0002') {
    return NextResponse.json(
      { message: 'Resource not found' },
      { status: 404 }
    );
  }

  if (
    code === 'P0409' ||
    code === '23505' ||
    code === '23P01' ||
    code === '55000'
  ) {
    const message =
      code === '23P01'
        ? 'Rate table effective date range overlaps an existing active or superseded version'
        : isSafeClientMessage(rawMessage)
          ? rawMessage
          : 'Resource conflict';
    return NextResponse.json({ message }, { status: 409 });
  }

  if (
    code === '22023' ||
    code === '22003' ||
    code === '22000' ||
    code === '23514'
  ) {
    const isProceedsMismatch =
      rawMessage.startsWith('Received amount ') &&
      rawMessage.includes(' does not match computed proceeds');
    const message = isProceedsMismatch
      ? options?.allowProceedsAmount
        ? rawMessage
        : 'Received amount does not match computed proceeds'
      : isSafeClientMessage(rawMessage)
        ? rawMessage
        : 'Invalid instrument request';
    return NextResponse.json({ message }, { status: 400 });
  }

  return NextResponse.json(
    { message: 'Unable to complete instrument operation' },
    { status: 500 }
  );
}

/** `line` counts from 0 and is left out for a lot entered by itself. */
export function unevenPriceResponse(line?: number): NextResponse {
  return NextResponse.json(
    {
      code: 'price_paid_uneven',
      ...(line === undefined ? {} : { line }),
      message:
        'The price paid must divide evenly by the quantity. Enter certificates with different prices as separate lots. Nothing was saved.',
    },
    { status: 400 }
  );
}

/** A wallet records a new payment, which a linked transaction already is. */
export function linkedAndWalletResponse(): NextResponse {
  return NextResponse.json(
    {
      code: 'linked_and_wallet',
      message:
        'Choose a wallet or a transaction that is already there, not both. Nothing was saved.',
    },
    { status: 400 }
  );
}

export async function callPrivateInstrumentRpc<T>(
  sbAdmin: TypedSupabaseClient,
  fnName: string,
  args: Record<string, unknown>
): Promise<{ data: T | null; error: RpcErrorLike | null }> {
  // TypedSupabaseClient's generated schema lags until typegen runs after migration.
  // Cast through a narrow private-RPC call signature so callers stay tolerant pre-migration.
  const privateClient = sbAdmin.schema('private') as unknown as {
    rpc: (
      fn: string,
      params: Record<string, unknown>
    ) => Promise<{ data: T | null; error: RpcErrorLike | null }>;
  };
  return privateClient.rpc(fnName, args);
}

/**
 * Certificate amounts are stored and calculated as whole numbers, so a currency
 * with cents would lose them. `code` lets a page say this in its own language.
 */
export function centsCurrencyResponse(currency: string): NextResponse {
  return NextResponse.json(
    {
      code: 'currency_has_cents',
      currency,
      message: `Certificates cannot use ${currency} yet, because amounts with cents are not supported. Nothing was saved. Use a currency without cents, such as VND.`,
    },
    { status: 400 }
  );
}

/** Where to look next, from a coupon to the currency of its product. */
const CURRENCY_PATH = [
  { column: 'lot_id', from: 'coupon', table: 'finance_instrument_coupons' },
  { column: 'product_id', from: 'lot', table: 'finance_instrument_lots' },
  { column: 'currency', from: 'product', table: 'finance_instrument_products' },
] as const;

interface CurrencyQuery {
  eq: (column: 'id' | 'ws_id', value: string) => CurrencyQuery;
  maybeSingle: () => PromiseLike<{
    data: Record<string, string | null> | null;
    error: RpcErrorLike | null;
  }>;
}

/** The generated types do not know the instrument tables yet. */
interface CurrencyClient {
  from: (table: string) => { select: (column: string) => CurrencyQuery };
}

/**
 * Refuses a money entry for a product in a currency with cents, and any entry
 * whose currency cannot be read. Returns null when the entry may go on.
 */
export async function refuseCentsCurrency(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  from: (typeof CURRENCY_PATH)[number]['from'],
  id: string
): Promise<NextResponse | null> {
  const client = sbAdmin.schema('private') as unknown as CurrencyClient;
  const start = CURRENCY_PATH.findIndex((step) => step.from === from);
  let value = id;
  for (const { column, table } of CURRENCY_PATH.slice(start)) {
    const { data, error } = await client
      .from(table)
      .select(column)
      .eq('ws_id', wsId)
      .eq('id', value)
      .maybeSingle();
    if (error) return mapInstrumentRpcError(error);
    const next = data?.[column];
    if (!next) {
      return NextResponse.json(
        { message: 'Resource not found' },
        { status: 404 }
      );
    }
    value = next;
  }
  return isWholeUnitCurrency(value) ? null : centsCurrencyResponse(value);
}

interface RateRow {
  effective_from?: string;
  effective_to?: string | null;
  id?: string;
  status?: string;
  tier_index?: number;
  version?: number;
}

interface RateQuery extends PromiseLike<{
  data: RateRow[] | null;
  error: RpcErrorLike | null;
}> {
  eq: (column: string, value: string) => RateQuery;
}

interface RateClient {
  from: (table: string) => { select: (columns: string) => RateQuery };
}

/**
 * Refuses a new lot without a tier when its rate table has several. Banks differ
 * in what sets the tier (the whole purchase, or each certificate), so a person
 * compares with the bank's rate and chooses. A table with one tier needs no
 * choice, and a missing table is left to the database to report.
 */
export async function refuseUnconfirmedTier(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  lot: { productId: string; purchaseDate: string; rateTableId?: string | null }
): Promise<NextResponse | null> {
  const client = sbAdmin.schema('private') as unknown as RateClient;
  const tables = await client
    .from('finance_rate_tables')
    .select('id, version, status, effective_from, effective_to')
    .eq('ws_id', wsId)
    .eq('product_id', lot.productId);
  if (tables.error) return mapInstrumentRpcError(tables.error);
  const date = lot.purchaseDate;
  // The same choice create_finance_instrument_lot makes.
  const table = lot.rateTableId
    ? tables.data?.find((row) => row.id === lot.rateTableId)
    : tables.data
        ?.filter(
          (row) =>
            (row.status === 'active' || row.status === 'superseded') &&
            (row.effective_from ?? '') <= date &&
            (!row.effective_to || row.effective_to >= date)
        )
        .sort((a, b) => (b.version ?? 0) - (a.version ?? 0))[0];
  if (!table?.id) return null;

  const tiers = await client
    .from('finance_rate_table_tiers')
    .select('tier_index')
    .eq('ws_id', wsId)
    .eq('table_id', table.id);
  if (tiers.error) return mapInstrumentRpcError(tiers.error);
  const count = tiers.data?.length ?? 0;
  if (count <= 1) return null;
  return NextResponse.json(
    {
      code: 'tier_required',
      message: `This rate table has ${count} tiers. Compare their rates with the bank's and choose one, from T1 to T${count}. Nothing was saved.`,
    },
    { status: 400 }
  );
}

export function detectFallingRates(
  cells: Array<{ band_index: number; tier_index: number; annual_rate: number }>
): Array<{
  band_index: number;
  tier_index: number;
  from_rate: number;
  to_rate: number;
}> {
  const byTier = new Map<
    number,
    Array<{ band_index: number; annual_rate: number }>
  >();
  for (const cell of cells) {
    const list = byTier.get(cell.tier_index) ?? [];
    list.push({ band_index: cell.band_index, annual_rate: cell.annual_rate });
    byTier.set(cell.tier_index, list);
  }
  const warnings: Array<{
    band_index: number;
    tier_index: number;
    from_rate: number;
    to_rate: number;
  }> = [];
  for (const [tierIndex, list] of byTier.entries()) {
    list.sort((a, b) => a.band_index - b.band_index);
    for (let i = 1; i < list.length; i++) {
      const prev = list[i - 1]!;
      const curr = list[i]!;
      if (curr.annual_rate < prev.annual_rate) {
        warnings.push({
          band_index: curr.band_index,
          tier_index: tierIndex,
          from_rate: prev.annual_rate,
          to_rate: curr.annual_rate,
        });
      }
    }
  }
  return warnings;
}

function maskWhenRedacted(
  row: Record<string, unknown>,
  key: string,
  redacted: boolean
): unknown {
  return redacted ? null : (row[key] ?? null);
}

/**
 * Explicit allowlist sanitizer for lot create/update/replay responses (Finding 1).
 * Strips idempotency fingerprints/snapshots and masks confidential fields when
 * the caller lacks `view_confidential_amount`.
 */
export function sanitizeLotMutationResponse(
  raw: Record<string, unknown> | null | undefined,
  canViewConfidential: boolean
): Record<string, unknown> {
  const row = raw && typeof raw === 'object' ? raw : {};
  const isConf = Boolean(row.is_confidential);
  const redacted = Boolean(row.is_redacted) || (isConf && !canViewConfidential);
  const out: Record<string, unknown> = {
    id: row.id ?? null,
    ws_id: row.ws_id ?? null,
    product_id: row.product_id ?? null,
    series_id: row.series_id ?? null,
    rate_table_id: maskWhenRedacted(row, 'rate_table_id', redacted),
    tier_index: maskWhenRedacted(row, 'tier_index', redacted),
    quantity: maskWhenRedacted(row, 'quantity', redacted),
    face_value: maskWhenRedacted(row, 'face_value', redacted),
    price_per_certificate: maskWhenRedacted(
      row,
      'price_per_certificate',
      redacted
    ),
    tier_is_manual: maskWhenRedacted(row, 'tier_is_manual', redacted),
    purchase_date: row.purchase_date ?? null,
    underlying_series: row.underlying_series ?? null,
    coupon_anchor_date: row.coupon_anchor_date ?? null,
    seller_name: maskWhenRedacted(row, 'seller_name', redacted),
    bank_reference: maskWhenRedacted(row, 'bank_reference', redacted),
    is_confidential: isConf,
    is_redacted: redacted,
    parent_lot_id: row.parent_lot_id ?? null,
    purchase_id: row.purchase_id ?? null,
    line_label: maskWhenRedacted(row, 'line_label', redacted),
    status: row.status ?? null,
    created_at: row.created_at ?? null,
    updated_at: row.updated_at ?? null,
  };
  if (typeof row.idempotent_replay === 'boolean') {
    out.idempotent_replay = row.idempotent_replay;
  }
  return out;
}

/**
 * Explicit allowlist sanitizer for coupon record/review/replay responses (Finding 1).
 */
export function sanitizeCouponMutationResponse(
  raw: Record<string, unknown> | null | undefined,
  canViewConfidential: boolean
): Record<string, unknown> {
  const row = raw && typeof raw === 'object' ? raw : {};
  const redacted =
    Boolean(row.is_redacted) ||
    (Boolean(row.is_confidential) && !canViewConfidential);
  const out: Record<string, unknown> = {
    id: row.id ?? null,
    ws_id: row.ws_id ?? null,
    lot_id: row.lot_id ?? null,
    pay_date: row.pay_date ?? null,
    receipt_sequence: row.receipt_sequence ?? null,
    quantity_held: maskWhenRedacted(row, 'quantity_held', redacted),
    amount_per_certificate: maskWhenRedacted(
      row,
      'amount_per_certificate',
      redacted
    ),
    amount: maskWhenRedacted(row, 'amount', redacted),
    status: row.status ?? null,
    source: row.source ?? null,
    review_reason: row.review_reason ?? null,
    receipt_description: maskWhenRedacted(row, 'receipt_description', redacted),
    receiving_wallet_id: row.receiving_wallet_id ?? null,
    transaction_id: row.transaction_id ?? null,
    is_redacted: redacted,
    created_at: row.created_at ?? null,
  };
  if (typeof row.idempotent_replay === 'boolean') {
    out.idempotent_replay = row.idempotent_replay;
  }
  return out;
}

/**
 * Explicit allowlist sanitizer for disposal create/replay responses (Finding 1).
 */
export function sanitizeDisposalMutationResponse(
  raw: Record<string, unknown> | null | undefined,
  canViewConfidential: boolean
): Record<string, unknown> {
  const row = raw && typeof raw === 'object' ? raw : {};
  const redacted =
    Boolean(row.is_redacted) ||
    (Boolean(row.is_confidential) && !canViewConfidential);
  const out: Record<string, unknown> = {
    id: row.id ?? null,
    ws_id: row.ws_id ?? null,
    lot_id: row.lot_id ?? null,
    child_lot_id: row.child_lot_id ?? null,
    disposal_date: row.disposal_date ?? null,
    quantity: maskWhenRedacted(row, 'quantity', redacted),
    days_held: row.days_held ?? null,
    band_index: maskWhenRedacted(row, 'band_index', redacted),
    applied_rate: maskWhenRedacted(row, 'applied_rate', redacted),
    principal_returned: maskWhenRedacted(row, 'principal_returned', redacted),
    table_return: maskWhenRedacted(row, 'table_return', redacted),
    coupons_netted: maskWhenRedacted(row, 'coupons_netted', redacted),
    bank_adjustment: maskWhenRedacted(row, 'bank_adjustment', redacted),
    bank_adjustment_by: maskWhenRedacted(row, 'bank_adjustment_by', redacted),
    bank_adjustment_at: maskWhenRedacted(row, 'bank_adjustment_at', redacted),
    proceeds: maskWhenRedacted(row, 'proceeds', redacted),
    counterparty_name: maskWhenRedacted(row, 'counterparty_name', redacted),
    receiving_wallet_id: row.receiving_wallet_id ?? null,
    source: row.source ?? null,
    status: row.status ?? null,
    is_redacted: redacted,
    created_at: row.created_at ?? null,
  };
  if (typeof row.idempotent_replay === 'boolean') {
    out.idempotent_replay = row.idempotent_replay;
  }
  return out;
}
