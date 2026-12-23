import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  type FinanceRouteAuthContext,
  getFinanceRouteContext,
  hasAnyFinancePermission,
  missingFinancePermissionResponse,
} from '../../request-access';
import {
  callPrivateInstrumentRpc,
  instrumentsDisabledResponse,
  isFinanceInstrumentsEnabled,
  IsoDateSchema,
  mapInstrumentRpcError,
  OptionalBoundedTextSchema,
  QuantitySchema,
  refuseCentsCurrency,
  sanitizeLotMutationResponse,
} from '../shared';

interface Params {
  params: Promise<{ wsId: string }>;
}

const CreateLotSchema = z.object({
  id: z.guid(),
  product_id: z.guid(),
  quantity: QuantitySchema,
  purchase_date: IsoDateSchema,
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
});

export async function GET(
  req: Request,
  { params }: Params,
  authContext?: FinanceRouteAuthContext
) {
  if (!isFinanceInstrumentsEnabled()) return instrumentsDisabledResponse();

  const { wsId } = await params;
  const access = await getFinanceRouteContext(req, wsId, authContext);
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

  const url = new URL(req.url);
  const status = url.searchParams.get('status');
  const filterStatus =
    status === 'holding' || status === 'sold' ? status : null;

  const { data, error } = await callPrivateInstrumentRpc<{
    lots?: unknown[];
    can_view_confidential?: boolean;
    has_hidden_confidential_lots?: boolean;
  }>(sbAdmin, 'read_finance_instruments_portfolio', {
    p_ws_id: normalizedWsId,
    p_actor_id: user.id,
    p_status: filterStatus,
  });

  if (error) return mapInstrumentRpcError(error);
  return NextResponse.json({
    lots: data?.lots ?? [],
    can_view_confidential: Boolean(data?.can_view_confidential),
    has_hidden_confidential_lots: Boolean(data?.has_hidden_confidential_lots),
  });
}

export async function POST(
  req: Request,
  { params }: Params,
  authContext?: FinanceRouteAuthContext
) {
  if (!isFinanceInstrumentsEnabled()) return instrumentsDisabledResponse();

  const { wsId } = await params;
  const access = await getFinanceRouteContext(req, wsId, authContext);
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

  const parsed = CreateLotSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { message: 'Invalid lot payload', errors: parsed.error.issues },
      { status: 400 }
    );
  }

  const d = parsed.data;
  if (
    d.is_confidential &&
    permissions.withoutPermission('create_confidential_transactions')
  ) {
    return NextResponse.json(
      { message: 'Insufficient permissions for confidential instruments' },
      { status: 403 }
    );
  }

  const refused = await refuseCentsCurrency(
    sbAdmin,
    normalizedWsId,
    'product',
    d.product_id
  );
  if (refused) return refused;

  const { data, error } = await callPrivateInstrumentRpc<
    Record<string, unknown> & { idempotent_replay?: boolean }
  >(sbAdmin, 'create_finance_instrument_lot', {
    p_ws_id: normalizedWsId,
    p_actor_id: user.id,
    p_id: d.id,
    p_product_id: d.product_id,
    p_quantity: d.quantity,
    p_purchase_date: d.purchase_date,
    p_rate_table_id: d.rate_table_id ?? null,
    p_series_id: d.series_id ?? null,
    p_underlying_series: d.underlying_series ?? null,
    p_coupon_anchor_date: d.coupon_anchor_date ?? null,
    p_seller_name: d.seller_name ?? null,
    p_bank_reference: d.bank_reference ?? null,
    p_is_confidential: d.is_confidential,
    p_funding_wallet_id: d.funding_wallet_id ?? null,
    p_link_from_transaction_id: d.link_from_transaction_id ?? null,
    p_link_to_transaction_id: d.link_to_transaction_id ?? null,
  });

  if (error) return mapInstrumentRpcError(error);
  const canViewConf = !permissions.withoutPermission(
    'view_confidential_amount'
  );
  return NextResponse.json(sanitizeLotMutationResponse(data, canViewConf), {
    status: data?.idempotent_replay ? 200 : 201,
  });
}
