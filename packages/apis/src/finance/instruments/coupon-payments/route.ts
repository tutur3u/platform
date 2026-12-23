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
  sanitizeCouponMutationResponse,
} from '../shared';
import {
  type InstrumentRouteParams,
  instrumentWriteError,
  MAX_LINES,
  readInstrumentWrite,
} from '../write-request';
import { refuseLotsWithCents } from './lot-currencies';

const CouponPaymentSchema = z
  .strictObject({
    pay_date: IsoDateSchema,
    lines: z
      .array(
        z.strictObject({
          id: z.guid(),
          lot_id: z.guid(),
          /** What the bank paid for the whole lot. */
          amount_total: PositiveMoneySchema,
        })
      )
      .min(1)
      .max(MAX_LINES),
    receiving_wallet_id: z.guid().nullish(),
    link_transaction_id: z.guid().nullish(),
    /** What the linked payment is larger by, after a person confirmed it. */
    confirmed_rest: NonNegativeMoneySchema.nullish(),
    source: z.enum(['manual', 'schedule', 'receipt']).default('manual'),
    receipt_description: OptionalBoundedTextSchema,
    receipt_sequence: z.number().int().min(1).max(100).default(1),
  })
  .refine(
    ({ lines }) => new Set(lines.map((line) => line.lot_id)).size === lines.length,
    { message: 'Each lot can be named once', path: ['lines'] }
  );

/** Saves what one bank payment was for, for all of its lots or for none. */
export async function POST(
  req: Request,
  params: InstrumentRouteParams,
  authContext?: FinanceRouteAuthContext
) {
  const write = await readInstrumentWrite(
    req,
    params,
    authContext,
    CouponPaymentSchema,
    { name: 'coupon payment' }
  );
  if (write.response) return write.response;
  const { normalizedWsId, permissions, sbAdmin, user } = write.context;
  const d = write.data;

  if (d.receiving_wallet_id && d.link_transaction_id) {
    return linkedAndWalletResponse();
  }
  const refused = await refuseLotsWithCents(
    sbAdmin,
    normalizedWsId,
    d.lines.map((line) => line.lot_id)
  );
  if (refused) return refused;

  const { data, error } = await callPrivateInstrumentRpc<{
    coupons?: Record<string, unknown>[];
    idempotent_replay?: boolean;
    rest?: number | null;
  }>(sbAdmin, 'record_finance_instrument_coupon_payment', {
    p_ws_id: normalizedWsId,
    p_actor_id: user.id,
    p_pay_date: d.pay_date,
    p_lines: d.lines,
    p_receiving_wallet_id: d.receiving_wallet_id ?? null,
    p_link_transaction_id: d.link_transaction_id ?? null,
    p_confirmed_rest: d.confirmed_rest ?? null,
    p_source: d.source,
    p_receipt_description: d.receipt_description,
    p_receipt_sequence: d.receipt_sequence,
  });
  if (error) return instrumentWriteError(error);

  const canView = !permissions.withoutPermission('view_confidential_amount');
  const replay = Boolean(data?.idempotent_replay);
  return NextResponse.json(
    {
      coupons: (data?.coupons ?? []).map((coupon) =>
        sanitizeCouponMutationResponse(coupon, canView)
      ),
      idempotent_replay: replay,
      rest: data?.rest ?? null,
    },
    { status: replay ? 200 : 201 }
  );
}
