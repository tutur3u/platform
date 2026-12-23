import {
  callPrivateInstrumentRpc,
  hasAtMostTwoDecimals,
  instrumentsDisabledResponse,
  isFinanceInstrumentsEnabled,
  IsoDateSchema,
  mapInstrumentRpcError,
} from '@tuturuuu/apis/finance/instruments/shared';
import {
  type FinanceRouteAuthContext,
  getFinanceRouteContext,
  hasAnyFinancePermission,
  missingFinancePermissionResponse,
} from '@tuturuuu/apis/finance/request-access';
import {
  addDays,
  buildLotReturnSeries,
  buildReturnVsCouponsSeries,
  DEFAULT_HORIZON_YEARS,
  DEFAULT_INFLATION_BP,
  DEFAULT_ROLL_DAY,
  estimateProjectionWork,
  lastBandDay,
  MAX_PROJECTION_WORK,
  prevWeekday,
  type ProjectionLotInput,
  rateChanges,
  saleBreakdown,
  simulateFourScenarios,
} from '@tuturuuu/finance-core/instruments';
import { resolveFinanceRouteAuthContext } from '@tuturuuu/finance-core/route-auth';
import { NextResponse } from 'next/server';
import {
  type DbPortfolioPayload,
  portfolioCurrencies,
  productTableOn,
  toLotContext,
  toS1RateTable,
} from '../portfolio-math';
import { workspaceToday } from '../workspace-today';

type Params = { params: Promise<{ wsId: string }> };

