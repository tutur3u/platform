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
  bestSaleWithReinvest,
  compareRollover,
  DEFAULT_ROLL_DAY,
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
  reinvest: z.boolean().optional(),
  roll_day: z.number().int().min(1).max(3650).optional(),
  rate_offset: z.number().min(-20).max(20).optional(),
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
  const reinvestEnabled = parsed.data.reinvest ?? false;
  const rollDay = parsed.data.roll_day ?? DEFAULT_ROLL_DAY;
  const rateOffsetBp = Math.round((parsed.data.rate_offset ?? 0) * 100);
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
  let totalBestWithReinvest = 0;
  let hasUnpriceableLots = false;

  for (const lot of data.lots ?? []) {
    if (lot.is_redacted) {
      lotPlans.push({
        lotId: lot.id,
        isRedacted: true,
        bestSale: null,
        bestWithReinvest: null,
        sellTodayTerminal: null,
      });
      continue;
    }

    const ctx = toLotContext(lot, tablesById, seriesById, from, true);
    if (!ctx) {
      hasUnpriceableLots = true;
      lotPlans.push({
        lotId: lot.id,
        isRedacted: false,
        bestSale: null,
        bestWithReinvest: null,
        error: 'Rate table unavailable for lot',
      });
      continue;
    }
    visibleContexts.push(ctx);
    const activeRow = (data.rate_tables ?? []).find(
      (t) => t.product_id === lot.product_id && t.status === 'active'
    );
    const reinvestTable =
      (activeRow ? tablesById.get(activeRow.id) : null) ?? ctx.table;

    try {
      const best = bestSale(ctx, planOpts);
      const sellToday = terminalValue(ctx, from, planOpts);
      totalBestTerminal += Math.round(best.value);
      totalSellTodayTerminal += Math.round(sellToday);

      let bestWithReinvestPayload: Record<string, unknown> | null = null;
      if (reinvestEnabled) {
        const rw = bestSaleWithReinvest(ctx, reinvestTable, planOpts, {
          rollDay,
          rateOffsetBp,
          wholeCertificates: true,
        });
        totalBestWithReinvest += Math.round(rw.withReinvest.value);
        bestWithReinvestPayload = {
          saleDate: rw.withReinvest.saleDate,
          daysHeld: rw.withReinvest.daysHeld,
          terminalValue: Math.round(rw.withReinvest.value),
          dateDeltaDays: rw.dateDeltaDays,
          valueDelta: Math.round(rw.valueDelta),
        };
      }

      lotPlans.push({
        lotId: lot.id,
        isRedacted: false,
        bestSale: {
          saleDate: best.saleDate,
          daysHeld: best.daysHeld,
          terminalValue: Math.round(best.value),
        },
        bestWithReinvest: bestWithReinvestPayload,
        sellTodayTerminal: Math.round(sellToday),
      });
    } catch (err) {
      hasUnpriceableLots = true;
      lotPlans.push({
        lotId: lot.id,
        isRedacted: false,
        bestSale: null,
        bestWithReinvest: null,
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
      const incomplete =
        Boolean(data.has_hidden_confidential_lots) || hasUnpriceableLots;
      cashNeed = {
        ...plan,
        shortfall: incomplete ? null : plan.shortfall,
        incompleteDueToConfidentialLots: Boolean(
          data.has_hidden_confidential_lots
        ),
        incompleteDueToUnpriceableLots: hasUnpriceableLots,
      };
    } catch (err) {
      return NextResponse.json(
        {
          message:
            err instanceof Error ? err.message : 'Unable to plan cash need',
        },
        { status: 400 }
      );
    }
  }

  let rollover = null;
  if (parsed.data.rollover_lot_id) {
    const targetRow = (data.lots ?? []).find(
      (l) => l.id === parsed.data.rollover_lot_id
    );
    if (!targetRow || targetRow.is_redacted) {
      return NextResponse.json(
        { message: 'Rollover lot not found' },
        { status: 404 }
      );
    }
    const targetCtx = toLotContext(
      targetRow,
      tablesById,
      seriesById,
      from,
      true
    );
    const activeTableRow = (data.rate_tables ?? []).find(
      (t) => t.product_id === targetRow.product_id && t.status === 'active'
    );
    const activeTable = activeTableRow
      ? tablesById.get(activeTableRow.id)
      : null;
    if (targetCtx && activeTable) {
      const newTier = tierAtPurchase(
        activeTable,
        targetCtx.lot.faceValue,
        targetCtx.lot.quantity
      );
      const freshCtx: LotContext = {
        lot: {
          ...targetCtx.lot,
          purchaseDate: from,
          rateTableId: activeTable.id,
          tierIndex: newTier,
        },
        table: activeTable,
        coupons: [],
      };
      const cmp = compareRollover(targetCtx, freshCtx, planOpts);
      rollover = {
        lotId: targetRow.id,
        keep: {
          saleDate: cmp.keep.saleDate,
          daysHeld: cmp.keep.daysHeld,
          value: Math.round(cmp.keep.value),
        },
        roll: {
          saleDate: cmp.roll.saleDate,
          daysHeld: cmp.roll.daysHeld,
          value: Math.round(cmp.roll.value),
        },
        topUp: cmp.topUp,
        gain: Math.round(cmp.gain),
      };
    }
  }

  return NextResponse.json({
    from,
    horizon,
    alternativeRate: parsed.data.alternative_rate,
    reinvest: reinvestEnabled,
    rollDay,
    rateOffset: parsed.data.rate_offset ?? 0,
    hasHiddenConfidentialLots: data.has_hidden_confidential_lots,
    hasUnpriceableLots,
    totals:
      data.has_hidden_confidential_lots || hasUnpriceableLots
        ? null
        : {
            bestTerminalValue: totalBestTerminal,
            sellTodayTerminalValue: totalSellTodayTerminal,
            bestWithReinvestTerminalValue: reinvestEnabled
              ? totalBestWithReinvest
              : null,
            reinvestValueDelta: reinvestEnabled
              ? totalBestWithReinvest - totalBestTerminal
              : null,
          },
    lots: lotPlans,
    cashNeed,
    rollover,
  });
}
