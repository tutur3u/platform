import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { LIMITS } from '../../../domain/fields';
import { plainStart } from '../../../domain/plain-text';
import { startInLine } from '../../../domain/value-lists';
import { addDays } from '../../../domain/repeat-dates';
import { useI18n } from '../../i18n';
import { dateLocale } from '../../lib/dates';
import type { Head } from '../../lib/entry/block';
import { type LiveKind, type LiveSource, MOST_COLUMNS, namedColumns } from '../../lib/entry/live';
import { dayColumns, hasRepeats, upcoming } from '../../lib/entry/upcoming';
import { type Column, filterRows, sortRows } from '../../lib/explorer-query';
import { breakdown, ledger, money, totals, transactions } from '../../lib/ledger';
import { todayIso } from '../../lib/records';
import { useFieldColumns } from '../../lib/use-field-columns';
import { collectionsQuery, recordsQuery } from '../../queries';
import { repeatsQuery } from '../../routes/calendar/repeats';
import type { Collection, StoredRecord } from '../../types';
import { DateText, useDates } from '../date-text';
import { FieldValue } from '../field-value';
import { RecordLink } from '../record-link';

export type LiveBlock = Head & { kind: LiveKind; source: LiveSource };
const NONE: StoredRecord[] = [];

/** Everything of one collection, read the way Explorer reads it, so both show and count the same. */
export function useLiveRecords(id: string, wanted: boolean) {
  const collections = useQuery(collectionsQuery);
  const collection = collections.data?.find((item) => item.id === id);
  const columns = useFieldColumns(collection);
  const records = useQuery({ ...recordsQuery(id, '', LIMITS.records), enabled: Boolean(collection) && wanted, refetchOnWindowFocus: true });
  const ready = records.data && !records.isPlaceholderData ? records.data : undefined;
  return {
    collections: collections.data, collection, columns, rows: ready?.records ?? NONE, ready: Boolean(ready), readAt: records.dataUpdatedAt,
    partial: Boolean(ready && ready.total > ready.records.length), error: collections.error ?? (ready ? null : records.error), gone: Boolean(id && collections.data && !collection),
  };
}

/** Nothing is read until the block comes into view, so a text with very many of them costs no more. */
function useSeen(box: RefObject<HTMLElement | null>) {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (seen || !box.current) return;
    const watch = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) setSeen(true); }, { rootMargin: '200px' });
    watch.observe(box.current);
    return () => watch.disconnect();
  }, [seen, box]);
  return seen;
}

const Say = ({ children }: { children: ReactNode }) => <p className="m-0 text-muted-foreground text-sm">{children}</p>;

/** Records as they are now. The entry's text holds only where they come from and which ones. */
export function LiveView({ block: { kind, source } }: { block: LiveBlock }) {
  const { t, language, errorMessage, collectionName } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  const live = useLiveRecords(source.id, useSeen(box));
  const { collection, columns, rows, ready } = live;
  const missing = collection && namedColumns(source).find((key) => !columns.some((column) => column.key === key));
  const shown = useMemo(() => missing === undefined ? filterRows(rows, columns, source.filters) : NONE, [rows, columns, source.filters, missing]);
  const name = collection ? collectionName(collection) : source.name;
  const say = !source.id ? t('live.choose') : live.gone ? t('live.gone') : missing ? t('live.fieldGone', { name, field: missing })
    : collection && kind === 'number' && source.count !== 'records' && collection.id !== transactions ? t('live.noTotals', { name })
    : live.error ? errorMessage(live.error) : live.partial ? t('daily.partial') : null;
  const [left, setLeft] = useState(0);
  const props = collection && { onLeft: setLeft, collection, columns, source, rows: shown, all: rows.length, name };
  return (
    <div ref={box} className="min-w-0 space-y-2" aria-busy={!say && !ready}>
      {say ? <Say>{say}</Say> : !ready || !props ? <div className="h-16" />
        : kind === 'records' ? <RecordsTable {...props} /> : kind === 'number' ? <NumberView {...props} /> : <UpcomingList {...props} />}
      {collection && ready && !say && (
        <p className="m-0 flex flex-wrap gap-x-2 text-muted-foreground text-xs">
          {left > 0 && <span>{t('live.more', { n: left.toLocaleString(language) })}</span>}
          <Link to="/c/$collectionId" params={{ collectionId: collection.id }} search={explorerSearch(kind, source)} className="min-w-0 truncate rounded-sm hover:underline focus-visible:ring-2 focus-visible:ring-ring">{name}</Link>
          <span>{t('live.read', { time: new Intl.DateTimeFormat(dateLocale(language), { hour: '2-digit', minute: '2-digit' }).format(live.readAt) })}</span>
        </p>
      )}
    </div>
  );
}

/** The same records in Explorer. */
const explorerSearch = (kind: LiveKind, source: LiveSource) => ({
  f: source.filters, sort: kind === 'upcoming' ? source.date : source.sort, ...(kind === 'number' && source.count !== 'records' && { as: 'totals' as const }),
});

interface PartProps { collection: Collection; columns: Column<StoredRecord>[]; source: LiveSource; rows: StoredRecord[]; all: number; name: string;
  /** How many records did not fit, said beside where they come from. */
  onLeft: (left: number) => void;
}

function useLeft(count: number, shown: number, onLeft: (left: number) => void) {
  const left = Math.max(0, count - shown);
  useEffect(() => { onLeft(left); return () => onLeft(0); }, [left, onLeft]);
}

