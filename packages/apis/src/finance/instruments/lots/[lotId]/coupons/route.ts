import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  type FinanceRouteAuthContext,
  getFinanceRouteContext,
  hasAnyFinancePermission,
  missingFinancePermissionResponse,
} from '../../../../request-access';
import {
  callPrivateInstrumentRpc,
  instrumentsDisabledResponse,
  isFinanceInstrumentsEnabled,
  IsoDateSchema,
  mapInstrumentRpcError,
  NonNegativeMoneySchema,
  OptionalBoundedTextSchema,
  PositiveMoneySchema,
  refuseCentsCurrency,
  sanitizeCouponMutationResponse,
} from '../../../shared';
import { instrumentWriteError } from '../../../write-request';

interface Params {
  params: Promise<{ wsId: string; lotId: string }>;
}

const ParamsSchema = z.object({
  wsId: z.string().trim().min(1),
  lotId: z.guid(),
});

const RecordCouponSchema = z.object({
  id: z.guid(),
  pay_date: IsoDateSchema,
  /** Either this, or `amount_total` for the whole lot. */
  amount_per_certificate: PositiveMoneySchema.nullish(),
  amount_total: PositiveMoneySchema.nullish(),
  receiving_wallet_id: z.guid().nullish(),
  source: z.enum(['manual', 'schedule', 'receipt']).default('manual'),
  status: z.enum(['projected', 'received', 'needs_review']).default('received'),
  receipt_description: OptionalBoundedTextSchema,
  link_transaction_id: z.guid().nullish(),
  receipt_sequence: z.number().int().min(1).max(100).default(1),
  /** What the linked payment is larger by, after a person confirmed it. */
  confirmed_rest: NonNegativeMoneySchema.nullish(),
});

const ResolveCouponReviewSchema = z.object({
  coupon_id: z.guid(),
  decision: z.enum(['confirm_received', 'dismiss']),
  receiving_wallet_id: z.guid().nullish(),
});

const VoidCouponSchema = z.object({
  coupon_id: z.guid(),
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
    lots?: Array<{ id?: string; coupons?: unknown[] }>;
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

  return NextResponse.json({ coupons: lot.coupons ?? [] });
}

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

  const parsed = RecordCouponSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { message: 'Invalid coupon payload', errors: parsed.error.issues },
      { status: 400 }
    );
  }

  const d = parsed.data;
  if (Boolean(d.amount_per_certificate) === Boolean(d.amount_total)) {
    return NextResponse.json(
      {
        code: 'coupon_amount',
        message:
          'Give the coupon either per certificate or in total. Nothing was saved.',
      },
      { status: 400 }
    );
  }
  const refused = await refuseCentsCurrency(
    sbAdmin,
    normalizedWsId,
    'lot',
    p.data.lotId
  );
  if (refused) return refused;

  const { data, error } = await callPrivateInstrumentRpc<
    Record<string, unknown> & { idempotent_replay?: boolean }
  >(sbAdmin, 'record_finance_instrument_coupon', {
    p_ws_id: normalizedWsId,
    p_actor_id: user.id,
    p_id: d.id,
    p_lot_id: p.data.lotId,
    p_pay_date: d.pay_date,
    p_amount_per_certificate: d.amount_per_certificate ?? null,
    p_receiving_wallet_id: d.receiving_wallet_id ?? null,
    p_source: d.source,
    p_status: d.status,
    p_receipt_description: d.receipt_description ?? null,
    p_link_transaction_id: d.link_transaction_id ?? null,
    p_receipt_sequence: d.receipt_sequence,
    // Named only when given, so a coupon per certificate can still be saved
    // while the database does not know them yet.
    ...(d.amount_total ? { p_amount_total: d.amount_total } : {}),
    ...(typeof d.confirmed_rest === 'number'
      ? { p_confirmed_rest: d.confirmed_rest }
      : {}),
  });

  if (error) return instrumentWriteError(error);
  const canViewConf = !permissions.withoutPermission(
    'view_confidential_amount'
  );
  return NextResponse.json(sanitizeCouponMutationResponse(data, canViewConf), {
    status: data?.idempotent_replay ? 200 : 201,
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

  const parsed = ResolveCouponReviewSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { message: 'Invalid coupon review payload', errors: parsed.error.issues },
      { status: 400 }
    );
  }

  const d = parsed.data;
  // The coupon is found by its own id, so its currency is read from there too.
  if (d.decision === 'confirm_received') {
    const refused = await refuseCentsCurrency(
      sbAdmin,
      normalizedWsId,
      'coupon',
      d.coupon_id
    );
    if (refused) return refused;
  }

  const { data, error } = await callPrivateInstrumentRpc<
    Record<string, unknown>
  >(sbAdmin, 'resolve_finance_instrument_coupon_review', {
    p_ws_id: normalizedWsId,
    p_actor_id: user.id,
    p_coupon_id: d.coupon_id,
    p_decision: d.decision,
    p_receiving_wallet_id: d.receiving_wallet_id ?? null,
  });

  if (error) return mapInstrumentRpcError(error);
  const canViewConf = !permissions.withoutPermission(
    'view_confidential_amount'
  );
  return NextResponse.json(sanitizeCouponMutationResponse(data, canViewConf));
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

  const parsed = VoidCouponSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { message: 'Invalid void coupon payload', errors: parsed.error.issues },
      { status: 400 }
    );
  }

  const { data, error } = await callPrivateInstrumentRpc<
    Record<string, unknown>
  >(sbAdmin, 'void_finance_instrument_event', {
    p_ws_id: normalizedWsId,
    p_actor_id: user.id,
    p_event_kind: 'coupon',
    p_event_id: parsed.data.coupon_id,
  });

  if (error) return mapInstrumentRpcError(error);
  return NextResponse.json(data);
}
