import { ArrowDownUp, Bookmark, ChartColumn, LayoutGrid, Rows3, Search, SquareStack, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { Input } from '@tuturuuu/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { toast } from '@tuturuuu/ui/sonner';
import { cn } from '@tuturuuu/utils/format';
import { type FormEvent, type ReactNode, type Ref, useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import { type Column, groupColumns, type ListSearch } from '../../lib/explorer-query';
import { useColumnWords } from '../../lib/list-state';
import { type SavedView, sameView, saveView, useSavedViews, VIEW_LIMIT, VIEW_NAME } from '../../lib/saved-views';
import { FilterMenu } from './filter-menu';

export interface Chip { key: string; label: string; clear: () => void }

/** Search, filters, order, groups and the way records are shown, with what is on listed below as chips. */
export function ListToolbar<Row>({ columns, rows, search, onChange, cards, totals, order, chips = [], view, input, children }: {
  columns: Column<Row>[];
  /** What the filters choose from: every record that matches the words. */
  rows: Row[];
  search: ListSearch;
  onChange: (part: ListSearch) => void;
  cards: boolean;
  /** Whether totals are shown in place of the records. Left out where there are none to show. */
  totals?: boolean;
  /** What the order is called when no column was chosen. */
  order: string;
  /** Filters of the page's own. */
  chips?: Chip[];
  view: Pick<SavedView, 'collection' | 'search'>;
  input?: Ref<HTMLInputElement>;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const words = useColumnWords();
  const sort = search.sort?.replace(/^-/, '');
  const down = search.sort?.startsWith('-') ?? false;
  const sorted = columns.find((column) => column.key === sort);
  const groupable = groupColumns(rows, columns);
  const grouped = columns.find((column) => column.key === search.group);
  const active: Chip[] = [
    ...chips,
    ...columns.flatMap((column) => {
      const filter = search.f?.[column.key];
      return filter ? [{ key: column.key, label: `${column.label}: ${words.filter(column, filter)}`, clear: () => {
        const { [column.key]: _, ...rest } = search.f!;
        onChange({ f: Object.keys(rest).length ? rest : undefined });
      } }] : [];
    }),
  ];
  return (
    <div className="shrink-0 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput value={search.q ?? ''} onChange={(q) => onChange({ q: q || undefined })} input={input} />
        <FilterMenu columns={columns} rows={rows} filters={search.f} onChange={(f) => onChange({ f })} />
        {!totals && <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant={sorted ? 'secondary' : 'outline'} size="sm" className="h-9 max-w-56" title={t('ex.sort')} aria-label={`${t('ex.sort')}: ${sorted?.label ?? order}`}>
              <ArrowDownUp aria-hidden="true" /><span className="truncate max-sm:sr-only">{sorted?.label ?? t('ex.sort')}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-h-96 w-60 overflow-y-auto">
            <DropdownMenuRadioGroup value={sort ?? ''} onValueChange={(key) => {
              const column = columns.find((item) => item.key === key);
              onChange({ sort: column && (column.kind === 'date' || column.kind === 'number' ? `-${key}` : key) });
            }}>
              <Radio value="" label={order} />
              {columns.map((column) => <Radio key={column.key} value={column.key} label={column.label} />)}
            </DropdownMenuRadioGroup>
            {sorted && <>
              <DropdownMenuSeparator />
              <DropdownMenuRadioGroup value={down ? 'down' : 'up'} onValueChange={(way) => onChange({ sort: way === 'down' ? `-${sort}` : sort })}>
                <Radio value="up" label={t(sorted.kind === 'date' ? 'ex.oldFirst' : sorted.kind === 'number' ? 'ex.lowFirst' : 'ex.firstToLast')} />
                <Radio value="down" label={t(sorted.kind === 'date' ? 'ex.newFirst' : sorted.kind === 'number' ? 'ex.highFirst' : 'ex.lastToFirst')} />
              </DropdownMenuRadioGroup>
            </>}
          </DropdownMenuContent>
        </DropdownMenu>}
        {!totals && <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant={grouped ? 'secondary' : 'outline'} size="sm" className="h-9 max-w-56" title={t('ex.group')} aria-label={grouped ? `${t('ex.group')}: ${grouped.label}` : t('ex.group')}>
              <SquareStack aria-hidden="true" /><span className="truncate max-sm:sr-only">{grouped?.label ?? t('ex.group')}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-h-96 w-60 overflow-y-auto">
            <DropdownMenuRadioGroup value={search.group ?? ''} onValueChange={(key) => onChange({ group: key || undefined })}>
              <Radio value="" label={t('ex.noGroup')} />
              {groupable.map((column) => <Radio key={column.key} value={column.key} label={column.label} />)}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>}
        {children}
        <div className="ml-auto flex items-center gap-2">
          <SaveView view={view} />
          <div role="group" aria-label={t('ex.layout')} data-segments="outline" className="flex">
            {([[!cards && !totals, 'table', Rows3, 'ex.table'], [cards && !totals, 'cards', LayoutGrid, 'ex.cards'], ...(totals === undefined ? [] : [[totals, 'totals', ChartColumn, 'fin.totals'] as const])] as const).map(([on, as, Icon, label]) => (
              <button key={as} type="button" aria-pressed={on} aria-label={t(label)} title={t(label)} onClick={() => onChange({ as })}
                className="grid size-7.5 place-content-center text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-secondary aria-pressed:text-foreground">
                <Icon aria-hidden="true" className="size-4" />
              </button>
            ))}
          </div>
        </div>
      </div>
      {active.length > 0 && (
        <ul aria-label={t('ex.activeFilters')} className="flex flex-wrap items-center gap-1.5">
          {active.map(({ key, label, clear }) => (
            <li key={key} className="flex min-w-0 max-w-full items-center rounded-md bg-secondary pl-2 text-secondary-foreground text-xs">
              <span className="min-w-0 truncate" title={label}>{label}</span>
              <button type="button" onClick={clear} aria-label={t('ex.clearFilter', { name: label })} title={t('ex.clearFilter', { name: label })}
                className="grid size-7 shrink-0 place-content-center rounded-md hover:bg-background/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><X aria-hidden="true" className="size-3.5" /></button>
            </li>
          ))}
          {active.length > 1 && <li><Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => { for (const chip of chips) chip.clear(); onChange({ f: undefined }); }}>{t('ex.clearAll')}</Button></li>}
        </ul>
      )}
    </div>
  );
}

const Radio = ({ value, label }: { value: string; label: string }) =>
  <DropdownMenuRadioItem value={value} title={label}><span className="truncate">{label}</span></DropdownMenuRadioItem>;

/** Typed words reach the address after a pause, and an address opened from elsewhere reaches the box. */
function SearchInput({ value, onChange, input }: { value: string; onChange: (value: string) => void; input?: Ref<HTMLInputElement> }) {
  const { t } = useI18n();
  const [text, setText] = useState(value);
  const [seen, setSeen] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  if (value !== seen) {
    setSeen(value);
    if (value !== text.trim()) setText(value);
  }
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <div className="relative min-w-0 grow basis-full sm:max-w-xs sm:basis-44">
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
      <Input ref={input} type="search" className="h-9 pl-8" value={text} placeholder={t('app.find')} aria-label={t('records.search')} aria-keyshortcuts="/"
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => onChange(next.trim()), 200);
        }} />
    </div>
  );
}

