import { NextResponse } from 'next/server';
import { z } from 'zod';
import type { FinanceRouteAuthContext } from '../../request-access';
import { newProductCurrency, usualFaceValue } from '../product-currency';
import {
  BoundedTextSchema,
  callPrivateInstrumentRpc,
  IsoDateSchema,
  isSafeClientMessage,
  MAX_BANDS,
  MAX_TIERS,
  OptionalBoundedTextSchema,
  PositiveMoneySchema,
  QuantitySchema,
} from '../shared';
import {
  RateTableBandSchema,
  RateTableCellSchema,
  RateTableTierSchema,
} from '../rate-tables/route';
import {
  type InstrumentRouteParams,
  instrumentWriteError,
  MAX_IMPORT_BYTES,
  MAX_LINES,
  readInstrumentWrite,
} from '../write-request';

const MAX_PRODUCTS = 10;
const MAX_RATE_TABLES = 20;
const MAX_COUPONS = 500;

/** A lot is known by its product, bank reference and line. */
const lotKey = {
  product: BoundedTextSchema,
  bank_reference: OptionalBoundedTextSchema,
  line: OptionalBoundedTextSchema,
};

const ImportFileSchema = z.strictObject({
  products: z
    .array(
      z.strictObject({
        key: BoundedTextSchema,
        issuer_name: BoundedTextSchema,
        product_name: BoundedTextSchema,
        currency: z
          .string()
          .trim()
          .regex(/^[A-Z]{3}$/u),
        holding_wallet_id: z.guid(),
        face_value: PositiveMoneySchema.max(100_000_000_000_000).optional(),
        underlying_term_months: z.number().int().min(1).max(600).optional(),
        coupon_interval_months: z.number().int().min(1).max(120).nullish(),
      })
    )
    .max(MAX_PRODUCTS)
    .default([]),
  rate_tables: z
    .array(
      z.strictObject({
        product: BoundedTextSchema,
        effective_from: IsoDateSchema,
        effective_to: IsoDateSchema.nullish(),
        note: OptionalBoundedTextSchema,
        bands: z.array(RateTableBandSchema).min(1).max(MAX_BANDS),
        tiers: z.array(RateTableTierSchema).min(1).max(MAX_TIERS),
        cells: z
          .array(RateTableCellSchema)
          .min(1)
          .max(MAX_BANDS * MAX_TIERS),
      })
    )
    .max(MAX_RATE_TABLES)
    .default([]),
  lots: z
    .array(
      z.strictObject({
        ...lotKey,
        /** The same text on every line bought together. */
        purchase: OptionalBoundedTextSchema,
        quantity: QuantitySchema,
        price_paid: PositiveMoneySchema.nullish(),
        purchase_date: IsoDateSchema,
        tier_index: z.number().int().min(0).max(9).nullish(),
        seller_name: OptionalBoundedTextSchema,
        underlying_series: OptionalBoundedTextSchema,
        coupon_anchor_date: IsoDateSchema.nullish(),
        is_confidential: z.boolean().default(false),
      })
    )
    .max(MAX_LINES)
    .default([]),
  coupons: z
    .array(
      z.strictObject({
        ...lotKey,
        pay_date: IsoDateSchema,
        sequence: z.number().int().min(1).max(100).nullish(),
        amount_total: PositiveMoneySchema.nullish(),
        amount_per_certificate: PositiveMoneySchema.nullish(),
        description: OptionalBoundedTextSchema,
      })
    )
    .max(MAX_COUPONS)
    .default([]),
});

const ImportSchema = z
  .strictObject({
    file: ImportFileSchema,
    /** Without it nothing is saved and the answer says what would be. */
    apply: z.boolean().default(false),
    /** From the answer a person looked at. */
    digest: z
      .string()
      .regex(/^[0-9a-f]{64}$/u)
      .nullish(),
  })
  .refine(({ apply, digest }) => !apply || Boolean(digest), {
    message: 'Look at the import before saving it',
    path: ['digest'],
  });

type ImportEntry = Record<string, unknown>;
interface ImportAnswer {
  coupons?: ImportEntry[];
  digest?: string;
  lots?: ImportEntry[];
  new?: number;
  problems?: number;
  products?: ImportEntry[];
  rate_tables?: ImportEntry[];
  saved?: boolean;
}

const ENTRY_FIELDS = [
  'position',
  'status',
  'needs',
  'fields',
  'tiers',
  'id',
  'similar_lot_id',
] as const;

/** Only fields made for the page, and no text the database wrote for itself. */
function shownEntry(entry: ImportEntry): ImportEntry {
  const shown: ImportEntry = {};
  for (const field of ENTRY_FIELDS) {
    if (entry[field] !== undefined) shown[field] = entry[field];
  }
  if (typeof entry.problem === 'string') {
    shown.problem = isSafeClientMessage(entry.problem)
      ? entry.problem
      : 'Import entry has a value that is not accepted';
  }
  return shown;
}

/**
 * Shows what a file would add, or saves exactly that. Looking and saving run the
 * same checks in the database, and saving is all or nothing.
 */
export async function POST(
  req: Request,
  params: InstrumentRouteParams,
  authContext?: FinanceRouteAuthContext
) {
  const write = await readInstrumentWrite(
    req,
    params,
    authContext,
    ImportSchema,
    { maxBytes: MAX_IMPORT_BYTES, name: 'import' }
  );
  if (write.response) return write.response;
  const { normalizedWsId, permissions, sbAdmin, user } = write.context;
  const { apply, digest, file } = write.data;

  if (
    file.lots.some((lot) => lot.is_confidential) &&
    permissions.withoutPermission('create_confidential_transactions')
  ) {
    return NextResponse.json(
      { message: 'Insufficient permissions for confidential instruments' },
      { status: 403 }
    );
  }
  for (const asked of new Set(file.products.map((p) => p.currency))) {
    const { response } = await newProductCurrency(
      sbAdmin,
      normalizedWsId,
      asked
    );
    if (response) return response;
  }
  const products = file.products.map((product) => ({
    ...product,
    face_value: product.face_value ?? usualFaceValue(product.currency),
  }));
  const priceless = products.find((product) => !product.face_value);
  if (priceless) {
    return NextResponse.json(
      {
        message: `Face value is required for a product in ${priceless.currency}`,
      },
      { status: 400 }
    );
  }

  const { data, error } = await callPrivateInstrumentRpc<ImportAnswer>(
    sbAdmin,
    'import_finance_instruments',
    {
      p_ws_id: normalizedWsId,
      p_actor_id: user.id,
      p_file: { ...file, products },
      p_apply: apply,
      p_digest: digest ?? null,
    }
  );
  if (error) return instrumentWriteError(error);
  const shown = (entries: ImportEntry[] | undefined) =>
    (entries ?? []).map(shownEntry);
  return NextResponse.json(
    {
      coupons: shown(data?.coupons),
      digest: data?.digest ?? null,
      lots: shown(data?.lots),
      new: data?.new ?? 0,
      problems: data?.problems ?? 0,
      products: shown(data?.products),
      rate_tables: shown(data?.rate_tables),
      saved: Boolean(data?.saved),
    },
    { status: data?.saved ? 201 : 200 }
  );
}
