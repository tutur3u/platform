import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  type FinanceRouteAuthContext,
  getFinanceRouteContext,
  hasAnyFinancePermission,
  missingFinancePermissionResponse,
} from '../../request-access';
import {
  BoundedTextSchema,
  callPrivateInstrumentRpc,
  exceedsJsonCap,
  instrumentsDisabledResponse,
  isFinanceInstrumentsEnabled,
  IsoDateSchema,
  mapInstrumentRpcError,
  NonNegativeMoneySchema,
  OptionalBoundedTextSchema,
} from '../shared';

interface Params {
  params: Promise<{ wsId: string }>;
}

const SeriesCouponDateSchema = z.object({
  pay_date: IsoDateSchema,
  amount_per_certificate: NonNegativeMoneySchema.nullish(),
  source: z.enum(['manual', 'receipt']).default('manual'),
  note: OptionalBoundedTextSchema,
});

const UpsertSeriesSchema = z.object({
  product_id: z.guid(),
  series_code: BoundedTextSchema,
  coupon_rate: z.number().min(0).max(50).nullish(),
  issue_date: IsoDateSchema.nullish(),
  maturity_date: IsoDateSchema.nullish(),
  note: OptionalBoundedTextSchema,
  coupon_dates: z.array(SeriesCouponDateSchema).max(200).nullish(),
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

  const { data, error } = await callPrivateInstrumentRpc<{
    series?: unknown[];
  }>(sbAdmin, 'read_finance_instruments_portfolio', {
    p_ws_id: normalizedWsId,
    p_actor_id: user.id,
    p_status: null,
  });

  if (error) return mapInstrumentRpcError(error);
  return NextResponse.json({ series: data?.series ?? [] });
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

  const parsed = UpsertSeriesSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { message: 'Invalid series payload', errors: parsed.error.issues },
      { status: 400 }
    );
  }

  const d = parsed.data;
  if (d.coupon_dates && exceedsJsonCap(d.coupon_dates)) {
    return NextResponse.json(
      { message: 'Coupon schedule payload exceeds 64 KB cap' },
      { status: 400 }
    );
  }

  const { data, error } = await callPrivateInstrumentRpc<
    Record<string, unknown>
  >(sbAdmin, 'upsert_finance_instrument_series', {
    p_ws_id: normalizedWsId,
    p_actor_id: user.id,
    p_product_id: d.product_id,
    p_series_code: d.series_code,
    p_coupon_rate: d.coupon_rate ?? null,
    p_issue_date: d.issue_date ?? null,
    p_maturity_date: d.maturity_date ?? null,
    p_note: d.note ?? null,
    p_coupon_dates: d.coupon_dates ?? null,
  });

  if (error) return mapInstrumentRpcError(error);
  return NextResponse.json(data, { status: 201 });
}