function SaveView({ view }: { view: Pick<SavedView, 'collection' | 'search'> }) {
  const { t } = useI18n();
  const views = useSavedViews();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const full = views.length >= VIEW_LIMIT;
  const same = views.find((item) => sameView(item, view.collection, view.search));
  if (!Object.values(view.search).some((value) => value !== undefined)) return null;
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    const saved = saveView({ ...view, name });
    setOpen(false);
    setName('');
    toast.success(t('ex.viewSaved', { name: saved.name }));
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className="h-9" disabled={Boolean(same)} title={same ? t('ex.viewIs', { name: same.name }) : t('ex.saveView')} aria-label={t('ex.saveView')}>
          <Bookmark aria-hidden="true" className={cn(same && 'fill-current')} /><span className="max-2xl:sr-only">{t('ex.saveView')}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72">
        {full ? <p className="text-sm">{t('ex.viewLimit', { n: VIEW_LIMIT })}</p> : (
          <form onSubmit={save} className="space-y-3">
            <p className="text-muted-foreground text-sm">{t('ex.saveViewHint')}</p>
            <div className="flex gap-2">
              <Input autoFocus value={name} maxLength={VIEW_NAME} aria-label={t('ex.viewName')} placeholder={t('ex.viewName')} onChange={(event) => setName(event.target.value)} />
              <Button type="submit" size="sm" className="h-9" disabled={!name.trim()}>{t('app.save')}</Button>
            </div>
          </form>
        )}
      </PopoverContent>
    </Popover>
  );
}
