import { Columns3 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from '@tuturuuu/ui/dropdown-menu';
import { useI18n } from '../../i18n';
import { COUNTS, DAYS, type LiveSource, MOST_COLUMNS, newSource, ROWS } from '../../lib/entry/live';
import { dayColumns } from '../../lib/entry/upcoming';
import { transactions } from '../../lib/ledger';
import { FilterMenu } from '../../routes/explorer/filter-menu';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../single-line-select';
import { type LiveBlock, LiveView, tableFields, useLiveRecords } from './live-block';

/** A choice named by its label, or by the chosen words when they say enough. */
function Pick({ label, value, items, onChange }: { label: string; value: string; items: { value: string; label: string }[]; onChange: (value: string) => void }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} className="h-9 w-auto min-w-0 max-w-60"><SelectValue placeholder={label} /></SelectTrigger>
      <SelectContent>{items.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
    </Select>
  );
}

const AS_ADDED = '-';

/** Which records a block shows and how. What it will show is right below, as it is now. */
export function LiveForm({ block, onChange }: { block: LiveBlock; onChange: (block: LiveBlock) => void }) {
  const { t, collectionName, fieldLabel } = useI18n();
  const { kind, source } = block;
  const { collections = [], collection, columns, rows } = useLiveRecords(source.id, true);
  const change = (part: Partial<LiveSource>) => onChange({ ...block, source: { ...source, ...part } });
  const dates = collection ? dayColumns(collection, columns) : [];
  const fields = collection ? tableFields(collection, source) : [];
  const sort = source.sort?.replace(/^-/, '');
  const sorted = columns.find((column) => column.key === sort);
  const toggle = (key: string) => {
    const now = fields.map((field) => field.key);
    const next = now.includes(key) ? now.filter((item) => item !== key) : [...now, key];
    if (next.length && next.length <= MOST_COLUMNS) change({ show: collection!.fields.map((field) => field.key).filter((item) => next.includes(item)) });
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Pick label={t('live.from')} value={collection ? source.id : ''} items={collections.map((item) => ({ value: item.id, label: collectionName(item) }))}
          onChange={(id) => { const found = collections.find((item) => item.id === id); if (found && id !== source.id) onChange({ ...block, source: { ...newSource(), rows: source.rows, days: source.days, id, name: collectionName(found) } }); }} />
        {collection && <>
          <FilterMenu columns={columns} rows={rows} filters={source.filters} onChange={(filters) => change({ filters })} />
          {kind === 'number' && collection.id === transactions && <Pick label={t('live.count')} value={source.count} items={COUNTS.map((value) => ({ value, label: t(value === 'records' ? 'live.records' : `fin.${value}`) }))} onChange={(count) => change({ count: count as LiveSource['count'] })} />}
          {kind === 'upcoming' && dates.length > 0 && <Pick label={t('live.date')} value={source.date ?? dates[0]!.key} items={dates.map((column) => ({ value: column.key, label: column.label }))} onChange={(date) => change({ date })} />}
          {kind === 'upcoming' && <Pick label={t('live.days')} value={String(source.days)} items={DAYS.map((n) => ({ value: String(n), label: t('live.daysCount', { n }) }))} onChange={(days) => change({ days: Number(days) })} />}
          {kind === 'records' && <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button type="button" size="sm" variant="outline" className="h-9"><Columns3 aria-hidden="true" />{t('live.columnsCount', { n: fields.length })}</Button></DropdownMenuTrigger>
              <DropdownMenuContent align="start" aria-label={t('live.columns')} className="max-h-80 w-60 overflow-y-auto">
                {collection.fields.map((field) => {
                  const on = fields.includes(field);
                  return <DropdownMenuCheckboxItem key={field.key} checked={on} disabled={on ? fields.length === 1 : fields.length >= MOST_COLUMNS} onSelect={(event) => event.preventDefault()} onCheckedChange={() => toggle(field.key)}><span className="truncate">{fieldLabel(collection, field)}</span></DropdownMenuCheckboxItem>;
                })}
              </DropdownMenuContent>
            </DropdownMenu>
            <Pick label={t('ex.sort')} value={sort ?? AS_ADDED} items={[{ value: AS_ADDED, label: t('ex.lastAdded') }, ...columns.map((column) => ({ value: column.key, label: column.label }))]} onChange={(key) => change({ sort: key === AS_ADDED ? undefined : key })} />
            {sorted && <Pick label={t('entry.order')} value={source.sort!.startsWith('-') ? 'down' : 'up'} onChange={(way) => change({ sort: way === 'down' ? `-${sort}` : sort })}
              items={[{ value: 'up', label: t(sorted.kind === 'date' ? 'ex.oldFirst' : sorted.kind === 'number' ? 'ex.lowFirst' : 'ex.firstToLast') }, { value: 'down', label: t(sorted.kind === 'date' ? 'ex.newFirst' : sorted.kind === 'number' ? 'ex.highFirst' : 'ex.lastToFirst') }]} />}
          </>}
          {kind !== 'number' && <Pick label={t('live.rows')} value={String(source.rows)} items={ROWS.map((n) => ({ value: String(n), label: t('live.rowsCount', { n }) }))} onChange={(rows) => change({ rows: Number(rows) })} />}
        </>}
      </div>
      <LiveView block={block} />
    </div>
  );
}
