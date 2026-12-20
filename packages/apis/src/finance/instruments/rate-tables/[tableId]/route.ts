import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  type FinanceRouteAuthContext,
  getFinanceRouteContext,
  missingFinancePermissionResponse,
} from '../../../request-access';
import {
  callPrivateInstrumentRpc,
  detectFallingRates,
  exceedsJsonCap,
  instrumentsDisabledResponse,
  isFinanceInstrumentsEnabled,
  IsoDateSchema,
  MAX_BANDS,
  MAX_TIERS,
  mapInstrumentRpcError,
  OptionalBoundedTextSchema,
} from '../../shared';
import {
  RateTableBandSchema,
  RateTableCellSchema,
  RateTableTierSchema,
} from '../route';

interface Params {
  params: Promise<{ wsId: string; tableId: string }>;
}

const ParamsSchema = z.object({
  wsId: z.string().trim().min(1),
  tableId: z.guid(),
});

const UpdateDraftRateTableSchema = z.object({
  effective_from: IsoDateSchema,
  effective_to: IsoDateSchema.nullish(),
  note: OptionalBoundedTextSchema,
  bands: z.array(RateTableBandSchema).min(1).max(MAX_BANDS),
  tiers: z.array(RateTableTierSchema).min(1).max(MAX_TIERS),
  cells: z
    .array(RateTableCellSchema)
    .min(1)
    .max(MAX_BANDS * MAX_TIERS),
});

const ActivateRateTableSchema = z.object({
  effective_to: IsoDateSchema.nullish(),
});

export async function PATCH(
  req: Request,
  { params }: Params,
  authContext?: FinanceRouteAuthContext
) {
  if (!isFinanceInstrumentsEnabled()) return instrumentsDisabledResponse();

  const p = ParamsSchema.safeParse(await params);
  if (!p.success) {
    return NextResponse.json(
      { message: 'Invalid workspace or rate table ID' },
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

  const parsed = UpdateDraftRateTableSchema.safeParse(body);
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
  >(sbAdmin, 'update_finance_draft_rate_table', {
    p_ws_id: normalizedWsId,
    p_actor_id: user.id,
    p_table_id: p.data.tableId,
    p_effective_from: d.effective_from,
    p_effective_to: d.effective_to ?? null,
    p_bands: d.bands,
    p_tiers: d.tiers,
    p_cells: d.cells,
    p_note: d.note ?? null,
  });

  if (error) return mapInstrumentRpcError(error);
  return NextResponse.json({
    table: data,
    warnings: detectFallingRates(d.cells),
  });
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
      { message: 'Invalid workspace or rate table ID' },
      { status: 400 }
    );
  }

  const access = await getFinanceRouteContext(req, p.data.wsId, authContext);
  if (access.response) return access.response;

  const { normalizedWsId, permissions, sbAdmin, user } = access.context;
  if (permissions.withoutPermission('manage_finance')) {
    return missingFinancePermissionResponse();
  }

  let body: unknown = {};
  try {
    const text = await req.text();
    if (text.trim().length > 0) body = JSON.parse(text);
  } catch {
    return NextResponse.json({ message: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = ActivateRateTableSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { message: 'Invalid activation payload', errors: parsed.error.issues },
      { status: 400 }
    );
  }

  const { data, error } = await callPrivateInstrumentRpc<
    Record<string, unknown>
  >(sbAdmin, 'activate_finance_rate_table', {
    p_ws_id: normalizedWsId,
    p_actor_id: user.id,
    p_table_id: p.data.tableId,
    p_effective_to: parsed.data.effective_to ?? null,
  });

  if (error) return mapInstrumentRpcError(error);
  return NextResponse.json({ table: data });
}
