'use client';

import { useQueryClient } from '@tanstack/react-query';
import { todayIn } from '@tuturuuu/finance-core/instruments';
import { CircleAlert, Plus, RefreshCw } from '@tuturuuu/icons';
import { Alert, AlertDescription } from '@tuturuuu/ui/alert';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Card } from '@tuturuuu/ui/card';
import { Empty } from '@tuturuuu/ui/empty';
import { FinancePageHeader } from '@tuturuuu/ui/finance/shared/finance-page';
import { LoadingRegion, Skeleton } from '@tuturuuu/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { useTranslations } from 'next-intl';
import { parseAsString, parseAsStringLiteral, useQueryState } from 'nuqs';
import { useCallback, useEffect, useRef, useState } from 'react';
import { instrumentsUrl } from './api';
import { FirstCertificate } from './first-certificate';
import { FirstRatesDialog } from './first-rates-dialog';
import { lotCurrency } from './format';
import { HoldingsView } from './holdings-view';
import {
  AddLotDialog,
  ProductDialog,
  RecordCouponDialog,
  SellLotDialog,
  VoidRecordDialog,
  type VoidTarget,
} from './instrument-dialogs';
import { LotDetailView } from './lot-detail-view';
import type { FiguresState } from './overview-totals';
import { payoffCurveKey } from './payoff-curve';
import { PlanView } from './plan-view';
import { RatesView } from './rates-view';
import type {
  InstrumentLotRow,
  PortfolioResponse,
  ProjectionResponse,
  ValuationResponse,
  WalletOption,
} from './types';
import { useCentsRefusal } from './whole-amounts';

const PLACES = ['overview', 'plan', 'rates'] as const;

interface InstrumentsWorkspaceProps {
  wsId: string;
  currency: string;
  canManage: boolean;
  canCreateConfidential: boolean;
  initialPortfolio?: PortfolioResponse;
  initialValuation?: ValuationResponse | null;
  initialProjection?: ProjectionResponse | null;
  wallets?: WalletOption[];
}

async function readJson<T>(reply: Promise<Response>): Promise<T> {
  const res = await reply;
  if (!res.ok) throw new Error('Certificates could not be read');
  return (await res.json()) as T;
}

