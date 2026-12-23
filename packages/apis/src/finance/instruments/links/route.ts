import { NextResponse } from 'next/server';
import { z } from 'zod';
import type { FinanceRouteAuthContext } from '../../request-access';
import { callPrivateInstrumentRpc, NonNegativeMoneySchema } from '../shared';
import {
  type InstrumentRouteParams,
  instrumentWriteError,
  MAX_LINES,
  readInstrumentWrite,
} from '../write-request';

const LinkSchema = z
  .strictObject({
    role: z.enum(['purchase_out', 'purchase_in', 'coupon']),
    /** Lots for a purchase, coupons for a coupon payment. */
    entry_ids: z.array(z.guid()).min(1).max(MAX_LINES),
    /** `null` takes the link off. */
    transaction_id: z.guid().nullable(),
    /** The link a person saw and chose to replace or take off. */
    replaces_transaction_id: z.guid().nullish(),
    /** What the payment is larger by, after a person confirmed it. */
    confirmed_rest: NonNegativeMoneySchema.nullish(),
  })
  .refine(
    ({ entry_ids }) =>
      new Set(entry_ids.map((id) => id.toLowerCase())).size ===
      entry_ids.length,
    { message: 'Each entry can be named once', path: ['entry_ids'] }
  )
  .refine(
    ({ replaces_transaction_id, transaction_id }) =>
      transaction_id !== null || Boolean(replaces_transaction_id),
    {
      message: 'Name the link to take off',
      path: ['replaces_transaction_id'],
    }
  );

/** Links entries that are already there to a bank transaction. */
export async function POST(
  req: Request,
  params: InstrumentRouteParams,
  authContext?: FinanceRouteAuthContext
) {
  const write = await readInstrumentWrite(
    req,
    params,
    authContext,
    LinkSchema,
    { name: 'link' }
  );
  if (write.response) return write.response;
  const { normalizedWsId, sbAdmin, user } = write.context;
  const d = write.data;

  const { data, error } = await callPrivateInstrumentRpc<{
    changed?: number;
    idempotent_replay?: boolean;
    rest?: number | null;
  }>(sbAdmin, 'link_finance_instrument_transaction', {
    p_ws_id: normalizedWsId,
    p_actor_id: user.id,
    p_role: d.role,
    p_entry_ids: d.entry_ids,
    p_transaction_id: d.transaction_id,
    p_replaces_transaction_id: d.replaces_transaction_id ?? null,
    p_confirmed_rest: d.confirmed_rest ?? null,
  });
  if (error) return instrumentWriteError(error);
  return NextResponse.json({
    changed: data?.changed ?? 0,
    idempotent_replay: Boolean(data?.idempotent_replay),
    rest: data?.rest ?? null,
    role: d.role,
    transaction_id: d.transaction_id,
  });
}
