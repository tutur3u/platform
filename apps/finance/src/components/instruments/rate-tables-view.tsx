'use client';

import { AlertTriangle, Lock, Plus } from '@tuturuuu/icons';
import { Alert, AlertDescription } from '@tuturuuu/ui/alert';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@tuturuuu/ui/card';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@tuturuuu/ui/table';
import { useMemo, useState } from 'react';
import { AmountInput } from './amount-input';
import { readAmount } from './amount-text';
import { instrumentsUrl } from './api';
import { rateTableState } from './rate-table-state';
import type {
  InstrumentProduct,
  InstrumentRateTable,
  InstrumentSeries,
} from './types';
import { useInstrumentFormat } from './use-instrument-format';

interface RateTablesViewProps {
  wsId: string;
  products: InstrumentProduct[];
  rateTables: InstrumentRateTable[];
  series: InstrumentSeries[];
  canManage: boolean;
  onChanged: () => Promise<void>;
  today: string;
}

/** A date still to be filled in. The amount is the text in its box. */
const NEW_DATE = { amount: '', pay_date: '' };

export const STATUS_LABEL = {
  draft: 'rate_tables.draft_badge',
  ended: 'rate_tables.superseded_badge',
  inForce: 'rate_tables.active_badge',
  later: 'rate_tables.later_badge',
} as const;

// A rate is stored in whole hundredths of a percent; a blank is not 0%.
const RATE_INPUT = /^\d{1,2}(\.\d{1,2})?$/u;

