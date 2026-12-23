'use client';

import { Landmark, Pencil, Plus } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Card } from '@tuturuuu/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Empty } from '@tuturuuu/ui/empty';
import { FinancePanel } from '@tuturuuu/ui/finance/shared/finance-page';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@tuturuuu/ui/table';
import { useState } from 'react';
import { tableInForce } from './rate-table-state';
import { RateTablesView } from './rate-tables-view';
import type {
  InstrumentProduct,
  InstrumentRateTable,
  PortfolioResponse,
  ValuationResponse,
} from './types';
import { useInstrumentFormat } from './use-instrument-format';

/** Held certificates in each cell of a table, by band and tier. */
function heldByCell(
  portfolio: PortfolioResponse,
  valuation: ValuationResponse | null,
  table: InstrumentRateTable
) {
  const counts = new Map<string, number>();
  for (const lot of portfolio.lots) {
    if (lot.status !== 'holding' || lot.rate_table_id !== table.id) continue;
    const band = valuation?.lots.find((item) => item.lotId === lot.id)
      ?.breakdown?.bandIndex;
    if (band === undefined || lot.quantity === null) continue;
    const key = `${band}:${lot.tier_index}`;
    counts.set(key, (counts.get(key) ?? 0) + lot.quantity);
  }
  return counts;
}

export function RatesView({
  canManage,
  onAddProduct,
  onChanged,
  portfolio,
  today,
  valuation,
  wsId,
}: {
  canManage: boolean;
  onAddProduct: () => void;
  onChanged: () => Promise<void>;
  portfolio: PortfolioResponse;
  today: string;
  valuation: ValuationResponse | null;
  wsId: string;
}) {
  const { bankName, t } = useInstrumentFormat();
  const [editing, setEditing] = useState<string | null>(null);
  const edited = portfolio.products.find((p) => p.id === editing) ?? null;
  const addProduct = canManage && (
    <Button variant="outline" onClick={onAddProduct}>
      <Plus />
      {t('actions.manage_products')}
    </Button>
  );

  if (portfolio.products.length === 0) {
    return (
      <Card>
        <Empty
          icon={Landmark}
          headingLevel={2}
          title={t('rates.empty_title')}
          description={t('rates.empty_description')}
          action={addProduct}
        />
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      <div className="grid items-start gap-5 lg:grid-cols-2">
        {portfolio.products.map((product) => (
          <ProductRates
            key={product.id}
            canManage={canManage}
            onEdit={() => setEditing(product.id)}
            portfolio={portfolio}
            product={product}
            today={today}
            valuation={valuation}
          />
        ))}
      </div>
      {addProduct}
      <Dialog
        open={edited !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-5xl">
          <DialogHeader>
            <DialogTitle>
              {t('rates.edit_title', { bank: bankName(edited) })}
            </DialogTitle>
            <DialogDescription>
              {t('rate_tables.versions_sub')}
            </DialogDescription>
          </DialogHeader>
          {edited && (
            <RateTablesView
              canManage={canManage}
              onChanged={onChanged}
              products={[edited]}
              rateTables={portfolio.rate_tables.filter(
                (table) => table.product_id === edited.id
              )}
              series={portfolio.series.filter(
                (item) => item.product_id === edited.id
              )}
              today={today}
              wsId={wsId}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function ProductRates({
  canManage,
  onEdit,
  portfolio,
  product,
  today,
  valuation,
}: {
  canManage: boolean;
  onEdit: () => void;
  portfolio: PortfolioResponse;
  product: InstrumentProduct;
  today: string;
  valuation: ValuationResponse | null;
}) {
  const { bankName, day, rate, t, tierName } = useInstrumentFormat();
  const versions = portfolio.rate_tables.filter(
    (table) => table.product_id === product.id
  );
  const table = tableInForce(versions, today);
  const held = table ? heldByCell(portfolio, valuation, table) : null;
  const interestDates = [
    ...new Set(
      portfolio.series
        .filter((item) => item.product_id === product.id)
        .flatMap((item) => item.coupon_dates.map((date) => date.pay_date))
        .filter((date) => date >= today)
    ),
  ].sort();
  const others = versions.filter((item) => item !== table);

  return (
    <FinancePanel
      title={bankName(product)}
      actions={
        canManage && (
          <Button variant="outline" size="sm" onClick={onEdit}>
            <Pencil />
            {t('rates.edit')}
          </Button>
        )
      }
    >
      <p className="-mt-2 text-muted-foreground text-sm">
        {product.product_name}
      </p>
      {table && table.bands.length > 0 ? (
        <>
          <p className="text-muted-foreground text-sm">
            {t(
              table.effective_to !== null && table.effective_to < today
                ? 'rates.ended'
                : 'rates.in_force',
              {
                date: day(table.effective_from),
                until: day(table.effective_to),
              }
            )}
          </p>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="h-auto align-bottom">
                    <span className="-mr-2 -ml-1 my-2 block">
                      {t('rates.held_for')}
                    </span>
                  </TableHead>
                  {table.tiers.map((tier) => (
                    <TableHead
                      key={tier.tier_index}
                      className="h-auto whitespace-normal text-right align-bottom"
                    >
                      <span className="-mx-2 my-2 block">{tierName(tier)}</span>
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {table.bands.map((band) => (
                  <TableRow key={band.band_index}>
                    <TableCell className="whitespace-nowrap">
                      {t('rates.days', {
                        from: band.min_days,
                        to: band.max_days,
                      })}
                    </TableCell>
                    {table.tiers.map((tier) => {
                      const cell = table.cells.find(
                        (c) =>
                          c.band_index === band.band_index &&
                          c.tier_index === tier.tier_index
                      );
                      const value = cell
                        ? rate(Math.round(Number(cell.annual_rate) * 100))
                        : '—';
                      const count = held?.get(
                        `${band.band_index}:${tier.tier_index}`
                      );
                      return (
                        <TableCell key={tier.tier_index} className="text-right">
                          {count ? (
                            <span className="inline-flex flex-col items-end tabular-nums">
                              <span className="rounded-full bg-info px-2 font-bold text-background">
                                {value}
                              </span>
                              <span className="text-info text-xs">
                                {t('rates.held_here', { count })}
                              </span>
                            </span>
                          ) : (
                            <span className="tabular-nums">{value}</span>
                          )}
                        </TableCell>
                      );
                    })}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      ) : (
        <p className="text-sm">{t('rates.none_saved')}</p>
      )}
      <dl className="space-y-2 border-t pt-3">
        <div className="flex items-baseline justify-between gap-4 text-sm">
          <dt>{t('rates.interest_dates')}</dt>
          <dd className="text-right text-muted-foreground">
            {interestDates.length > 0
              ? interestDates
                  .slice(0, 3)
                  .map((date) => day(date))
                  .join(', ')
              : t('rates.not_entered')}
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-4 text-sm">
          <dt>{t('rates.other_versions')}</dt>
          <dd className="text-right text-muted-foreground">
            {others.length > 0
              ? others.map((item) => day(item.effective_from)).join(', ')
              : t('rates.none')}
          </dd>
        </div>
      </dl>
    </FinancePanel>
  );
}
