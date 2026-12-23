import { NextResponse } from 'next/server';
import { z } from 'zod';
import type { FinanceRouteAuthContext } from '../../request-access';
import {
  callPrivateInstrumentRpc,
  IsoDateSchema,
  linkedAndWalletResponse,
  NonNegativeMoneySchema,
  OptionalBoundedTextSchema,
  PositiveMoneySchema,
  QuantitySchema,
  refuseCentsCurrency,
  refuseUnconfirmedTier,
  sanitizeLotMutationResponse,
  unevenPriceResponse,
} from '../shared';
import {
  type InstrumentRouteParams,
  instrumentWriteError,
  MAX_LINES,
  readInstrumentWrite,
} from '../write-request';

const PurchaseLineSchema = z.strictObject({
  id: z.guid(),
  quantity: QuantitySchema,
  /** For the whole line. Left out when it was bought at face value. */
  price_paid: PositiveMoneySchema.nullish(),
  /** The line's number on the bank's confirmation. */
  line_label: OptionalBoundedTextSchema,
  series_id: z.guid().nullish(),
  underlying_series: OptionalBoundedTextSchema,
});

const CreatePurchaseSchema = z.strictObject({
  id: z.guid(),
  product_id: z.guid(),
  purchase_date: IsoDateSchema,
  lines: z.array(PurchaseLineSchema).min(1).max(MAX_LINES),
  /** One choice for the whole purchase. */
  tier_index: z.number().int().min(0).max(9).nullish(),
  rate_table_id: z.guid().nullish(),
  series_id: z.guid().nullish(),
  underlying_series: OptionalBoundedTextSchema,
  coupon_anchor_date: IsoDateSchema.nullish(),
  seller_name: OptionalBoundedTextSchema,
  bank_reference: OptionalBoundedTextSchema,
  is_confidential: z.boolean().default(false),
  funding_wallet_id: z.guid().nullish(),
  link_from_transaction_id: z.guid().nullish(),
  link_to_transaction_id: z.guid().nullish(),
  /** What the linked payment is larger by, after a person confirmed it. */
  confirmed_rest: NonNegativeMoneySchema.nullish(),
});

/** Saves the lines bought together, all of them or none. */
export async function POST(
  req: Request,
  params: InstrumentRouteParams,
  authContext?: FinanceRouteAuthContext
) {
  const write = await readInstrumentWrite(
    req,
    params,
    authContext,
    CreatePurchaseSchema,
    { name: 'purchase' }
  );
  if (write.response) return write.response;
  const { normalizedWsId, permissions, sbAdmin, user } = write.context;
  const d = write.data;

  if (
    d.is_confidential &&
    permissions.withoutPermission('create_confidential_transactions')
  ) {
    return NextResponse.json(
      { message: 'Insufficient permissions for confidential instruments' },
      { status: 403 }
    );
  }
  if (
    d.funding_wallet_id &&
    (d.link_from_transaction_id || d.link_to_transaction_id)
  ) {
    return linkedAndWalletResponse();
  }
  const uneven = d.lines.findIndex(
    (line) => line.price_paid && line.price_paid % line.quantity !== 0
  );
  if (uneven >= 0) return unevenPriceResponse(uneven);

  const refused =
    (await refuseCentsCurrency(
      sbAdmin,
      normalizedWsId,
      'product',
      d.product_id
    )) ??
    (typeof d.tier_index === 'number'
      ? null
      : await refuseUnconfirmedTier(sbAdmin, normalizedWsId, {
          productId: d.product_id,
          purchaseDate: d.purchase_date,
          rateTableId: d.rate_table_id,
        }));
  if (refused) return refused;

  const { data, error } = await callPrivateInstrumentRpc<{
    id?: string;
    idempotent_replay?: boolean;
    lots?: Record<string, unknown>[];
    rest?: number | null;
  }>(sbAdmin, 'create_finance_instrument_purchase', {
    p_ws_id: normalizedWsId,
    p_actor_id: user.id,
    p_id: d.id,
    p_product_id: d.product_id,
    p_purchase_date: d.purchase_date,
    p_lines: d.lines,
    p_tier_index: d.tier_index ?? null,
    p_rate_table_id: d.rate_table_id ?? null,
    p_series_id: d.series_id ?? null,
    p_underlying_series: d.underlying_series,
    p_coupon_anchor_date: d.coupon_anchor_date ?? null,
    p_seller_name: d.seller_name,
    p_bank_reference: d.bank_reference,
    p_is_confidential: d.is_confidential,
    p_funding_wallet_id: d.funding_wallet_id ?? null,
    p_link_from_transaction_id: d.link_from_transaction_id ?? null,
    p_link_to_transaction_id: d.link_to_transaction_id ?? null,
    p_confirmed_rest: d.confirmed_rest ?? null,
  });
  if (error) return instrumentWriteError(error);

  const canView = !permissions.withoutPermission('view_confidential_amount');
  const replay = Boolean(data?.idempotent_replay);
  return NextResponse.json(
    {
      id: data?.id ?? d.id,
      idempotent_replay: replay,
      lots: (data?.lots ?? []).map((lot) =>
        sanitizeLotMutationResponse(lot, canView)
      ),
      rest: data?.rest ?? null,
    },
    { status: replay ? 200 : 201 }
  );
}
