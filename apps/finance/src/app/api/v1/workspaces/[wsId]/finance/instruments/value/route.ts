import { readInstrumentPortfolio } from '@tuturuuu/apis/finance/instruments/portfolio-read';
import {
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
  lastSaleDate,
  rateChanges,
  saleBreakdown,
} from '@tuturuuu/finance-core/instruments';
import { resolveFinanceRouteAuthContext } from '@tuturuuu/finance-core/route-auth';
import { NextResponse } from 'next/server';
import {
  buildPayoffCurve,
  type DbPortfolioPayload,
  estimatePayoffCurveWork,
  MAX_PAYOFF_CURVE_WORK,
  portfolioCurrencies,
  toLotContext,
  toS1RateTable,
  withQuantity,
} from '../portfolio-math';
import { type PricedLot, purchaseTotals } from '../purchase-totals';
import { workspaceToday } from '../workspace-today';

type Params = { params: Promise<{ wsId: string }> };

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
  const rawOn =
    url.searchParams.get('on') ??
    (await workspaceToday(sbAdmin, normalizedWsId));
  const onParsed = IsoDateSchema.safeParse(rawOn);
  if (!onParsed.success) {
    return NextResponse.json(
      { message: 'Invalid valuation date' },
      { status: 400 }
    );
  }
  const asOf = onParsed.data;
  const lotIdFilter = url.searchParams.get('lotId');
  const rawQty = url.searchParams.get('quantity');
  let requestedQty: number | null = null;
  if (rawQty !== null) {
    if (!lotIdFilter) {
      return NextResponse.json(
        { message: 'quantity filter requires lotId' },
        { status: 400 }
      );
    }
    const parsedQty = Number(rawQty);
    if (!Number.isInteger(parsedQty) || parsedQty < 1 || parsedQty > 100_000) {
      return NextResponse.json(
        { message: 'Invalid quantity parameter' },
        { status: 400 }
      );
    }
    requestedQty = parsedQty;
  }
  const includeChanges = url.searchParams.get('changes') !== '0';
  const includeCurve = url.searchParams.get('curve') === '1';
  if (includeCurve && !lotIdFilter) {
    return NextResponse.json(
      { message: 'curve requires lotId' },
      { status: 400 }
    );
  }

  const { data, error } = await readInstrumentPortfolio<DbPortfolioPayload>(
    sbAdmin,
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

  const lots = (data.lots ?? []).filter(
    (l) => !lotIdFilter || l.id === lotIdFilter
  );
  if (lotIdFilter && lots.length === 0) {
    return NextResponse.json(
      { message: 'Resource not found' },
      { status: 404 }
    );
  }
  const currencies = portfolioCurrencies(data.products, lots);

  let totalPrincipal = 0;
  let totalTableReturn = 0;
  let totalCouponsPaid = 0;
  let totalProceeds = 0;
  let hasRedactedInSelection = Boolean(data.has_hidden_confidential_lots);
  let hasUnpriceableLots = false;

  if (requestedQty !== null && lots[0] && !lots[0].is_redacted) {
    const lotQty = lots[0].quantity;
    if (
      typeof lotQty === 'number' &&
      requestedQty !== 1 &&
      requestedQty !== lotQty
    ) {
      return NextResponse.json(
        { message: 'Requested quantity must be 1 or the full lot quantity' },
        { status: 400 }
      );
    }
  }

  const priced = new Map<string, PricedLot>();
  const valuations = lots.map((lot) => {
    if (lot.is_redacted) {
      hasRedactedInSelection = true;
      return {
        lotId: lot.id,
        isRedacted: true,
        isConfidential: lot.is_confidential,
        purchaseDate: lot.purchase_date,
        underlyingSeries: lot.underlying_series,
        quantity: null,
        tierIndex: null,
        breakdown: null,
        rateChanges: null,
        lastSaleDate: null,
        payoffCurve: null,
        error: null,
      };
    }

    const ctx = toLotContext(lot, tablesById, seriesById, asOf, false);
    if (!ctx) {
      hasUnpriceableLots = true;
      return {
        lotId: lot.id,
        isRedacted: false,
        isConfidential: lot.is_confidential,
        purchaseDate: lot.purchase_date,
        underlyingSeries: lot.underlying_series,
        quantity: lot.quantity,
        tierIndex: lot.tier_index,
        breakdown: null,
        rateChanges: null,
        lastSaleDate: null,
        payoffCurve: null,
        error: 'Rate table unavailable for lot',
      };
    }

    const quoted =
      requestedQty === null ? ctx : withQuantity(ctx, requestedQty);
    const effectiveLot = quoted.lot;

    let breakdown = null;
    let lotError: string | null = null;
    try {
      breakdown = saleBreakdown(effectiveLot, ctx.table, quoted.coupons, asOf);
      totalPrincipal += breakdown.principal;
      totalTableReturn += breakdown.tableReturn;
      totalCouponsPaid += breakdown.couponsNetted;
      totalProceeds += breakdown.proceeds;
    } catch (err) {
      hasUnpriceableLots = true;
      breakdown = null;
      lotError = err instanceof Error ? err.message : 'Unable to price lot';
    }

    let changesList = null;
    let lastDate = null;
    let curve = null;
    const curveTooLarge =
      includeCurve && estimatePayoffCurveWork(ctx) > MAX_PAYOFF_CURVE_WORK;
    try {
      changesList = includeChanges
        ? rateChanges(effectiveLot, ctx.table, asOf)
        : null;
      lastDate = lastSaleDate(effectiveLot, ctx.table);
      curve = includeCurve && !curveTooLarge ? buildPayoffCurve(quoted) : null;
    } catch {
      // keep per-lot error without failing whole response
    }
    priced.set(lot.id, { breakdown, ctx, rateChanges: changesList });

    return {
      lotId: lot.id,
      isRedacted: false,
      isConfidential: lot.is_confidential,
      purchaseDate: lot.purchase_date,
      underlyingSeries: lot.underlying_series,
      quantity: effectiveLot.quantity,
      tierIndex: effectiveLot.tierIndex,
      breakdown,
      rateChanges: changesList,
      lastSaleDate: lastDate,
      payoffCurve: curve,
      payoffCurveTooLarge: curveTooLarge,
      error: lotError,
    };
  });

  const totals =
    hasRedactedInSelection || hasUnpriceableLots || currencies.hasMixed
      ? null
      : {
          principal: totalPrincipal,
          tableReturn: totalTableReturn,
          couponsPaid: totalCouponsPaid,
          proceeds: totalProceeds,
        };

  return NextResponse.json({
    asOf,
    hasHiddenConfidentialLots: hasRedactedInSelection,
    hasUnpriceableLots,
    hasMixedCurrencies: currencies.hasMixed,
    currency: currencies.currency,
    totals,
    lots: currencies.label(valuations),
    // One lot of a purchase is not the purchase.
    purchases: lotIdFilter
      ? null
      : purchaseTotals(lots, priced, currencies.of),
  });
}
