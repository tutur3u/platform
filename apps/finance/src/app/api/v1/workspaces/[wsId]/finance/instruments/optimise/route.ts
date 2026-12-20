import {
  callPrivateInstrumentRpc,
  instrumentsDisabledResponse,
  isFinanceInstrumentsEnabled,
  IsoDateSchema,
  mapInstrumentRpcError,
  PositiveMoneySchema,
} from '@tuturuuu/apis/finance/instruments/shared';
import {
  type FinanceRouteAuthContext,
  getFinanceRouteContext,
  hasAnyFinancePermission,
  missingFinancePermissionResponse,
} from '@tuturuuu/apis/finance/request-access';
import {
  bestSale,
  compareRollover,
  type LotContext,
  planCashNeed,
  terminalValue,
  tierAtPurchase,
} from '@tuturuuu/finance-core/instruments';
import { resolveFinanceRouteAuthContext } from '@tuturuuu/finance-core/route-auth';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  type DbPortfolioPayload,
  toLotContext,
  toS1RateTable,
} from '../portfolio-math';

type Params = { params: Promise<{ wsId: string }> };

const OptimiseBodySchema = z.object({
  from: IsoDateSchema.optional(),
  horizon: IsoDateSchema,
  alternative_rate: z.number().min(0).max(50),
  cash_need: z
    .object({
      amount: PositiveMoneySchema,
      date: IsoDateSchema,
    })
    .optional(),
  rollover_lot_id: z.guid().optional(),
});

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function POST(
  request: Request,
  context: Params,
  authContext?: FinanceRouteAuthContext
) {
  if (!isFinanceInstrumentsEnabled()) return instrumentsDisabledResponse();

  const { wsId } = await context.params;
  const resolvedAuth =
    authContext ?? (await resolveFinanceRouteAuthContext(request));
  const access = await getFinanceRouteContext(request, wsId, resolvedAuth);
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

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ message: 'Invalid JSON body' }, { status: 400 });
  }

  const parsed = OptimiseBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { message: 'Invalid optimiser payload', errors: parsed.error.issues },
      { status: 400 }
    );
  }

  const from = parsed.data.from ?? todayIso();
  const horizon = parsed.data.horizon;
  if (horizon < from) {
    return NextResponse.json(
      { message: 'Horizon date must be on or after start date' },
      { status: 400 }
    );
  }
  const altRateBp = Math.round(parsed.data.alternative_rate * 100);
  const planOpts = { from, horizon, alternativeRate: altRateBp };

  const { data, error } = await callPrivateInstrumentRpc<DbPortfolioPayload>(
    sbAdmin,
    'read_finance_instruments_portfolio',
    {
      p_ws_id: normalizedWsId,
      p_actor_id: user.id,
      p_status: 'holding',
    }
  );
  if (error || !data) {
    return mapInstrumentRpcError(error ?? { message: 'Portfolio read failed' });
  }

  const tablesById = new Map(
    (data.rate_tables ?? [])
      .filter((t) => !t.is_redacted && t.bands.length > 0)
      .map((t) => [t.id, toS1RateTable(t)])
  );
  const seriesById = new Map((data.series ?? []).map((s) => [s.id, s]));

  const visibleContexts: LotContext[] = [];
  const lotPlans: Array<Record<string, unknown>> = [];
  let totalBestTerminal = 0;
  let totalSellTodayTerminal = 0;

  for (const lot of data.lots ?? []) {
    if (lot.is_redacted) {
      lotPlans.push({
        lotId: lot.id,
        isRedacted: true,
        bestSale: null,
        sellTodayTerminal: null,
      });
      continue;
    }

    const ctx = toLotContext(lot, tablesById, seriesById, from, true);
    if (!ctx) {
      lotPlans.push({
        lotId: lot.id,
        isRedacted: false,
        bestSale: null,
        error: 'Rate table unavailable for lot',
      });
      continue;
    }
    visibleContexts.push(ctx);
    try {
      const best = bestSale(ctx, planOpts);
      const sellToday = terminalValue(ctx, from, planOpts);
      totalBestTerminal += Math.round(best.value);
      totalSellTodayTerminal += Math.round(sellToday);
      lotPlans.push({
        lotId: lot.id,
        isRedacted: false,
        bestSale: {
          saleDate: best.saleDate,
          daysHeld: best.daysHeld,
          terminalValue: Math.round(best.value),
        },
        sellTodayTerminal: Math.round(sellToday),
      });
    } catch (err) {
      lotPlans.push({
        lotId: lot.id,
        isRedacted: false,
        bestSale: null,
        error: err instanceof Error ? err.message : 'Unable to optimise lot',
      });
    }
  }

  let cashNeed = null;
  if (parsed.data.cash_need) {
    try {
      const plan = planCashNeed(
        visibleContexts,
        parsed.data.cash_need.amount,
        parsed.data.cash_need.date,
        planOpts
      );
      cashNeed = {
        ...plan,
        incompleteDueToConfidentialLots: Boolean(
          data.has_hidden_confidential_lots
        ),
      };
    } catch (err) {
      return NextResponse.json(
        {
          message:
            err instanceof Error ? err.message : 'Invalid cash-need request',
        },
        { status: 400 }
      );
    }
  }

  let rollover = null;
  if (parsed.data.rollover_lot_id) {
    const rawLot = (data.lots ?? []).find(
      (l) => l.id === parsed.data.rollover_lot_id
    );
    if (!rawLot) {
      return NextResponse.json(
        { message: 'Resource not found' },
        { status: 404 }
      );
    }
    if (rawLot.is_redacted) {
      return NextResponse.json(
        { message: 'Insufficient permissions for confidential instruments' },
        { status: 403 }
      );
    }
    const ctx = toLotContext(rawLot, tablesById, seriesById, from, true);
    const activeTableRow = (data.rate_tables ?? []).find(
      (t) => t.product_id === rawLot.product_id && t.status === 'active'
    );
    if (ctx && activeTableRow) {
      const activeTable = toS1RateTable(activeTableRow);
      const freshCtx: LotContext = {
        lot: {
          id: `${ctx.lot.id}:rollover`,
          quantity: ctx.lot.quantity,
          faceValue: ctx.lot.faceValue,
          purchaseDate: from,
          rateTableId: activeTable.id,
          tierIndex: tierAtPurchase(
            activeTable,
            ctx.lot.faceValue,
            ctx.lot.quantity
          ),
        },
        table: activeTable,
        coupons: [],
      };
      const cmp = compareRollover(ctx, freshCtx, planOpts);
      rollover = {
        lotId: rawLot.id,
        keep: { ...cmp.keep, value: Math.round(cmp.keep.value) },
        roll: { ...cmp.roll, value: Math.round(cmp.roll.value) },
        topUp: cmp.topUp,
        gain: Math.round(cmp.gain),
      };
    }
  }

  const totals = data.has_hidden_confidential_lots
    ? null
    : {
        bestTerminalValue: totalBestTerminal,
        sellTodayTerminalValue: totalSellTodayTerminal,
      };

  return NextResponse.json({
    from,
    horizon,
    alternativeRate: parsed.data.alternative_rate,
    hasHiddenConfidentialLots: Boolean(data.has_hidden_confidential_lots),
    totals,
    lots: lotPlans,
    cashNeed,
    rollover,
  });
}
