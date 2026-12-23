'use client';

import { ChevronDown, Landmark, Pencil, Plus } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Card } from '@tuturuuu/ui/card';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@tuturuuu/ui/collapsible';
import { Empty } from '@tuturuuu/ui/empty';
import { FinancePanel } from '@tuturuuu/ui/finance/shared/finance-page';
import { Label } from '@tuturuuu/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@tuturuuu/ui/table';
import { useState } from 'react';
import { InstrumentDialog } from './instrument-dialog';
import { rateTableState, tableInForce } from './rate-table-state';
import { RateTablesView, STATUS_LABEL } from './rate-tables-view';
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
  onAddRates,
  onChanged,
  portfolio,
  today,
  valuation,
  wsId,
}: {
  canManage: boolean;
  onAddProduct: () => void;
  onAddRates: (productId: string) => void;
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
            onAddRates={() => onAddRates(product.id)}
            onEdit={() => setEditing(product.id)}
            portfolio={portfolio}
            product={product}
            today={today}
            valuation={valuation}
          />
        ))}
      </div>
      {addProduct}
      <InstrumentDialog
        open={edited !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
        className="max-h-[90dvh] overflow-y-auto sm:max-w-5xl"
        title={t('rates.edit_title', { bank: bankName(edited) })}
        description={t('rate_tables.versions_sub')}
      >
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
      </InstrumentDialog>
    </div>
  );
}

function ProductRates({
  canManage,
  onAddRates,
  onEdit,
  portfolio,
  product,
  today,
  valuation,
}: {
  canManage: boolean;
  onAddRates: () => void;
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
  const current = tableInForce(versions, today);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const table = versions.find((item) => item.id === chosenId) ?? current;
  const held = table ? heldByCell(portfolio, valuation, table) : null;
  const newestFirst = [...versions].sort((a, b) =>
    b.effective_from.localeCompare(a.effective_from)
  );
  const schedules = portfolio.series.filter(
    (item) => item.product_id === product.id && item.coupon_dates.length > 0
  );
  const interestDates = [
    ...new Set(
      schedules
        .flatMap((item) => item.coupon_dates.map((date) => date.pay_date))
        .filter((date) => date >= today)
    ),
  ].sort();
  const versionId = `rates-version-${product.id}`;
  const period = (item: InstrumentRateTable) =>
    item.effective_to
      ? t('rates.from_to', {
          from: day(item.effective_from),
          to: day(item.effective_to),
        })
      : t('rates.from', { date: day(item.effective_from) });
  const summary = (item: InstrumentRateTable) => {
    if (item !== current) {
      return t('rates.other_version', {
        period: period(item),
        state: t(STATUS_LABEL[rateTableState(item, today)]),
      });
    }
    return t(
      rateTableState(item, today) === 'ended'
        ? 'rates.ended'
        : 'rates.in_force',
      { date: day(item.effective_from), until: day(item.effective_to) }
    );
  };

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
      {(versions.length > 1 || (versions.length > 0 && !current)) && (
        <div className="space-y-1">
          <Label htmlFor={versionId}>{t('rates.versions_heading')}</Label>
          <Select value={table?.id ?? ''} onValueChange={setChosenId}>
            <SelectTrigger id={versionId}>
              <SelectValue placeholder={t('rates.version_placeholder')} />
            </SelectTrigger>
            <SelectContent>
              {newestFirst.map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  {t('rates.version_from', {
                    date: day(item.effective_from),
                    version: item.version,
                  })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {table && table.bands.length > 0 ? (
        <>
          <p className="text-muted-foreground text-sm">
            {summary(table)}
            {table.note && ` ${t('rates.note', { note: table.note })}`}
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
        versions.length === 0 && (
          <div className="space-y-3">
            <p className="text-sm">{t('rates.none_saved')}</p>
            {canManage && (
              <Button size="sm" onClick={onAddRates}>
                <Plus />
                {t('actions.add_rates')}
              </Button>
            )}
          </div>
        )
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
      </dl>
      {schedules.length > 0 && (
        <Collapsible>
          <CollapsibleTrigger asChild>
            <Button variant="outline" size="sm" className="group">
              {t('rates.all_interest_dates')}
              <ChevronDown className="transition-transform group-data-[state=open]:rotate-180" />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <dl className="space-y-2 pt-3 text-sm">
              {schedules.map((item) => (
                <div key={item.id}>
                  <dt className="break-all font-medium">{item.series_code}</dt>
                  <dd className="text-muted-foreground">
                    {item.coupon_dates
                      .map((date) => date.pay_date)
                      .sort()
                      .map((date) => day(date))
                      .join(', ')}
                  </dd>
                </div>
              ))}
            </dl>
          </CollapsibleContent>
        </Collapsible>
      )}
    </FinancePanel>
  );
}
