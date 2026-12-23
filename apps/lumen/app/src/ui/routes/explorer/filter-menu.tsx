import { ArrowLeft, ChevronRight, ListFilter } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { DateInput } from '../../components/date-input';
import { Input } from '@tuturuuu/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { cn } from '@tuturuuu/utils/format';
import { useId, useMemo, useState } from 'react';
import { useI18n } from '../../i18n';
import { type Column, type ColumnFilter, countFilters, type Filters, picksValues, valueCounts } from '../../lib/explorer-query';
import { fold } from '../../lib/graph-filter';
import { useColumnWords } from '../../lib/list-state';

/** Most values shown at once; typing finds the others. */
const SHOWN = 60;

export function FilterMenu<Row>({ columns, rows, filters = {}, onChange }: {
  columns: Column<Row>[]; rows: Row[]; filters?: Filters; onChange: (filters: Filters | undefined) => void;
}) {
  const { t } = useI18n();
  const words = useColumnWords();
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState<string>();
  const column = columns.find((item) => item.key === key);
  const count = countFilters(filters);
  const set = (id: string, filter: ColumnFilter) => {
    const next = Object.fromEntries(Object.entries({ ...filters, [id]: filter }).filter(([, item]) => item.in?.length || item.from || item.to || item.text));
    onChange(Object.keys(next).length ? next : undefined);
  };
  return (
    <Popover open={open} onOpenChange={(value) => { setOpen(value); if (value) setKey(undefined); }}>
      <PopoverTrigger asChild>
        <Button variant={count ? 'secondary' : 'outline'} size="sm" className="h-9" aria-label={count ? t('ex.filterCount', { n: count }) : t('ex.filter')}>
          <ListFilter aria-hidden="true" /><span className="max-sm:sr-only">{t('ex.filter')}</span>{count > 0 && <span className="tabular-nums">{count}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" collisionPadding={16} className="w-72 p-2" aria-label={t('ex.filter')}>
        {column ? (
          <div className="space-y-2">
            <button type="button" autoFocus onClick={() => setKey(undefined)}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left font-medium text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <ArrowLeft aria-hidden="true" className="size-4 shrink-0" /><span className="sr-only">{t('ex.allFilters')}: </span><span className="truncate">{column.label}</span>
            </button>
            <Editor key={column.key} column={column} rows={rows} filter={filters[column.key] ?? {}} onChange={(filter) => set(column.key, filter)} />
          </div>
        ) : (
          <ul className="max-h-80 overflow-y-auto">
            {columns.map((item) => (
              <li key={item.key}>
                <button type="button" onClick={() => setKey(item.key)}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
                  <span className="shrink-0 truncate">{item.label}</span>
                  <span className="min-w-0 flex-1 truncate text-right text-muted-foreground text-xs">{filters[item.key] && words.filter(item, filters[item.key]!)}</span>
                  <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}

function Editor<Row>({ column, rows, filter, onChange }: { column: Column<Row>; rows: Row[]; filter: ColumnFilter; onChange: (filter: ColumnFilter) => void }) {
  const { t } = useI18n();
  const words = useColumnWords();
  const id = useId();
  const [find, setFind] = useState('');
  const counts = useMemo(() => valueCounts(rows, column), [rows, column]);
  if (column.kind === 'number' || column.kind === 'date') return (
    <div className={cn('grid gap-2 px-2 pb-1', column.kind === 'number' && 'grid-cols-2')}>
      {(['from', 'to'] as const).map((side) => (
        <label key={side} htmlFor={`${id}-${side}`} className="min-w-0 space-y-1 text-muted-foreground text-xs">
          <span>{t(column.kind === 'number' ? side === 'from' ? 'ex.least' : 'ex.most' : side === 'from' ? 'ex.from' : 'ex.to')}</span>
          {column.kind === 'date' ? <DateInput id={`${id}-${side}`} aria-label={t(side === 'from' ? 'ex.from' : 'ex.to')} className="h-9 text-foreground" value={filter[side] ?? ''} onChange={(day) => onChange({ ...filter, [side]: day || undefined })} />
            : <Input id={`${id}-${side}`} type="number" step="any" className="h-9 px-2 text-foreground" value={filter[side] ?? ''} placeholder="0" onChange={(event) => onChange({ ...filter, [side]: event.target.value || undefined })} />}
        </label>
      ))}
    </div>
  );
  if (!picksValues(column, counts, rows.length)) return (
    <div className="px-2 pb-1">
      <Input value={filter.text ?? ''} aria-label={t('ex.contains')} placeholder={t('ex.contains')} onChange={(event) => onChange({ text: event.target.value || undefined })} />
    </div>
  );
  const chosen = new Set(filter.in?.map((value) => value.toLowerCase()));
  // A chosen value that no record has any more stays visible, so that it can be cleared.
  const all = [...counts, ...(filter.in ?? []).filter((value) => !counts.some((item) => item.value.toLowerCase() === value.toLowerCase())).map((value) => ({ value, count: 0 }))];
  const found = all.filter(({ value }) => !find || fold(words.value(column, value)).includes(fold(find)));
  return (
    <div className="space-y-2">
      {all.length > 8 && <div className="px-2"><Input type="search" value={find} aria-label={t('ex.findValue')} placeholder={t('app.find')} onChange={(event) => setFind(event.target.value)} /></div>}
      <ul className="max-h-64 overflow-y-auto">
        {found.slice(0, SHOWN).map(({ value, count }) => (
          <li key={value}>
            <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent has-focus-visible:ring-2 has-focus-visible:ring-ring has-focus-visible:ring-inset">
              <Checkbox checked={chosen.has(value.toLowerCase())}
                onCheckedChange={(on) => onChange({ in: on === true ? [...filter.in ?? [], value] : filter.in?.filter((item) => item.toLowerCase() !== value.toLowerCase()) })} />
              <span className={value ? 'min-w-0 flex-1 truncate' : 'min-w-0 flex-1 truncate text-muted-foreground'}>{words.value(column, value)}</span>
              <span className="shrink-0 text-muted-foreground text-xs tabular-nums">{count}</span>
            </label>
          </li>
        ))}
      </ul>
      {found.length === 0 && <p className="px-2 pb-2 text-muted-foreground text-sm">{t('ex.noValues')}</p>}
      {found.length > SHOWN && <p className="px-2 pb-1 text-muted-foreground text-xs">{t('ex.andMore', { n: found.length - SHOWN })}</p>}
    </div>
  );
}
