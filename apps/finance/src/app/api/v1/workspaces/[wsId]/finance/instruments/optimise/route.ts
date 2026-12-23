import {
  AnnualRateSchema,
  callPrivateInstrumentRpc,
  hasAtMostTwoDecimals,
  instrumentsDisabledResponse,
  isFinanceInstrumentsEnabled,
  IsoDateSchema,
  mapInstrumentRpcError,
  PositiveMoneySchema,
  RATE_DECIMALS_MESSAGE,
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
  estimateOptimiserWork,
  type LotContext,
  MAX_OPTIMISER_WORK,
  optimiserBoundsIssue,
  planCashNeed,
  type RateTable,
  terminalValue,
  tierAtPurchase,
} from '@tuturuuu/finance-core/instruments';
import { resolveFinanceRouteAuthContext } from '@tuturuuu/finance-core/route-auth';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  type DbPortfolioPayload,
  portfolioCurrencies,
  productTableOn,
  toLotContext,
  toS1RateTable,
} from '../portfolio-math';
import { workspaceToday } from '../workspace-today';

type Params = { params: Promise<{ wsId: string }> };

const OptimiseBodySchema = z.object({
  from: IsoDateSchema.optional(),
  horizon: IsoDateSchema,
  alternative_rate: AnnualRateSchema,
  reinvest: z.boolean().optional(),
  roll_day: z.number().int().min(1).max(3650).optional(),
  rate_offset: z
    .number()
    .min(-20)
    .max(20)
    .refine(hasAtMostTwoDecimals, RATE_DECIMALS_MESSAGE)
    .optional(),
  cash_need: z
    .object({
      amount: PositiveMoneySchema,
      date: IsoDateSchema,
    })
    .optional(),
  rollover_lot_id: z.guid().optional(),
});

/** The lot as held, and the same certificates bought at face value on `from`. */
function rolloverContexts(
  current: LotContext,
  activeTable: RateTable,
  from: string
): { current: LotContext; fresh: LotContext } {
  return {
    current,
    fresh: {
      lot: {
        ...current.lot,
        pricePerCertificate: undefined,
        purchaseDate: from,
        rateTableId: activeTable.id,
        tierIndex: tierAtPurchase(
          activeTable,
          current.lot.faceValue,
          current.lot.quantity
        ),
      },
      table: activeTable,
      coupons: [],
    },
  };
}

function rolloverMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Unable to compare a rollover';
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

  const from =
    parsed.data.from ?? (await workspaceToday(sbAdmin, normalizedWsId));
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
  const boundsIssue = optimiserBoundsIssue(
    { from, horizon },
    reinvestEnabled ? rollDay : null
  );
  if (boundsIssue) {
    return NextResponse.json({ message: boundsIssue }, { status: 400 });
  }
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

  const lotRows = data.lots ?? [];
  const currencies = portfolioCurrencies(data.products, lotRows);
  const activeTableFor = (productId: string) =>
    productTableOn(data.rate_tables ?? [], tablesById, productId, from);
  const contextsById = new Map<string, LotContext>();
  let work = 0;
  for (const lot of lotRows) {
    const ctx = toLotContext(lot, tablesById, seriesById, from, true);
    if (!ctx) continue;
    contextsById.set(lot.id, ctx);
    const scanWork = estimateOptimiserWork(ctx, planOpts);
    work += reinvestEnabled
      ? estimateOptimiserWork(ctx, planOpts, {
          table: activeTableFor(lot.product_id) ?? ctx.table,
          rollDay,
        })
      : scanWork;
    if (parsed.data.cash_need) work += scanWork;
  }
  const rolloverRow = lotRows.find((l) => l.id === parsed.data.rollover_lot_id);
  const rolloverLot = rolloverRow && contextsById.get(rolloverRow.id);
  const rolloverTable = rolloverRow && activeTableFor(rolloverRow.product_id);
  let rollover: ReturnType<typeof rolloverContexts> | null = null;
  let rolloverError: string | null = null;
  if (rolloverLot && rolloverTable) {
    try {
      rollover = rolloverContexts(rolloverLot, rolloverTable, from);
    } catch (err) {
      rolloverError = rolloverMessage(err);
    }
  } else if (rolloverRow) {
    rolloverError = 'Rate table unavailable for lot';
  }
  if (rollover) {
    work +=
      estimateOptimiserWork(rollover.current, planOpts) +
      estimateOptimiserWork(rollover.fresh, planOpts);
  }
  if (work > MAX_OPTIMISER_WORK) {
    return NextResponse.json(
      {
        message:
          'This plan is too large to calculate; choose a closer horizon or a longer roll day',
      },
      { status: 400 }
    );
  }

  const visibleContexts: LotContext[] = [];
  const lotPlans: Array<Record<string, unknown>> = [];
  let totalBestTerminal = 0;
  let totalSellTodayTerminal = 0;
  let totalBestWithReinvest = 0;
  let hasUnpriceableLots = false;

  for (const lot of lotRows) {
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

    const ctx = contextsById.get(lot.id);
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
    const reinvestTable = activeTableFor(lot.product_id) ?? ctx.table;

    try {
      const rw = reinvestEnabled
        ? bestSaleWithReinvest(ctx, reinvestTable, planOpts, {
            rollDay,
            rateOffsetBp,
            wholeCertificates: true,
          })
        : null;
      const best = rw?.baseline ?? bestSale(ctx, planOpts);
      const sellToday = terminalValue(ctx, from, planOpts);
      totalBestTerminal += Math.round(best.value);
      totalSellTodayTerminal += Math.round(sellToday);

      let bestWithReinvestPayload: Record<string, unknown> | null = null;
      if (rw) {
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

  // One amount of cash cannot be raised from sales in different currencies.
  let cashNeed = null;
  if (parsed.data.cash_need && !currencies.hasMixed) {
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

  let rolloverPlan = null;
  if (parsed.data.rollover_lot_id) {
    if (!rolloverRow || rolloverRow.is_redacted) {
      return NextResponse.json(
        { message: 'Rollover lot not found' },
        { status: 404 }
      );
    }
    if (rollover) {
      try {
        const cmp = compareRollover(rollover.current, rollover.fresh, planOpts);
        rolloverPlan = {
          lotId: rolloverRow.id,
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
      } catch (err) {
        rolloverError = rolloverMessage(err);
      }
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
    hasMixedCurrencies: currencies.hasMixed,
    currency: currencies.currency,
    totals:
      data.has_hidden_confidential_lots ||
      hasUnpriceableLots ||
      currencies.hasMixed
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
    lots: currencies.label(lotPlans),
    cashNeed,
    rollover: rolloverPlan,
    rolloverError,
  });
}