export function InstrumentsWorkspace({
  wsId,
  currency,
  canManage,
  canCreateConfidential,
  initialPortfolio,
  initialValuation = null,
  initialProjection = null,
  wallets = [],
}: InstrumentsWorkspaceProps) {
  const t = useTranslations('finance-instruments');
  const centsRefusal = useCentsRefusal();
  const queryClient = useQueryClient();
  // Both live in the address, so Back on a phone leaves the opened certificate
  // and not the page.
  const [place, setPlace] = useQueryState(
    'view',
    parseAsStringLiteral(PLACES)
      .withDefault('overview')
      .withOptions({ history: 'push' })
  );
  const [openLotId, setOpenLotId] = useQueryState(
    'certificate',
    parseAsString.withOptions({ history: 'push' })
  );
  const [portfolio, setPortfolio] = useState<PortfolioResponse>(
    initialPortfolio ?? {
      products: [],
      series: [],
      rate_tables: [],
      lots: [],
      can_view_confidential: false,
      has_hidden_confidential_lots: false,
    }
  );
  const [loaded, setLoaded] = useState(Boolean(initialPortfolio));
  const [valuation, setValuation] = useState<ValuationResponse | null>(
    initialValuation
  );
  const [figures, setFigures] = useState<FiguresState>(
    initialValuation ? 'ready' : initialPortfolio ? 'failed' : 'loading'
  );
  const [addLotOpen, setAddLotOpen] = useState(false);
  const [productOpen, setProductOpen] = useState(false);
  const [firstRates, setFirstRates] = useState<{
    isOpen: boolean;
    productId: string | null;
    thenAddLot: boolean;
  }>({ isOpen: false, productId: null, thenAddLot: false });
  const [sellLot, setSellLot] = useState<InstrumentLotRow | null>(null);
  const [couponLot, setCouponLot] = useState<InstrumentLotRow | null>(null);
  const [voidTarget, setVoidTarget] = useState<VoidTarget | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setError(null);
    void queryClient.invalidateQueries({ queryKey: payoffCurveKey(wsId) });
    const [portfolioReply, valuationReply] = await Promise.allSettled([
      readJson<PortfolioResponse>(fetch(instrumentsUrl(wsId, 'portfolio'))),
      readJson<ValuationResponse>(
        fetch(instrumentsUrl(wsId, 'value?changes=1'))
      ),
    ]);
    if (portfolioReply.status === 'rejected') {
      setError(t('errors.load_failed'));
      setFigures((state) => (state === 'loading' ? 'failed' : state));
      return;
    }
    setPortfolio(portfolioReply.value);
    setLoaded(true);
    // Older figures must not stand beside a list that has changed since.
    const priced = valuationReply.status === 'fulfilled';
    setValuation(priced ? valuationReply.value : null);
    setFigures(priced ? 'ready' : 'failed');
  }, [wsId, t, queryClient]);

  const retry = () => {
    setFigures('loading');
    void refresh();
  };

  useEffect(() => {
    if (!initialPortfolio) {
      void refresh();
    }
  }, [initialPortfolio, refresh]);

  async function handleResolveCouponReview(
    lotId: string,
    couponId: string,
    decision: 'confirm_received' | 'dismiss'
  ) {
    const res = await fetch(instrumentsUrl(wsId, `lots/${lotId}/coupons`), {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ coupon_id: couponId, decision }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      setError(centsRefusal(body) ?? t('errors.action_failed'));
      return;
    }
    await refresh();
  }

  const openLot = portfolio.lots.find((l) => l.id === openLotId) ?? null;
  const shownLotId = openLot?.id ?? null;

  // Closing a certificate puts the reader back on the row it was opened from.
  const lastOpenLotId = useRef<string | null>(null);
  useEffect(() => {
    const closed = shownLotId === null ? lastOpenLotId.current : null;
    lastOpenLotId.current = shownLotId;
    if (closed) {
      [...document.querySelectorAll<HTMLElement>('[data-lot-id]')]
        .find((row) => row.dataset.lotId === closed)
        ?.focus();
    }
  }, [shownLotId]);

  const isEmpty = loaded && portfolio.lots.length === 0;
  const hasProducts = portfolio.products.length > 0;

  /** The form for a product's first rates, and after it the certificate. */
  function openFirstRates(productId: string, thenAddLot: boolean) {
    setAddLotOpen(false);
    setFirstRates({ isOpen: true, productId, thenAddLot });
  }

  /** The step still missing before a certificate can be saved. */
  function start() {
    const [first] = portfolio.products;
    if (!first) setProductOpen(true);
    else if (portfolio.rate_tables.length > 0) setAddLotOpen(true);
    else openFirstRates(first.id, true);
  }

  const addButton = (
    <Button onClick={() => setAddLotOpen(true)}>
      <Plus />
      {t('actions.add_lot')}
    </Button>
  );

  // Only held lots are priced, so a sold or void lot has no valuation. Another
  // lot's figures must never stand in for it.
  const detail = openLot && (
    <LotDetailView
      asOf={valuation?.asOf ?? null}
      canManage={canManage}
      currency={lotCurrency(openLot, portfolio.products, currency)}
      figures={figures}
      lot={openLot}
      onClose={() => void setOpenLotId(null)}
      onOpenCoupon={setCouponLot}
      onOpenSell={setSellLot}
      onVoid={setVoidTarget}
      portfolio={portfolio}
      valuation={
        valuation?.lots.find((item) => item.lotId === openLot.id) ?? null
      }
      wsId={wsId}
    />
  );

  function overview() {
    if (!loaded) {
      return error ? (
        <Card>
          <Empty
            announce
            icon={CircleAlert}
            headingLevel={2}
            title={error}
            description={t('states.load_failed_description')}
            action={
              <Button variant="outline" onClick={retry}>
                <RefreshCw />
                {t('states.retry')}
              </Button>
            }
          />
        </Card>
      ) : (
        <LoadingRegion srLabel={t('states.loading')}>
          <div className="space-y-5">
            <Skeleton className="h-52 w-full" />
            <Skeleton className="h-80 w-full" />
          </div>
        </LoadingRegion>
      );
    }
    if (isEmpty) {
      return <FirstCertificate canManage={canManage} onStart={start} />;
    }
    return (
      <HoldingsView
        canManage={canManage}
        currency={currency}
        detail={detail}
        figures={figures}
        onResolveCouponReview={handleResolveCouponReview}
        onRetry={retry}
        onSelectLot={(lotId) => void setOpenLotId(lotId)}
        portfolio={portfolio}
        selectedLotId={shownLotId}
        valuation={valuation}
      />
    );
  }

  return (
    <div className="space-y-5">
      {/* On a phone the opened certificate takes the place of the header. */}
      {detail && place === 'overview' && (
        <h1 className="sr-only lg:hidden">{t('title')}</h1>
      )}
      <Tabs
        value={place}
        onValueChange={(next) => {
          const chosen = PLACES.find((item) => item === next);
          if (!chosen) return;
          void setPlace(chosen);
          void setOpenLotId(null);
        }}
      >
        <div className="flex flex-col gap-5">
          <FinancePageHeader
            className={
              detail && place === 'overview' ? 'max-lg:hidden' : undefined
            }
            title={t('title')}
            actions={
              canManage
                ? !isEmpty && addButton
                : loaded && (
                    <Badge variant="secondary" className="max-sm:flex-none!">
                      {t('states.view_only')}
                    </Badge>
                  )
            }
            toolbar={
              (!isEmpty || hasProducts) && (
                <TabsList className="grid w-full grid-cols-3 sm:w-96">
                  <TabsTrigger value="overview">
                    {t('tabs.overview')}
                  </TabsTrigger>
                  <TabsTrigger value="plan">{t('tabs.plan')}</TabsTrigger>
                  <TabsTrigger value="rates">{t('tabs.rates')}</TabsTrigger>
                </TabsList>
              )
            }
          />

          {error && loaded && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          <TabsContent value="overview">{overview()}</TabsContent>
          <TabsContent value="plan">
            {loaded && !isEmpty ? (
              <PlanView
                currency={currency}
                initialProjection={initialProjection}
                lots={portfolio.lots}
                products={portfolio.products}
                wsId={wsId}
              />
            ) : (
              overview()
            )}
          </TabsContent>
          <TabsContent value="rates">
            {loaded ? (
              <RatesView
                canManage={canManage}
                onAddProduct={() => setProductOpen(true)}
                onAddRates={(productId) => openFirstRates(productId, isEmpty)}
                onChanged={refresh}
                portfolio={portfolio}
                today={valuation?.asOf ?? todayIn()}
                valuation={valuation}
                wsId={wsId}
              />
            ) : (
              overview()
            )}
          </TabsContent>
        </div>
      </Tabs>

      <ProductDialog
        open={productOpen}
        onOpenChange={setProductOpen}
        wsId={wsId}
        currency={currency}
        products={portfolio.products}
        wallets={wallets}
        onCreated={(productId) => openFirstRates(productId, isEmpty)}
        onSaved={refresh}
      />

      <FirstRatesDialog
        onDone={() => {
          if (firstRates.thenAddLot) setAddLotOpen(true);
        }}
        onOpenChange={(open) => {
          if (!open) setFirstRates((state) => ({ ...state, isOpen: false }));
        }}
        onSaved={refresh}
        product={
          (firstRates.isOpen &&
            portfolio.products.find(({ id }) => id === firstRates.productId)) ||
          null
        }
        wsId={wsId}
      />

      <AddLotDialog
        open={addLotOpen}
        onOpenChange={setAddLotOpen}
        wsId={wsId}
        products={portfolio.products}
        series={portfolio.series}
        rateTables={portfolio.rate_tables}
        wallets={wallets}
        canCreateConfidential={canCreateConfidential}
        onAddRates={(productId) => openFirstRates(productId, true)}
        onCreated={refresh}
        startWith={firstRates.productId}
      />

      <SellLotDialog
        lot={sellLot}
        onOpenChange={(open) => {
          if (!open) setSellLot(null);
        }}
        wsId={wsId}
        products={portfolio.products}
        wallets={wallets}
        onSold={refresh}
      />

      <RecordCouponDialog
        lot={couponLot}
        onOpenChange={(open) => {
          if (!open) setCouponLot(null);
        }}
        wsId={wsId}
        products={portfolio.products}
        wallets={wallets}
        onRecorded={refresh}
      />

      <VoidRecordDialog
        target={voidTarget}
        onOpenChange={(open) => {
          if (!open) setVoidTarget(null);
        }}
        wsId={wsId}
        onVoided={refresh}
      />
    </div>
  );
}
