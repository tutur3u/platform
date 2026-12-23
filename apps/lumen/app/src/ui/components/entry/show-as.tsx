import { ChartArea, ChartColumn, ChartLine, ChartPie, GanttChart, List, SlidersHorizontal, Table } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import { chosen, firstKind, kindsFor, MAX_SERIES } from '../../lib/entry/chart-data';
import { unitName } from '../../lib/entry/numbers';
import type { ChartTable } from '../../lib/entry/table';
import type { ChartKind, Grouping, View } from '../../lib/entry/views';

const ICONS = { list: List, table: Table, timeline: GanttChart, bar: ChartColumn, line: ChartLine, area: ChartArea, pie: ChartPie };
type Look = keyof typeof ICONS;

/** How a part is shown: one offer while it is as written, then every look and its options. */
export function ShowAs({ plain, looks, first, view, onChange, options }: {
  plain: 'list' | 'table'; looks: Exclude<Look, 'list' | 'table'>[]; first: Exclude<Look, 'list' | 'table'>;
  view?: View; onChange: (view: View | null) => void;
  /** The options of what is shown, given a way to close their menu. */
  options?: (close: () => void) => ReactNode;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  // The offer is replaced by the choices and back, so the keyboard stays where it was.
  useEffect(() => {
    if (moved.current) box.current?.querySelector<HTMLElement>('[aria-pressed=true], [data-offer]')?.focus({ preventScroll: true });
    moved.current = false;
  }, [view?.as]);
  const show = (look: Look) => {
    moved.current = true;
    onChange(look === 'list' || look === 'table' ? null : look === 'timeline' ? { as: look } : { ...(view && view.as !== 'timeline' && view), as: look });
  };
  const Offer = ICONS[first];
  return (
    <div ref={box} role="group" aria-label={t('entry.showAs')} className="flex flex-wrap items-center gap-0.5">
      {!view ? (
        <Button type="button" data-offer size="sm" variant="ghost" className="-ml-2 h-7 text-muted-foreground" onClick={() => show(first)}>
          <Offer aria-hidden="true" className="size-4" />{t(plain === 'list' ? 'entry.asTimeline' : 'entry.asChart')}
        </Button>
      ) : <>
        {[plain, ...looks].map((look) => {
          const Icon = ICONS[look];
          return <Button key={look} type="button" size="icon" variant={view.as === look ? 'secondary' : 'ghost'} className="size-7" aria-pressed={view.as === look}
            aria-label={t(`entry.view.${look}`)} title={t(`entry.view.${look}`)} onClick={() => view.as !== look && show(look)}><Icon aria-hidden="true" className="size-4" /></Button>;
        })}
        {options && (
          <DropdownMenu open={open} onOpenChange={setOpen}>
            <DropdownMenuTrigger asChild>
              <Button type="button" size="icon" variant="ghost" className="ml-1 size-7 text-muted-foreground" aria-label={t('entry.options')} title={t('entry.options')}><SlidersHorizontal aria-hidden="true" className="size-4" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">{options(() => setOpen(false))}</DropdownMenuContent>
          </DropdownMenu>
        )}
      </>}
    </div>
  );
}

export function TimelineOptions({ view, onChange, onFold }: { view: Extract<View, { as: 'timeline' }>; onChange: (view: View) => void; onFold?: (open: boolean) => void }) {
  const { t } = useI18n();
  return <>
    <DropdownMenuLabel>{t('entry.group')}</DropdownMenuLabel>
    <DropdownMenuRadioGroup value={view.group ?? 'auto'} onValueChange={(group) => onChange({ ...view, group: group as Grouping })}>
      {(['auto', 'month', 'year'] as const).map((group) => <DropdownMenuRadioItem key={group} value={group}>{t(`entry.group.${group}`)}</DropdownMenuRadioItem>)}
    </DropdownMenuRadioGroup>
    <DropdownMenuSeparator />
    <DropdownMenuLabel>{t('entry.order')}</DropdownMenuLabel>
    <DropdownMenuRadioGroup value={view.oldest ? 'oldest' : 'newest'} onValueChange={(order) => onChange({ ...view, oldest: order === 'oldest' })}>
      <DropdownMenuRadioItem value="newest">{t('entry.newest')}</DropdownMenuRadioItem>
      <DropdownMenuRadioItem value="oldest">{t('entry.oldest')}</DropdownMenuRadioItem>
    </DropdownMenuRadioGroup>
    {onFold && <>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => onFold(true)}>{t('entry.openAll')}</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => onFold(false)}>{t('entry.foldAll')}</DropdownMenuItem>
    </>}
  </>;
}

/** Which columns are drawn. One with another unit replaces the others, since one axis can only mean one thing. */
export function ChartOptions({ table, view, onChange }: { table: ChartTable; view: Extract<View, { as: ChartKind }>; onChange: (view: View) => void }) {
  const { t } = useI18n();
  const shown = chosen(table, view);
  const pick = (column: number) => {
    const item = table.series.find((series) => series.column === column)!;
    if (view.as === 'pie') return onChange({ ...view, columns: [column] });
    if (shown.some((series) => series.column === column)) return shown.length > 1 && onChange({ ...view, columns: shown.filter((series) => series.column !== column).map((series) => series.column) });
    const same = shown.filter((series) => unitName(series.unit) === unitName(item.unit)).map((series) => series.column);
    onChange({ ...view, columns: [...same.slice(0, MAX_SERIES - 1), column] });
  };
  return <>
    <DropdownMenuLabel>{t('entry.columns')}</DropdownMenuLabel>
    {table.series.map((series) => (
      <DropdownMenuCheckboxItem key={series.column} checked={shown.includes(series)} onSelect={(event) => event.preventDefault()} onCheckedChange={() => pick(series.column)}>
        <span className="min-w-0 [overflow-wrap:anywhere]">{series.name}{unitName(series.unit) && ` (${unitName(series.unit)})`}</span>
      </DropdownMenuCheckboxItem>
    ))}
  </>;
}

export const chartLooks = (table: ChartTable) => ({ looks: kindsFor(table), first: firstKind(table) });