/** The columns of a table: the chosen ones, or the title and the next few short ones. */
export function tableFields(collection: Collection, source: LiveSource) {
  const chosen = source.show.flatMap((key) => collection.fields.find((field) => field.key === key) ?? []);
  if (chosen.length) return chosen.slice(0, MOST_COLUMNS);
  const [title, ...rest] = collection.fields;
  return title ? [title, ...rest.filter((field) => field.type !== 'longtext' && field.key !== 'repeat').slice(0, 3)] : [];
}

const titleOf = (collection: Collection, record: StoredRecord) => ({ id: record.id, collectionId: collection.id, title: plainStart(String(record.data[collection.fields[0]!.key] ?? ''), 200) });

function RecordsTable({ collection, columns, source, rows, onLeft }: PartProps) {
  const { t, language, fieldLabel } = useI18n();
  const sorted = useMemo(() => sortRows(rows, columns, source.sort, language), [rows, columns, source.sort, language]);
  const fields = tableFields(collection, source);
  // Whatever the columns, one of them opens the record.
  const opens = fields.find((field) => field === collection.fields[0]) ?? fields[0];
  useLeft(rows.length, source.rows, onLeft);
  if (!rows.length) return <Say>{t('live.none')}</Say>;
  /* oxlint-disable jsx-a11y/no-interactive-element-to-noninteractive-role -- A narrow page lays each record out as lines of its own, and without the roles a screen reader no longer hears a table. */
  return (
    <div className="overflow-x-auto">
      <table role="table" className="entry-live w-full text-left text-sm">
        <thead role="rowgroup"><tr role="row">{fields.map((field) => <th key={field.key} role="columnheader" scope="col">{fieldLabel(collection, field)}</th>)}</tr></thead>
        <tbody role="rowgroup">
          {sorted.slice(0, source.rows).map((record) => (
            <tr key={record.id} role="row">
              {fields.map((field) => (
                <td key={field.key} role="cell" data-opens={field === opens || undefined} className={field.type === 'number' ? 'tabular-nums' : undefined}>
                  {field === opens ? <RecordLink record={field === collection.fields[0] ? titleOf(collection, record) : { ...titleOf(collection, record), title: String(record.data[field.key] ?? '') || titleOf(collection, record).title }} />
                    : field.type === 'longtext' ? startInLine(collection.id, field.key, String(record.data[field.key] ?? ''), 120)
                    : <FieldValue collection={collection} field={field} value={record.data[field.key]} record={record} />}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  /* oxlint-enable jsx-a11y/no-interactive-element-to-noninteractive-role */
}

/** How many there are, or what transactions add up to in each currency by itself. */
function NumberView({ collection, source, rows, all, name }: PartProps) {
  const { t, language } = useI18n();
  const { count } = source;
  const sums = useMemo(() => {
    if (count === 'records' || collection.id !== transactions) return null;
    const { entries, invalid } = ledger(rows);
    return { invalid, currencies: breakdown(entries, 'currency').map(([currency, group]) => ({ currency, amount: money(currency, language)(totals(group)[count]) })) };
  }, [count, collection.id, rows, language]);
  if (count === 'records' || !sums) return (
    <p className="m-0 flex flex-wrap items-baseline gap-x-2">
      <strong className="font-semibold text-3xl tabular-nums">{rows.length.toLocaleString(language)}</strong>
      {rows.length !== all && <span className="text-muted-foreground text-sm">{t('live.of', { n: all.toLocaleString(language), name })}</span>}
    </p>
  );
  return (
    <div className="space-y-1">
      <p className="m-0 text-muted-foreground text-sm">{t(`fin.${count}`)}</p>
      {sums.currencies.length ? sums.currencies.map(({ currency, amount }) => <p key={currency} className="m-0 break-words font-semibold text-2xl tabular-nums">{amount}</p>) : <Say>{t('live.none')}</Say>}
      {sums.invalid > 0 && <p className="m-0 text-destructive text-sm">{t('fin.invalid', { n: sums.invalid })}</p>}
    </div>
  );
}

function UpcomingList({ collection, columns, source, rows, name, onLeft }: PartProps) {
  const { t, errorMessage } = useI18n();
  const dates = useDates();
  const days = dayColumns(collection, columns);
  const column = source.date ? days.find((item) => item.key === source.date) : days[0];
  const [from, to] = [todayIso(), addDays(todayIso(), source.days)];
  const repeating = Boolean(column && hasRepeats(collection, column.key));
  const repeats = useQuery({ ...repeatsQuery(from, to), enabled: repeating });
  const items = useMemo(() => column ? upcoming(collection, rows, column, repeats.data?.items ?? [], from, to) : [], [collection, rows, column, repeats.data, from, to]);
  useLeft(items.length, source.rows, onLeft);
  if (!column) return <Say>{t('live.noDate', { name })}</Say>;
  if (repeating && repeats.error) return <Say>{errorMessage(repeats.error)}</Say>;
  if (repeating && !repeats.data) return <div className="h-16" />;
  if (!items.length) return <Say>{t('live.nothingAhead', { n: source.days })}</Say>;
  return (
    <ol className="m-0 list-none divide-y p-0 text-sm">
      {items.slice(0, source.rows).map(({ record, day, end, time }) => (
        <li key={`${record.id} ${day}`} className="entry-ahead py-1.5">
          <span className="text-muted-foreground tabular-nums"><DateText value={day} />{time && <span className="whitespace-nowrap"> · {time}</span>}</span>
          <span className="min-w-0"><RecordLink record={titleOf(collection, record)} />{end > day && <span className="text-muted-foreground"> {t('live.until', { date: dates.exact(end) })}</span>}</span>
        </li>
      ))}
    </ol>
  );
}
