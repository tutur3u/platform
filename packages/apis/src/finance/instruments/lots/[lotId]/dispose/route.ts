import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  type FinanceRouteAuthContext,
  getFinanceRouteContext,
  missingFinancePermissionResponse,
} from '../../../../request-access';
import {
  BoundedTextSchema,
  callPrivateInstrumentRpc,
  instrumentsDisabledResponse,
  isFinanceInstrumentsEnabled,
  IsoDateSchema,
  mapInstrumentRpcError,
  NonNegativeMoneySchema,
  QuantitySchema,
  refuseCentsCurrency,
  sanitizeDisposalMutationResponse,
} from '../../../shared';

interface Params {
  params: Promise<{ wsId: string; lotId: string }>;
}

const ParamsSchema = z.object({
  wsId: z.string().trim().min(1),
  lotId: z.guid(),
});

const DisposeLotSchema = z.object({
  id: z.guid(),
  disposal_date: IsoDateSchema,
  quantity: QuantitySchema,
  counterparty_name: BoundedTextSchema,
  receiving_wallet_id: z.guid(),
  received_amount: NonNegativeMoneySchema.nullish(),
  accept_bank_figure: z.boolean().default(false),
  source: z.enum(['manual', 'cli']).default('manual'),
});

const VoidDisposalSchema = z.object({
  disposal_id: z.guid(),
});

export async function POST(
  req: Request,
  { params }: Params,
  authContext?: FinanceRouteAuthContext
) {
  if (!isFinanceInstrumentsEnabled()) return instrumentsDisabledResponse();

  const p = ParamsSchema.safeParse(await params);
  if (!p.success) {
    return NextResponse.json(
      { message: 'Invalid workspace or lot ID' },
      { status: 400 }
    );
  }

  const access = await getFinanceRouteContext(req, p.data.wsId, authContext);
  if (access.response) return access.response;

  const { normalizedWsId, permissions, sbAdmin, user } = access.context;
  if (permissions.withoutPermission('manage_finance')) {
    return missingFinancePermissionResponse();
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ message: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = DisposeLotSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { message: 'Invalid disposal payload', errors: parsed.error.issues },
      { status: 400 }
    );
  }

  const d = parsed.data;
  const refused = await refuseCentsCurrency(
    sbAdmin,
    normalizedWsId,
    'lot',
    p.data.lotId
  );
  if (refused) return refused;

  const { data, error } = await callPrivateInstrumentRpc<
    Record<string, unknown> & { idempotent_replay?: boolean }
  >(sbAdmin, 'dispose_finance_instrument_lot', {
    p_ws_id: normalizedWsId,
    p_actor_id: user.id,
    p_id: d.id,
    p_lot_id: p.data.lotId,
    p_disposal_date: d.disposal_date,
    p_quantity: d.quantity,
    p_counterparty_name: d.counterparty_name,
    p_receiving_wallet_id: d.receiving_wallet_id,
    p_received_amount: d.received_amount ?? null,
    p_accept_bank_figure: d.accept_bank_figure,
    p_source: d.source,
  });

  const canViewConf = !permissions.withoutPermission(
    'view_confidential_amount'
  );
  if (error) {
    return mapInstrumentRpcError(error, { allowProceedsAmount: canViewConf });
  }
  return NextResponse.json(
    sanitizeDisposalMutationResponse(data, canViewConf),
    {
      status: data?.idempotent_replay ? 200 : 201,
    }
  );
}

export async function DELETE(
  req: Request,
  { params }: Params,
  authContext?: FinanceRouteAuthContext
) {
  if (!isFinanceInstrumentsEnabled()) return instrumentsDisabledResponse();

  const p = ParamsSchema.safeParse(await params);
  if (!p.success) {
    return NextResponse.json(
      { message: 'Invalid workspace or lot ID' },
      { status: 400 }
    );
  }

  const access = await getFinanceRouteContext(req, p.data.wsId, authContext);
  if (access.response) return access.response;

  const { normalizedWsId, permissions, sbAdmin, user } = access.context;
  if (permissions.withoutPermission('manage_finance')) {
    return missingFinancePermissionResponse();
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ message: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = VoidDisposalSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { message: 'Invalid void disposal payload', errors: parsed.error.issues },
      { status: 400 }
    );
  }

  const { data, error } = await callPrivateInstrumentRpc<
    Record<string, unknown>
  >(sbAdmin, 'void_finance_instrument_event', {
    p_ws_id: normalizedWsId,
    p_actor_id: user.id,
    p_event_kind: 'disposal',
    p_event_id: parsed.data.disposal_id,
  });

  if (error) return mapInstrumentRpcError(error);
  return NextResponse.json(data);
}
