import { NextResponse } from 'next/server';
import { z } from 'zod';
import type { FinanceRouteAuthContext } from '../../request-access';
import { callPrivateInstrumentRpc } from '../shared';
import {
  type InstrumentRouteParams,
  instrumentWriteError,
  readInstrumentWrite,
} from '../write-request';

const RemovalSchema = z.strictObject({
  kind: z.enum(['product', 'rate_table']),
  id: z.guid(),
  /** Without it the answer only says what would happen. */
  apply: z.boolean().default(false),
});

/** Deletes or retires a product or a rate table that no lot is held on. */
export async function POST(
  req: Request,
  params: InstrumentRouteParams,
  authContext?: FinanceRouteAuthContext
) {
  const write = await readInstrumentWrite(
    req,
    params,
    authContext,
    RemovalSchema,
    { name: 'removal' }
  );
  if (write.response) return write.response;
  const { normalizedWsId, sbAdmin, user } = write.context;
  const d = write.data;

  const { data, error } = await callPrivateInstrumentRpc<{
    action?: 'delete' | 'none' | 'retire';
    applied?: boolean;
    back_in_force?: {
      effective_from: string;
      effective_to: string | null;
      id: string;
      version: number;
    } | null;
    void_lots?: number;
  }>(sbAdmin, 'remove_finance_instrument_entry', {
    p_ws_id: normalizedWsId,
    p_actor_id: user.id,
    p_kind: d.kind,
    p_id: d.id,
    p_apply: d.apply,
  });
  if (error) return instrumentWriteError(error);
  return NextResponse.json({
    action: data?.action ?? 'none',
    applied: Boolean(data?.applied),
    /** The version that applies again for the days of a removed one. */
    back_in_force: data?.back_in_force ?? null,
    id: d.id,
    kind: d.kind,
    void_lots: data?.void_lots ?? 0,
  });
}
