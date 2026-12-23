import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  type FinanceRouteAuthContext,
  getFinanceRouteContext,
  hasAnyFinancePermission,
  missingFinancePermissionResponse,
} from '../../../request-access';
import {
  callPrivateInstrumentRpc,
  instrumentsDisabledResponse,
  isFinanceInstrumentsEnabled,
  IsoDateSchema,
  mapInstrumentRpcError,
  OptionalBoundedTextSchema,
  sanitizeLotMutationResponse,
} from '../../shared';

interface Params {
  params: Promise<{ wsId: string; lotId: string }>;
}

const ParamsSchema = z.object({
  wsId: z.string().trim().min(1),
  lotId: z.guid(),
});

const UpdateLotSchema = z.object({
  series_id: z.guid().nullish(),
  underlying_series: OptionalBoundedTextSchema,
  coupon_anchor_date: IsoDateSchema.nullish(),
  seller_name: OptionalBoundedTextSchema,
  bank_reference: OptionalBoundedTextSchema,
  is_confidential: z.boolean().optional(),
});

export async function GET(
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
  if (
    !hasAnyFinancePermission(permissions, [
      'manage_finance',
      'view_transactions',
    ])
  ) {
    return missingFinancePermissionResponse();
  }

  const { data, error } = await callPrivateInstrumentRpc<{
    lots?: Array<{ id?: string }>;
    products?: unknown[];
    rate_tables?: unknown[];
    series?: unknown[];
    can_view_confidential?: boolean;
  }>(sbAdmin, 'read_finance_instruments_portfolio', {
    p_ws_id: normalizedWsId,
    p_actor_id: user.id,
    p_status: null,
  });

  if (error) return mapInstrumentRpcError(error);
  const lot = (data?.lots ?? []).find((item) => item.id === p.data.lotId);
  if (!lot) {
    return NextResponse.json(
      { message: 'Resource not found' },
      { status: 404 }
    );
  }
  return NextResponse.json({
    lot,
    can_view_confidential: Boolean(data?.can_view_confidential),
  });
}

export async function PATCH(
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

  const parsed = UpdateLotSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { message: 'Invalid lot update payload', errors: parsed.error.issues },
      { status: 400 }
    );
  }

  const d = parsed.data;
  if (
    d.is_confidential !== undefined &&
    permissions.withoutPermission('update_confidential_transactions')
  ) {
    return NextResponse.json(
      { message: 'Insufficient permissions for confidential instruments' },
      { status: 403 }
    );
  }

  const { data, error } = await callPrivateInstrumentRpc<
    Record<string, unknown>
  >(sbAdmin, 'update_finance_instrument_lot', {
    p_ws_id: normalizedWsId,
    p_actor_id: user.id,
    p_lot_id: p.data.lotId,
    p_series_id: d.series_id ?? null,
    p_underlying_series: d.underlying_series ?? null,
    p_coupon_anchor_date: d.coupon_anchor_date ?? null,
    p_seller_name: d.seller_name ?? null,
    p_bank_reference: d.bank_reference ?? null,
    p_is_confidential: d.is_confidential ?? null,
  });

  if (error) return mapInstrumentRpcError(error);
  const canViewConf = !permissions.withoutPermission(
    'view_confidential_amount'
  );
  return NextResponse.json(sanitizeLotMutationResponse(data, canViewConf));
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

  const { data, error } = await callPrivateInstrumentRpc<
    Record<string, unknown>
  >(sbAdmin, 'void_finance_instrument_event', {
    p_ws_id: normalizedWsId,
    p_actor_id: user.id,
    p_event_kind: 'lot',
    p_event_id: p.data.lotId,
  });

  if (error) return mapInstrumentRpcError(error);
  return NextResponse.json(data);
}