function parseBoundedNumber(
  raw: string | null,
  fallback: number,
  min: number,
  max: number,
  integer = false
): number | null {
  if (raw === null || raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  // Whole years or days, or rates in whole hundredths of a percent.
  if (integer ? !Number.isInteger(n) : !hasAtMostTwoDecimals(n)) return null;
  return n;
}

export async function GET(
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

  const url = new URL(request.url);
  const asOfRaw =
    url.searchParams.get('asOf') ??
    (await workspaceToday(sbAdmin, normalizedWsId));
  const parsedAsOf = IsoDateSchema.safeParse(asOfRaw);
  if (!parsedAsOf.success) {
    return NextResponse.json(
      { message: 'Invalid asOf date (expected YYYY-MM-DD)' },
      { status: 400 }
    );
  }
  const asOf = parsedAsOf.data;

  const reinvest = url.searchParams.get('reinvest') !== '0';
  const rollDay = parseBoundedNumber(
    url.searchParams.get('rollDay'),
    DEFAULT_ROLL_DAY,
    1,
    3650,
    true
  );
  const rateOffsetPct = parseBoundedNumber(
    url.searchParams.get('rateOffset'),
    0,
    -20,
    20
  );
  const inflationPct = parseBoundedNumber(
    url.searchParams.get('inflation'),
    DEFAULT_INFLATION_BP / 100,
    0,
    50
  );
  const horizonYears = parseBoundedNumber(
    url.searchParams.get('horizonYears'),
    DEFAULT_HORIZON_YEARS,
    1,
    50,
    true
  );
  const altRatePct = parseBoundedNumber(
    url.searchParams.get('alternativeRate'),
    0,
    0,
    50
  );

  if (
    rollDay === null ||
    rateOffsetPct === null ||
    inflationPct === null ||
    horizonYears === null ||
    altRatePct === null
  ) {
    return NextResponse.json(
      { message: 'Invalid projection query parameters' },
      { status: 400 }
    );
  }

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
  const currencies = portfolioCurrencies(data.products, data.lots ?? []);

  const projInputs: ProjectionLotInput[] = [];
  const lotRows: Array<Record<string, unknown>> = [];
  let totalPrincipal = 0;
  let totalReturn = 0;
  let totalCoupons = 0;
  let totalProceeds = 0;
  let totalPlannedReturn = 0;
  let hasUnpriceableLots = false;
  let earliestNextChange: {
    lotId: string;
    date: string;
    rateBefore: number;
    rateAfter: number;
    kind: 'rise' | 'drop';
  } | null = null;
  let fallbackReinvestTable: ReturnType<typeof toS1RateTable> | null = null;

  for (const lot of data.lots ?? []) {
    if (lot.is_redacted) {
      lotRows.push({
        lotId: lot.id,
        isRedacted: true,
        isConfidential: lot.is_confidential,
        purchaseDate: lot.purchase_date,
        quantity: null,
        tierIndex: null,
        daysHeld: null,
        rateNow: null,
        returnToDate: null,
        nextRateChange: null,
        planSaleDate: null,
        planRate: null,
        planReturn: null,
        error: null,
      });
      continue;
    }

    const ctx = toLotContext(lot, tablesById, seriesById, asOf, false);
    if (!ctx) {
      hasUnpriceableLots = true;
      lotRows.push({
        lotId: lot.id,
        isRedacted: false,
        isConfidential: lot.is_confidential,
        purchaseDate: lot.purchase_date,
        quantity: lot.quantity,
        tierIndex: lot.tier_index,
        daysHeld: null,
        rateNow: null,
        returnToDate: null,
        nextRateChange: null,
        planSaleDate: null,
        planRate: null,
        planReturn: null,
        error: 'Rate table unavailable for lot',
      });
      continue;
    }

    const lotReinvestTable =
      productTableOn(
        data.rate_tables ?? [],
        tablesById,
        lot.product_id,
        asOf
      ) ?? ctx.table;
    if (!fallbackReinvestTable) fallbackReinvestTable = lotReinvestTable;

    try {
      const maxDay = lastBandDay(ctx.table);
      const preferredPlanDay = Math.min(389, maxDay);
      const defaultPlanDate = prevWeekday(
        addDays(ctx.lot.purchaseDate, preferredPlanDay)
      );
      const planSaleDate = defaultPlanDate >= asOf ? defaultPlanDate : asOf;

      const todayBreakdown = saleBreakdown(
        ctx.lot,
        ctx.table,
        ctx.coupons,
        asOf
      );
      const planBreakdown = saleBreakdown(
        ctx.lot,
        ctx.table,
        ctx.coupons,
        planSaleDate
      );
      const changes = rateChanges(ctx.lot, ctx.table, asOf);
      const nextChange = changes[0] ?? null;
      if (
        nextChange &&
        (!earliestNextChange || nextChange.date < earliestNextChange.date)
      ) {
        earliestNextChange = {
          lotId: lot.id,
          date: nextChange.date,
          rateBefore: nextChange.rateBefore,
          rateAfter: nextChange.rateAfter,
          kind: nextChange.kind,
        };
      }

      totalPrincipal += todayBreakdown.principal;
      totalReturn += todayBreakdown.tableReturn;
      totalCoupons += todayBreakdown.couponsNetted;
      totalProceeds += todayBreakdown.proceeds;
      totalPlannedReturn += planBreakdown.tableReturn;

      projInputs.push({
        lot: ctx.lot,
        table: ctx.table,
        coupons: ctx.coupons,
        planSaleDate,
        reinvestTable: lotReinvestTable,
        reinvestFaceValue: ctx.lot.faceValue,
      });

      lotRows.push({
        lotId: lot.id,
        isRedacted: false,
        isConfidential: lot.is_confidential,
        purchaseDate: lot.purchase_date,
        quantity: ctx.lot.quantity,
        tierIndex: ctx.lot.tierIndex,
        daysHeld: todayBreakdown.daysHeld,
        rateNow: todayBreakdown.rate,
        returnToDate: todayBreakdown.tableReturn,
        nextRateChange: nextChange
          ? {
              day: nextChange.day,
              date: nextChange.date,
              kind: nextChange.kind,
              rateBefore: nextChange.rateBefore,
              rateAfter: nextChange.rateAfter,
            }
          : null,
        planSaleDate,
        planRate: planBreakdown.rate,
        planReturn: planBreakdown.tableReturn,
        error: null,
      });
    } catch (err) {
      hasUnpriceableLots = true;
      lotRows.push({
        lotId: lot.id,
        isRedacted: false,
        isConfidential: lot.is_confidential,
        purchaseDate: lot.purchase_date,
        quantity: ctx.lot.quantity,
        tierIndex: ctx.lot.tierIndex,
        daysHeld: null,
        rateNow: null,
        returnToDate: null,
        nextRateChange: null,
        planSaleDate: null,
        planRate: null,
        planReturn: null,
        error: err instanceof Error ? err.message : 'Unable to price lot',
      });
    }
  }

  const reinvestTable = fallbackReinvestTable;
  const hideAggregates =
    Boolean(data.has_hidden_confidential_lots) ||
    hasUnpriceableLots ||
    currencies.hasMixed;

  let lotReturnSeries = null;
  let returnVsCoupons = null;
  let scenarios = null;
  let chartsUnavailable: 'too_large' | 'uncomputable' | null = null;

  if (!hideAggregates && projInputs.length > 0 && reinvestTable) {
    const safeRollDay = Math.min(rollDay, lastBandDay(reinvestTable));
    const work = estimateProjectionWork(projInputs, {
      today: asOf,
      horizonYears,
      rollDay: safeRollDay,
      reinvestTable,
    });
    if (work > MAX_PROJECTION_WORK) {
      chartsUnavailable = 'too_large';
    } else {
      try {
        const series = buildLotReturnSeries(projInputs, asOf);
        const versusCoupons = buildReturnVsCouponsSeries(
          projInputs,
          asOf,
          series
        );
        scenarios = simulateFourScenarios(projInputs, {
          today: asOf,
          reinvestTable,
          horizonYears,
          rollDay: safeRollDay,
          baseRateOffsetBp: Math.round(rateOffsetPct * 100),
          wholeCertificates: true,
          alternativeRateBp: Math.round(altRatePct * 100),
          inflationBp: Math.round(inflationPct * 100),
        });
        lotReturnSeries = series;
        returnVsCoupons = versusCoupons;
      } catch (err) {
        // A table that prices no reinvested amount, or amounts past what can
        // be added exactly. The tiles and the lots are still right.
        if (!(err instanceof RangeError)) throw err;
        chartsUnavailable = 'uncomputable';
      }
    }
  }

  return NextResponse.json({
    asOf,
    settings: {
      reinvest,
      rollDay,
      rateOffset: rateOffsetPct,
      inflation: inflationPct,
      horizonYears,
      alternativeRate: altRatePct,
      wholeCertificates: true,
    },
    hasHiddenConfidentialLots: Boolean(data.has_hidden_confidential_lots),
    hasUnpriceableLots,
    hasMixedCurrencies: currencies.hasMixed,
    currency: currencies.currency,
    tiles: hideAggregates
      ? null
      : {
          principal: totalPrincipal,
          returnToDate: totalReturn,
          couponsPaid: totalCoupons,
          saleValueToday: totalProceeds,
          plannedReturn: totalPlannedReturn,
          nextRateChange: earliestNextChange,
        },
    lots: currencies.label(lotRows),
    chartsUnavailable,
    lotReturnSeries,
    returnVsCoupons,
    scenarios,
  });
}
