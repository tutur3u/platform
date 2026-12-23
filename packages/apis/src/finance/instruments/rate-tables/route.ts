import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  type FinanceRouteAuthContext,
  getFinanceRouteContext,
  hasAnyFinancePermission,
  missingFinancePermissionResponse,
} from '../../request-access';
import {
  AnnualRateSchema,
  callPrivateInstrumentRpc,
  detectFallingRates,
  exceedsJsonCap,
  instrumentsDisabledResponse,
  isFinanceInstrumentsEnabled,
  IsoDateSchema,
  MAX_BANDS,
  MAX_TIERS,
  mapInstrumentRpcError,
  NonNegativeMoneySchema,
  OptionalBoundedTextSchema,
} from '../shared';

interface Params {
  params: Promise<{ wsId: string }>;
}

export const RateTableBandSchema = z.object({
  min_days: z.number().int().min(1).max(36_500),
  max_days: z.number().int().min(1).max(36_500),
});

export const RateTableTierSchema = z.object({
  min_amount: NonNegativeMoneySchema,
  max_amount: NonNegativeMoneySchema.nullable(),
});

export const RateTableCellSchema = z.object({
  band_index: z
    .number()
    .int()
    .min(0)
    .max(MAX_BANDS - 1),
  tier_index: z
    .number()
    .int()
    .min(0)
    .max(MAX_TIERS - 1),
  annual_rate: AnnualRateSchema,
});

const CreateRateTableSchema = z.object({
  product_id: z.guid(),
  effective_from: IsoDateSchema,
  effective_to: IsoDateSchema.nullish(),
  status: z.enum(['draft', 'active']).default('draft'),
  source: z.enum(['manual', 'cli']).default('manual'),
  note: OptionalBoundedTextSchema,
  bands: z.array(RateTableBandSchema).min(1).max(MAX_BANDS),
  tiers: z.array(RateTableTierSchema).min(1).max(MAX_TIERS),
  cells: z
    .array(RateTableCellSchema)
    .min(1)
    .max(MAX_BANDS * MAX_TIERS),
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
    rate_tables?: Array<{ product_id?: string }>;
  }>(sbAdmin, 'read_finance_instruments_portfolio', {
    p_ws_id: normalizedWsId,
    p_actor_id: user.id,
    p_status: null,
  });

  if (error) return mapInstrumentRpcError(error);
  const url = new URL(req.url);
  const productId = url.searchParams.get('productId');
  const tables = (data?.rate_tables ?? []).filter(
    (t) => !productId || t.product_id === productId
  );
  return NextResponse.json({ rate_tables: tables });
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

  const parsed = CreateRateTableSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { message: 'Invalid rate table payload', errors: parsed.error.issues },
      { status: 400 }
    );
  }

  const d = parsed.data;
  if (
    exceedsJsonCap(d.bands) ||
    exceedsJsonCap(d.tiers) ||
    exceedsJsonCap(d.cells)
  ) {
    return NextResponse.json(
      { message: 'Rate table grid exceeds 64 KB cap' },
      { status: 400 }
    );
  }

  const { data, error } = await callPrivateInstrumentRpc<
    Record<string, unknown>
  >(sbAdmin, 'create_finance_rate_table', {
    p_ws_id: normalizedWsId,
    p_actor_id: user.id,
    p_product_id: d.product_id,
    p_effective_from: d.effective_from,
    p_effective_to: d.effective_to ?? null,
    p_bands: d.bands,
    p_tiers: d.tiers,
    p_cells: d.cells,
    p_status: d.status,
    p_source: d.source,
    p_note: d.note ?? null,
  });

  if (error) return mapInstrumentRpcError(error);
  return NextResponse.json(
    {
      table: data,
      warnings: detectFallingRates(d.cells),
    },
    { status: 201 }
  );
}
