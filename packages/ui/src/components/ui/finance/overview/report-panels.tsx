'use client';
import { useReportTranslation } from './report-translation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft, Box, ChevronRight } from '@tuturuuu/icons';
import {
  type FinanceReport,
  type FinanceReportRow,
  getFinanceOverviewMetrics,
  updateTransaction,
} from '@tuturuuu/internal-api/finance';
import Link from 'next/link';
import { useLocale } from 'next-intl';
import { useState } from 'react';
import { Button } from '../../button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '../../dialog';
import { Progress, progressCategoryTone } from '../../progress';
import { LoadingRegion, Skeleton } from '../../skeleton';
import { Switch } from '../../switch';
import { useFinanceHref } from '../finance-route-context';
import { FinancePanel } from '../shared/finance-page';
import { FINANCE_HIDDEN_AMOUNT } from '../shared/use-finance-confidential-visibility';
import type { Period } from './period';
import { ReportPicker } from './report-picker';

interface Display {
  report: FinanceReport;
  money: (n: number) => string;
  hidden: boolean;
}
interface Detail extends Display {
  wsId: string;
  canEdit: boolean;
}
type Cursor = { beforeAt: string; beforeId: string };
function Entry({
  row,
  wsId,
  canEdit,
  money,
}: Pick<Detail, 'wsId' | 'canEdit' | 'money'> & { row: FinanceReportRow }) {
  const t = useReportTranslation(),
    locale = useLocale();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(row.override_flag ?? null);
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: () =>
      updateTransaction(wsId, row.id, {
        exclude_from_everyday_override: value,
      }),
    onSuccess: async () => {
      setOpen(false);
      await Promise.all(
        ['finance-overview', 'finance-report-settings'].map((prefix) =>
          client.invalidateQueries({ queryKey: [prefix, wsId] })
        )
      );
    },
  });
  const title = row.description || row.category_name || t('transaction');
  const date = new Date(row.local_day).toLocaleDateString(locale, {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  const financeHref = useFinanceHref();
  const href = '/' + wsId + financeHref('/transactions/' + row.id);
  const content = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{title}</span>
        <span className="block truncate text-muted-foreground text-xs">
          {date}
          {row.override_flag !== undefined && (
            <>
              {' '}
              ·{' '}
              {row.override_flag !== null
                ? t('override')
                : row.one_off
                  ? t('inherit')
                  : row.category_name || t('everyday')}
            </>
          )}
        </span>
      </span>
      <strong className="shrink-0 tabular-nums">{money(row.amount)}</strong>
      <ChevronRight className="size-4 shrink-0" />
    </>
  );
  const style =
    'flex min-h-12 w-full min-w-0 items-center gap-2 py-2 text-left text-sm hover:text-dynamic-purple';
  if (!canEdit || row.override_flag === undefined)
    return (
      <Link className={style} href={href}>
        {content}
      </Link>
    );
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!save.isPending) {
          setValue(row.override_flag ?? null);
          save.reset();
          setOpen(next);
        }
      }}
    >
      <DialogTrigger asChild>
        <button type="button" className={style}>
          {content}
        </button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            <span className="wrap-anywhere">{title}</span>
          </DialogTitle>
        </DialogHeader>
        <p className="text-muted-foreground text-sm">
          {date} · {money(row.amount)}
        </p>
        <ReportPicker
          value={value}
          onChange={setValue}
          disabled={save.isPending}
        />
        {save.isError && (
          <p role="alert" className="text-destructive text-sm">
            {t('save-error')}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link href={href} className="text-dynamic-purple text-sm">
            {t('details')}
          </Link>
          <Button
            disabled={value === row.override_flag || save.isPending}
            onClick={() => save.mutate()}
          >
            {t('save')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
export function Capital({
  details,
  canManage,
  canRead,
  confidential,
  range,
  toggle,
  actorId,
}: {
  details: Detail;
  canManage: boolean;
  canRead: boolean;
  confidential: boolean;
  range: Period;
  toggle: () => void;
  actorId: string;
}) {
  const { report, wsId, hidden, money } = details;
  const t = useReportTranslation();
  const financeHref = useFinanceHref();
  const [cursors, setCursors] = useState<Cursor[]>([]);
  const cursor = cursors.at(-1);
  const page = useQuery({
    queryKey: [
      'finance-overview',
      wsId,
      actorId,
      'capital',
      range,
      confidential,
      report.currency,
      report.included,
      cursor,
    ],
    enabled: canRead && !!cursor,
    queryFn: async () => {
      const next = await getFinanceOverviewMetrics(wsId, {
        ...range,
        includeConfidential: confidential,
        reportCurrency: report.currency,
        includeOneOff: report.included,
        ...cursor,
      });
      if (!next.report) throw new Error('No capital report');
      return next.report.capital;
    },
    retry: false,
  });
  const current = cursor ? (page.data ?? []) : report.capital;
  const [expanded, expand] = useState(false);
  const rows = current.slice(0, expanded ? 20 : 3);
  const last = rows.at(-1);
  const totals = report.oneOff;
  return (
    <FinancePanel title={t('capital')} icon={<Box />}>
      <p className="text-muted-foreground text-sm">
        {report.included ? t('included') : t('separate')}
      </p>
      {totals.count > 0 ? (
        <div className="space-y-1 rounded-xl bg-dynamic-purple/10 p-4 text-dynamic-purple tabular-nums">
          <div className="flex justify-between gap-2 text-xs">
            <span>{t('capital-net')}</span>
            <span>
              {hidden
                ? FINANCE_HIDDEN_AMOUNT
                : t('number', { count: totals.count })}
            </span>
          </div>
          <p className="wrap-anywhere font-extrabold text-2xl text-foreground tracking-tight">
            {money(totals.net_total)}
          </p>
          <div className="flex flex-wrap justify-between gap-2 text-xs">
            <span>
              {t('income')} · {money(totals.total_income)}
            </span>
            <span>
              {t('expense')} · {money(totals.total_expense)}
            </span>
          </div>
        </div>
      ) : (
        <p className="text-sm">{t('no-capital')}</p>
      )}
      {!hidden && totals.visible_count < totals.count && (
        <p className="text-muted-foreground text-xs">{t('limited')}</p>
      )}
      {canRead && !hidden && (
        <div className="divide-y">
          {cursor && page.isPending ? (
            <LoadingRegion srLabel={t('loading')}>
              <div className="grid gap-2 py-2">
                <Skeleton className="h-12" />
                <Skeleton className="h-12" />
                <Skeleton className="h-12" />
              </div>
            </LoadingRegion>
          ) : cursor && page.isError ? (
            <Button variant="outline" onClick={() => void page.refetch()}>
              {t('retry')}
            </Button>
          ) : (
            rows.map((row) => <Entry key={row.id} {...details} row={row} />)
          )}
          {!expanded && current.length > 3 && (
            <Button
              className="w-full"
              variant="ghost"
              onClick={() => expand(true)}
            >
              {t('show-all')}
            </Button>
          )}
          {expanded && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              {cursor && (
                <Button
                  variant="ghost"
                  onClick={() => setCursors((c) => c.slice(0, -1))}
                >
                  {t('back')}
                </Button>
              )}
              <Button
                variant="ghost"
                onClick={() => {
                  expand(false);
                  setCursors([]);
                }}
              >
                {t('less')}
              </Button>
              {last && current.length > 20 && (
                <Button
                  variant="ghost"
                  onClick={() =>
                    setCursors((c) => [
                      ...c,
                      { beforeAt: last.taken_at, beforeId: last.id },
                    ])
                  }
                >
                  {t('next')}
                </Button>
              )}
            </div>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-sm">
        <label className="flex min-h-11 items-center gap-2 font-semibold">
          {t('include')}
          <Switch
            aria-label={t('include')}
            checked={report.included}
            onCheckedChange={toggle}
          />
        </label>
        {canManage && (
          <Link
            className="text-dynamic-purple"
            href={'/' + wsId + financeHref('/categories')}
          >
            {t('categories')}
          </Link>
        )}
      </div>
    </FinancePanel>
  );
}
export function Transfers({ report, hidden, money }: Display) {
  const t = useReportTranslation();
  if (!report.transfers.count) return null;
  return (
    <FinancePanel title={t('transfers')} icon={<ArrowRightLeft />}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="wrap-anywhere text-xl tabular-nums">
          {money(report.transfers.amount)}
        </strong>
        {!hidden && (
          <span className="text-muted-foreground text-sm">
            {t('moves', { count: report.transfers.count })}
          </span>
        )}
      </div>
      <p className="text-muted-foreground text-sm">{t('neutral')}</p>
    </FinancePanel>
  );
}
export function Recent(props: Detail) {
  const financeHref = useFinanceHref();
  const t = useReportTranslation();
  return (
    <FinancePanel
      title={t('activity')}
      actions={
        <Link
          href={'/' + props.wsId + financeHref('/transactions')}
          className="text-dynamic-purple text-sm"
        >
          {t('all')}
        </Link>
      }
    >
      <div className="divide-y">
        {props.report.recent.map((row) => (
          <Entry key={row.id} {...props} row={row} />
        ))}
      </div>
    </FinancePanel>
  );
}

export function Spending({ report, money, hidden }: Display) {
  const t = useReportTranslation();
  const locale = useLocale();
  const [expanded, expand] = useState(false);
  const total = report.current.total_expense;
  const rows = report.categories;
  const more = rows.length > 5;
  const top =
    expanded || !more
      ? rows
      : [
          ...rows.slice(0, 5),
          {
            category_id: 'other',
            category_name: t('other'),
            expense: rows.slice(5).reduce((sum, r) => sum + r.expense, 0),
          },
        ];
  if (!total) return null;
  const percent = new Intl.NumberFormat(locale, {
    style: 'percent',
    maximumFractionDigits: 1,
  });
  return (
    <FinancePanel
      title={t('spending')}
      actions={
        !hidden && more ? (
          <Button variant="ghost" onClick={() => expand((v) => !v)}>
            {expanded ? t('less') : t('show-all')}
          </Button>
        ) : undefined
      }
    >
      {hidden ? (
        <p className="text-muted-foreground">{t('masked')}</p>
      ) : (
        top.map((row, index) => {
          const share = row.expense / total;
          const title = row.category_name || t('unassigned');
          return (
            <div
              className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 py-1 text-sm tabular-nums"
              key={row.category_id ?? 'unknown'}
            >
              <span className="truncate" title={title}>
                {title}
              </span>
              <strong>{money(row.expense)}</strong>
              <span className="w-14 text-right text-muted-foreground">
                {percent.format(share)}
              </span>
              <Progress
                indicatorTone={
                  row.category_id === 'other'
                    ? 'muted'
                    : progressCategoryTone(index)
                }
                className="col-span-3 h-2"
                value={share * 100}
                aria-label={title}
              />
            </div>
          );
        })
      )}
    </FinancePanel>
  );
}
