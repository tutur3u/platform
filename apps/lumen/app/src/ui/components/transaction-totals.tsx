import { Plus, Wallet } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { lazy, Suspense, useMemo, useState } from 'react';
import { useI18n } from '../i18n';
import { dateLocale } from '../lib/dates';
import { breakdown, CHART_MONTHS, chartOf, type Dimension, type Entry, ledger, money, totals } from '../lib/ledger';
import type { StoredRecord } from '../types';
import { DateText } from './date-text';
import { EmptyState } from './empty-state';
import './entry/entry.css';
import { Loading } from './loading';
import { ViewSwitch } from './view-switch';

const EntryChart = lazy(() => import('./entry/chart'));
const SUMS = ['income', 'expense', 'net'] as const;
const PAGE = 50;

type Format = (amount: bigint) => string;

/** What the shown transactions add up to, one currency at a time. */
export function TransactionTotals({ records, waiting, partial, by, onBy, onAdd, onOpen }: {
  records: StoredRecord[];
  /** The rest of the transactions is on its way. */
  waiting: boolean;
  /** Some transactions are missing, so the totals would be wrong. */
  partial: boolean;
  by: Dimension; onBy: (by: Dimension) => void; onAdd: () => void; onOpen: (record: StoredRecord) => void;
}) {
  const { t, language } = useI18n();
  const { currencies, invalid } = useMemo(() => {
    const { entries, invalid } = ledger(records);
    return { currencies: breakdown(entries, 'currency'), invalid };
  }, [records]);
  if (waiting) return <Loading />;
  if (partial) return <p role="alert">{t('daily.partial')}</p>;
  if (!records.length) return (
    <EmptyState icon={Wallet} title={t('fin.empty')} hint={t('fin.emptyHint')}>
      <Button onClick={onAdd}><Plus aria-hidden="true" />{t('fin.add')}</Button>
    </EmptyState>
  );
  return (
    <div className="space-y-5 pb-20">
      {invalid > 0 && <p role="alert" className="text-destructive text-sm">{t('fin.invalid', { n: invalid })}</p>}
      {currencies.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <ViewSwitch label={t('fin.by')} value={by} onChange={onBy} options={(['category', 'month'] as const).map((value) => ({ value, label: t(`fin.${value}`) }))} />
          <p className="text-muted-foreground text-sm">{t('fin.hint')}</p>
        </div>
      )}
      {currencies.map(([currency, entries]) => <Currency key={currency} currency={currency} entries={entries} by={by} format={money(currency, language)} onOpen={onOpen} />)}
    </div>
  );
}

function Currency({ currency, entries, by, format, onOpen }: { currency: string; entries: Entry[]; by: Dimension; format: Format; onOpen: (record: StoredRecord) => void }) {
  const { t, language } = useI18n();
  const sums = totals(entries);
  const title = t(by === 'month' ? 'fin.chartMonth' : 'fin.chartCategory');
  const table = useMemo(() => chartOf(entries, by, language, {
    income: t('fin.income'), expense: t('fin.expense'), over: title, none: t('fin.other'), others: t('fin.others'),
  }), [entries, by, language, t, title]);
  const month = new Intl.DateTimeFormat(dateLocale(language), { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const groups = breakdown(entries, by);
  return (
    <section aria-label={currency} className="space-y-3">
      <h3 className="font-semibold text-lg">{currency}</h3>
      <dl className="grid gap-3 sm:grid-cols-3">
        {SUMS.map((key) => (
          <div key={key} className="min-w-0 rounded-xl border bg-card p-4">
            <dt className="text-muted-foreground text-sm">{t(`fin.${key}`)}</dt>
            <dd className="break-words font-semibold text-lg tabular-nums">{format(sums[key])}</dd>
          </div>
        ))}
      </dl>
      {table && (
        <div className="entry-part space-y-2 rounded-xl border bg-card p-4">
          <h4 className="font-medium text-sm">{title}</h4>
          <Suspense fallback={<Loading />}><EntryChart table={table} view={{ as: 'bar', columns: table.series.map(({ column }) => column) }} /></Suspense>
          {by === 'month' && table.labels.length === CHART_MONTHS && <p className="text-muted-foreground text-xs">{t('fin.chartLatest', { n: CHART_MONTHS })}</p>}
        </div>
      )}
      {groups.map(([name, rows]) => (
        <Bucket key={by + name} name={by === 'month' ? month.format(new Date(`${name}-01T00:00:00Z`)) : name || t('fin.other')} entries={rows} format={format} onOpen={onOpen} />
      ))}
    </section>
  );
}

/** One category or month with the transactions behind its totals. */
function Bucket({ name, entries, format, onOpen }: { name: string; entries: Entry[]; format: Format; onOpen: (record: StoredRecord) => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const sums = totals(entries);
  return (
    <details className="rounded-xl border bg-card" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer rounded-xl p-4 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
        <strong className="break-words">{name}</strong> · {t('fin.rows', { n: entries.length })}
        <span className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm tabular-nums">
          {SUMS.map((key) => <span key={key}><span className="text-muted-foreground">{t(`fin.${key}`)}</span> {format(sums[key])}</span>)}
        </span>
      </summary>
      {open && (
        <ul>
          {entries.slice(0, limit).map(({ record, date, category, kind, amount }) => {
            const { title, account, to_account } = record.data;
            return (
              <li key={record.id} className="flex flex-wrap justify-between gap-2 border-t p-4 text-sm">
                <div className="min-w-0 break-words">
                  <button type="button" onClick={() => onOpen(record)}
                    className="rounded-sm text-left font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{title || t('fin.untitled')}</button>
                  <p className="text-muted-foreground"><DateText value={date} /> · {category || t('fin.other')}</p>
                  {(account || to_account) && <p>{account}{kind === 'transfer' && to_account ? <> → {to_account}</> : null}</p>}
                </div>
                <span className="tabular-nums">{t(`choice.${kind}`)} · {format(kind === 'expense' ? -amount : amount)}</span>
              </li>
            );
          })}
        </ul>
      )}
      {open && limit < entries.length && <Button variant="ghost" onClick={() => setLimit(limit + PAGE)}>{t('fin.more')}</Button>}
    </details>
  );
}
