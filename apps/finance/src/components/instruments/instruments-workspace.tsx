'use client';

import { useQueryClient } from '@tanstack/react-query';
import { Plus } from '@tuturuuu/icons';
import { Alert, AlertDescription } from '@tuturuuu/ui/alert';
import { Button } from '@tuturuuu/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { instrumentsUrl } from './api';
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
import { OptimiserView } from './optimiser-view';
import { payoffCurveKey } from './payoff-curve';
import { ProjectionView } from './projection-view';
import { RateTablesView } from './rate-tables-view';
import type {
  InstrumentLotRow,
  PortfolioResponse,
  ProjectionResponse,
  ValuationResponse,
  WalletOption,
} from './types';
import { useCentsRefusal } from './whole-amounts';

type InstrumentTab = 'holdings' | 'lot' | 'projection' | 'optimiser' | 'rates';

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
  const [tab, setTab] = useState<InstrumentTab>('holdings');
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
  const [selectedLotId, setSelectedLotId] = useState<string | null>(
    initialPortfolio?.lots[0]?.id ?? null
  );
  const [addLotOpen, setAddLotOpen] = useState(false);
  const [productOpen, setProductOpen] = useState(false);
  const [sellLot, setSellLot] = useState<InstrumentLotRow | null>(null);
  const [couponLot, setCouponLot] = useState<InstrumentLotRow | null>(null);
  const [voidTarget, setVoidTarget] = useState<VoidTarget | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setError(null);
    void queryClient.invalidateQueries({ queryKey: payoffCurveKey(wsId) });
    try {
      const [pRes, vRes] = await Promise.all([
        fetch(instrumentsUrl(wsId, 'portfolio')),
        fetch(instrumentsUrl(wsId, 'value?changes=1')),
      ]);
      if (!pRes.ok) {
        setError(t('errors.load_failed'));
        return;
      }
      const pData = (await pRes.json()) as PortfolioResponse;
      setPortfolio(pData);
      setLoaded(true);
      if (vRes.ok) {
        const vData = (await vRes.json()) as ValuationResponse;
        setValuation(vData);
      }
      setSelectedLotId((prev) => prev ?? pData.lots[0]?.id ?? null);
    } catch {
      setError(t('errors.load_failed'));
    }
  }, [wsId, t, queryClient]);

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

  // Only held lots are priced, so a sold or void lot has no valuation. Another
  // lot's figures must never stand in for it.
  const selectedLot =
    portfolio.lots.find((l) => l.id === selectedLotId) ?? portfolio.lots[0];
  const selectedValuation =
    valuation?.lots.find((v) => v.lotId === selectedLot?.id) ?? null;

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-bold text-2xl tracking-tight">{t('title')}</h1>
          <p className="text-muted-foreground text-sm">{t('subtitle')}</p>
        </div>
        {canManage && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setProductOpen(true)}>
              {t('actions.manage_products')}
            </Button>
            <Button onClick={() => setAddLotOpen(true)}>
              <Plus className="mr-1.5 h-4 w-4" />
              {t('actions.add_lot')}
            </Button>
          </div>
        )}
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <Tabs value={tab} onValueChange={(val) => setTab(val as InstrumentTab)}>
        <TabsList>
          <TabsTrigger value="holdings">{t('tabs.holdings')}</TabsTrigger>
          <TabsTrigger value="lot">{t('tabs.lot_detail')}</TabsTrigger>
          <TabsTrigger value="projection">{t('tabs.projection')}</TabsTrigger>
          <TabsTrigger value="optimiser">{t('tabs.optimiser')}</TabsTrigger>
          <TabsTrigger value="rates">{t('tabs.rate_tables')}</TabsTrigger>
        </TabsList>

        <TabsContent value="holdings" className="mt-4">
          <HoldingsView
            portfolio={portfolio}
            valuation={valuation}
            currency={currency}
            canManage={canManage}
            onSelectLot={(id) => {
              setSelectedLotId(id);
              setTab('lot');
            }}
            onOpenSell={(lot) => setSellLot(lot)}
            onOpenCoupon={(lot) => setCouponLot(lot)}
            onResolveCouponReview={handleResolveCouponReview}
          />
        </TabsContent>

        <TabsContent value="lot" className="mt-4">
          <LotDetailView
            wsId={wsId}
            lots={portfolio.lots}
            selectedLotId={selectedLotId}
            onSelectLot={setSelectedLotId}
            valuation={selectedValuation}
            currency={
              selectedLot
                ? lotCurrency(selectedLot, portfolio.products, currency)
                : currency
            }
            canManage={canManage}
            onVoid={setVoidTarget}
          />
        </TabsContent>

        <TabsContent value="projection" className="mt-4">
          <ProjectionView
            wsId={wsId}
            currency={currency}
            initialProjection={initialProjection}
          />
        </TabsContent>

        <TabsContent value="optimiser" className="mt-4">
          <OptimiserView
            wsId={wsId}
            lots={portfolio.lots}
            currency={currency}
          />
        </TabsContent>

        <TabsContent value="rates" className="mt-4">
          <RateTablesView
            wsId={wsId}
            products={portfolio.products}
            rateTables={portfolio.rate_tables}
            series={portfolio.series}
            canManage={canManage}
            onChanged={refresh}
          />
        </TabsContent>
      </Tabs>

      <ProductDialog
        open={productOpen}
        onOpenChange={setProductOpen}
        wsId={wsId}
        currency={currency}
        products={portfolio.products}
        wallets={wallets}
        onSaved={refresh}
      />

      <AddLotDialog
        open={addLotOpen}
        onOpenChange={setAddLotOpen}
        wsId={wsId}
        products={portfolio.products}
        onAddProduct={
          loaded && portfolio.products.length === 0
            ? () => {
                setAddLotOpen(false);
                setProductOpen(true);
              }
            : undefined
        }
        series={portfolio.series}
        rateTables={portfolio.rate_tables}
        wallets={wallets}
        canCreateConfidential={canCreateConfidential}
        onCreated={refresh}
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