export function RateTablesView({
  wsId,
  products,
  rateTables,
  series,
  canManage,
  onChanged,
  today,
}: RateTablesViewProps) {
  const { day, locale, t, tierName } = useInstrumentFormat();
  const currency = products[0]?.currency ?? 'VND';
  const [selectedTableId, setSelectedTableId] = useState<string>(
    rateTables[0]?.id ?? ''
  );
  const activeTable =
    rateTables.find((rt) => rt.id === selectedTableId) ?? rateTables[0] ?? null;

  const [effectiveFrom, setEffectiveFrom] = useState(
    activeTable?.effective_from ?? '2026-01-01'
  );
  const [effectiveTo, setEffectiveTo] = useState(
    activeTable?.effective_to ?? ''
  );
  const [note, setNote] = useState(activeTable?.note ?? '');
  const [cellOverrides, setCellOverrides] = useState<Record<string, string>>(
    {}
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Per-series editable coupon schedule state (no hard-coded 6-month grid)
  const [seriesCode, setSeriesCode] = useState('');
  const [seriesCouponRate, setSeriesCouponRate] = useState('');
  const [seriesDates, setSeriesDates] = useState([NEW_DATE]);

  const effectiveCells = useMemo(() => {
    if (!activeTable) return [];
    return activeTable.cells.map((c) => {
      const key = `${c.band_index}:${c.tier_index}`;
      const raw = cellOverrides[key];
      const rate = raw !== undefined ? Number(raw) : Number(c.annual_rate);
      return {
        band_index: c.band_index,
        tier_index: c.tier_index,
        annual_rate: Number.isFinite(rate) ? rate : 0,
      };
    });
  }, [activeTable, cellOverrides]);

  const hasFallingRate = useMemo(() => {
    if (!activeTable) return false;
    for (const tier of activeTable.tiers) {
      const col = effectiveCells
        .filter((c) => c.tier_index === tier.tier_index)
        .sort((a, b) => a.band_index - b.band_index);
      for (let i = 1; i < col.length; i++) {
        if (col[i]!.annual_rate < col[i - 1]!.annual_rate) return true;
      }
    }
    return false;
  }, [activeTable, effectiveCells]);

  async function saveNewVersion() {
    if (!activeTable) return;
    if (Object.values(cellOverrides).some((raw) => !RATE_INPUT.test(raw))) {
      setError(t('errors.rate_decimals'));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(instrumentsUrl(wsId, 'rate-tables'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          product_id: activeTable.product_id,
          effective_from: effectiveFrom,
          effective_to: effectiveTo.trim() || null,
          status: 'draft',
          note: note.trim() || null,
          bands: activeTable.bands.map((b) => ({
            min_days: b.min_days,
            max_days: b.max_days,
          })),
          tiers: activeTable.tiers.map((tr) => ({
            min_amount: tr.min_amount,
            max_amount: tr.max_amount,
          })),
          cells: effectiveCells,
        }),
      });
      if (!res.ok) {
        const body = await res.json();
        setError(body?.message ?? t('errors.action_failed'));
      } else {
        setCellOverrides({});
        await onChanged();
      }
    } catch {
      setError(t('errors.action_failed'));
    } finally {
      setSaving(false);
    }
  }

  async function activateVersion(tableId: string) {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(instrumentsUrl(wsId, `rate-tables/${tableId}`), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      if (!res.ok) {
        const body = await res.json();
        setError(body?.message ?? t('errors.action_failed'));
      } else {
        await onChanged();
      }
    } finally {
      setSaving(false);
    }
  }

  async function saveSeriesSchedule(e: React.FormEvent) {
    e.preventDefault();
    const productId = activeTable?.product_id ?? products[0]?.id;
    if (!productId || !seriesCode.trim()) return;
    const { problem } =
      seriesDates
        .map(({ amount }) => readAmount(amount, locale))
        .find((reading) => reading.problem) ?? {};
    if (problem) {
      setError(t(`amounts.${problem}`));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const validDates = seriesDates
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/u.test(d.pay_date))
        .map((d) => ({
          pay_date: d.pay_date,
          amount_per_certificate: readAmount(d.amount, locale).amount,
          source: 'manual',
        }));
      const res = await fetch(instrumentsUrl(wsId, 'series'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          product_id: productId,
          series_code: seriesCode.trim(),
          coupon_rate: seriesCouponRate.trim()
            ? Number(seriesCouponRate)
            : null,
          coupon_dates: validDates,
        }),
      });
      if (!res.ok) {
        const body = await res.json();
        setError(body?.message ?? t('errors.action_failed'));
      } else {
        setSeriesCode('');
        setSeriesCouponRate('');
        setSeriesDates([NEW_DATE]);
        await onChanged();
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle>{t('rate_tables.editor_heading')}</CardTitle>
              {activeTable?.in_use && (
                <Badge variant="secondary">
                  <span className="inline-flex items-center gap-1">
                    <Lock className="h-3 w-3" />
                    {t('rate_tables.in_use_badge')}
                  </span>
                </Badge>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 md:grid-cols-3">
              <div className="space-y-1">
                <Label htmlFor="rt-eff-from">
                  {t('rate_tables.effective_from_label')}
                </Label>
                <Input
                  id="rt-eff-from"
                  type="date"
                  value={effectiveFrom}
                  onChange={(e) => setEffectiveFrom(e.target.value)}
                  placeholder={t('rate_tables.effective_from_placeholder')}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="rt-eff-to">
                  {t('rate_tables.effective_to_label')}
                </Label>
                <Input
                  id="rt-eff-to"
                  type="date"
                  value={effectiveTo}
                  onChange={(e) => setEffectiveTo(e.target.value)}
                  placeholder={t('rate_tables.effective_to_placeholder')}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="rt-note">{t('rate_tables.note_label')}</Label>
                <Input
                  id="rt-note"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={t('rate_tables.note_placeholder')}
                />
              </div>
            </div>

            {hasFallingRate && (
              <Alert>
                <AlertTriangle className="h-4 w-4" />
                <AlertDescription>
                  {t('rate_tables.falling_rate_warning')}
                </AlertDescription>
              </Alert>
            )}

            {activeTable && (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('rates.held_for')}</TableHead>
                      {activeTable.tiers.map((tr) => (
                        <TableHead
                          key={tr.tier_index}
                          className="h-auto whitespace-normal text-center"
                        >
                          <span className="my-2 block">{tierName(tr)}</span>
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {activeTable.bands.map((band) => (
                      <TableRow key={band.band_index}>
                        <TableCell className="whitespace-nowrap">
                          {t('rates.days', {
                            from: band.min_days,
                            to: band.max_days,
                          })}
                        </TableCell>
                        {activeTable.tiers.map((tr) => {
                          const key = `${band.band_index}:${tr.tier_index}`;
                          const cell = effectiveCells.find(
                            (c) =>
                              c.band_index === band.band_index &&
                              c.tier_index === tr.tier_index
                          );
                          return (
                            <TableCell key={tr.tier_index}>
                              <Input
                                type="number"
                                step="0.01"
                                min={0}
                                max={50}
                                value={
                                  cellOverrides[key] ??
                                  String(cell?.annual_rate ?? '')
                                }
                                onChange={(e) =>
                                  setCellOverrides((prev) => ({
                                    ...prev,
                                    [key]: e.target.value,
                                  }))
                                }
                                aria-label={t('rates.cell', {
                                  days: t('rates.days', {
                                    from: band.min_days,
                                    to: band.max_days,
                                  }),
                                  tier: tierName(tr),
                                })}
                                placeholder="0.00"
                                className="h-8 w-20 text-center"
                                disabled={!canManage}
                              />
                            </TableCell>
                          );
                        })}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}

            {canManage && activeTable && (
              <div className="flex flex-wrap justify-end gap-2">
                {activeTable.status === 'draft' && (
                  <Button
                    variant="outline"
                    disabled={saving}
                    onClick={() => void activateVersion(activeTable.id)}
                  >
                    {t('actions.activate_version')}
                  </Button>
                )}
                <Button disabled={saving} onClick={() => void saveNewVersion()}>
                  {t('actions.save_version')}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>{t('rates.versions_heading')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {rateTables.map((rt) => (
                <button
                  key={rt.id}
                  type="button"
                  aria-pressed={rt.id === activeTable?.id}
                  onClick={() => {
                    setSelectedTableId(rt.id);
                    setEffectiveFrom(rt.effective_from);
                    setEffectiveTo(rt.effective_to ?? '');
                    setNote(rt.note ?? '');
                    setCellOverrides({});
                  }}
                  className="flex w-full items-center justify-between rounded-lg border p-2.5 text-left text-sm hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <div>
                    <div className="font-medium">
                      {t('rates.version', { version: rt.version })}
                    </div>
                    <div className="text-muted-foreground text-xs">
                      {rt.effective_to
                        ? t('rates.from_to', {
                            from: day(rt.effective_from),
                            to: day(rt.effective_to),
                          })
                        : t('rates.from', { date: day(rt.effective_from) })}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    {rt.in_use && (
                      <Lock
                        role="img"
                        aria-label={t('rate_tables.in_use_badge')}
                        className="h-3.5 w-3.5"
                      />
                    )}
                    <Badge variant="outline">
                      {t(STATUS_LABEL[rateTableState(rt, today)])}
                    </Badge>
                  </div>
                </button>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t('rate_tables.series_heading')}</CardTitle>
              <CardDescription>{t('rate_tables.series_sub')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {series.map((s) => (
                <div
                  key={s.id}
                  className="rounded-lg border p-2.5 text-xs space-y-1"
                >
                  <div className="font-mono font-medium">{s.series_code}</div>
                  <div className="text-muted-foreground">
                    {s.coupon_dates.map((d) => day(d.pay_date)).join(', ') ||
                      '—'}
                  </div>
                </div>
              ))}

              {canManage && (
                <form
                  onSubmit={saveSeriesSchedule}
                  className="space-y-2.5 pt-2"
                >
                  <div className="space-y-1">
                    <Label htmlFor="series-code">
                      {t('rate_tables.series_code_label')}
                    </Label>
                    <Input
                      id="series-code"
                      value={seriesCode}
                      onChange={(e) => setSeriesCode(e.target.value)}
                      placeholder={t('rate_tables.series_code_placeholder')}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="series-rate">
                      {t('rate_tables.coupon_rate_label')}
                    </Label>
                    <Input
                      id="series-rate"
                      type="number"
                      step="0.01"
                      value={seriesCouponRate}
                      onChange={(e) => setSeriesCouponRate(e.target.value)}
                      placeholder={t('rate_tables.coupon_rate_placeholder')}
                    />
                  </div>
                  {seriesDates.map((sd, idx) => (
                    <div key={idx} className="grid gap-2 sm:max-lg:grid-cols-2">
                      <Input
                        type="date"
                        required={Boolean(sd.amount.trim())}
                        value={sd.pay_date}
                        onChange={(e) =>
                          setSeriesDates((prev) =>
                            prev.map((item, i) =>
                              i === idx
                                ? { ...item, pay_date: e.target.value }
                                : item
                            )
                          )
                        }
                        aria-label={t('rate_tables.coupon_date_placeholder')}
                        placeholder={t('rate_tables.coupon_date_placeholder')}
                      />
                      <AmountInput
                        id={`series-amount-${idx}`}
                        currency={currency}
                        value={sd.amount}
                        onChange={(amount) =>
                          setSeriesDates((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, amount } : item
                            )
                          )
                        }
                        aria-label={t('rate_tables.coupon_amount_placeholder')}
                        placeholder={t('rate_tables.coupon_amount_placeholder')}
                      />
                    </div>
                  ))}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setSeriesDates((prev) => [...prev, NEW_DATE])
                      }
                    >
                      <Plus className="mr-1 h-3.5 w-3.5" />
                      {t('actions.add_date')}
                    </Button>
                    <Button type="submit" size="sm" disabled={saving}>
                      {t('actions.save_series')}
                    </Button>
                  </div>
                </form>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
