import { SlidersHorizontal } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { Switch } from '@tuturuuu/ui/switch';
import { cn } from '@tuturuuu/utils/format';
import { type ReactNode, useId, useState } from 'react';
import { useI18n } from '../i18n';
import { asDay, type Choice, type Choices, countFilters, type FilterList, fold, type GraphFilter, NO_FILTER, toggle } from '../lib/graph-filter';
import { CollectionMark } from './collection-mark';
import { DateInput } from './date-input';
import { GraphButton, RowCount } from './graph-row';

/** Choices shown before a list gets its own search field. */
const FEW = 10;
const SPANS = [7, 30, 365];

/** Everything that narrows the graph, behind one button. Only what the data has is offered. */
export function GraphFilters({ filter, onChange, choices, nameOf, order, compact }: {
  /** In the row over the full-screen graph. */
  compact?: boolean;
  filter: GraphFilter;
  onChange: (filter: GraphFilter) => void;
  choices: Choices;
  nameOf: (list: FilterList, value: string) => string;
  order: string[];
}) {
  const { t } = useI18n();
  const id = useId();
  const count = countFilters(filter);
  const lists: { list: FilterList; title: string; find: string }[] = [
    { list: 'types', title: t('graph.type'), find: t('graph.findChoice') },
    { list: 'projects', title: t('graph.project'), find: t('graph.findProject') },
    { list: 'tags', title: t('graph.tag'), find: t('graph.findTag') },
    { list: 'statuses', title: t('graph.status'), find: t('graph.findChoice') },
    { list: 'links', title: t('graph.linkLabel'), find: t('graph.findChoice') },
  ];
  const { days } = choices;
  const since = (span: number) => { const day = new Date(); day.setDate(day.getDate() - span); return asDay(day); };
  return (
    <Popover>
      <PopoverTrigger asChild>
        {compact ? <GraphButton compact label={count ? t('graph.filtersOn', { n: count }) : t('graph.filters')}><SlidersHorizontal aria-hidden="true" />{count > 0 && <RowCount n={count} />}</GraphButton>
        : <Button type="button" variant="outline" className="relative shrink-0" aria-label={count ? t('graph.filtersOn', { n: count }) : t('graph.filters')}>
          <SlidersHorizontal aria-hidden="true" /><span className="max-sm:sr-only">{t('graph.filters')}</span>
          {count > 0 && <span className="rounded bg-primary px-1.5 text-primary-foreground text-xs tabular-nums max-sm:absolute max-sm:-top-1.5 max-sm:-right-1.5 max-sm:px-1">{count}</span>}
        </Button>}
      </PopoverTrigger>
      <PopoverContent align="end" collisionPadding={8} aria-label={t('graph.filters')}
        className="flex max-h-[min(36rem,var(--radix-popover-content-available-height))] w-[min(22rem,calc(100vw-1rem))] flex-col p-0">
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4">
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor={`${id}-linked`}>{t('graph.linkedOnly')}</Label>
            <Switch id={`${id}-linked`} checked={filter.linkedOnly} onCheckedChange={(linkedOnly) => onChange({ ...filter, linkedOnly, looseOnly: linkedOnly ? false : filter.looseOnly })} />
          </div>
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor={`${id}-loose`}>{t('graph.looseOnly')}</Label>
            <Switch id={`${id}-loose`} checked={filter.looseOnly} onCheckedChange={(looseOnly) => onChange({ ...filter, looseOnly, linkedOnly: looseOnly ? false : filter.linkedOnly })} />
          </div>
          {lists.map(({ list, title, find }) => choices[list].length > 0 && (
            <Options key={list} title={title} find={find} items={choices[list]} chosen={filter[list]} nameOf={(value) => nameOf(list, value)}
              mark={list === 'types' ? (value) => <CollectionMark order={order} id={value} className="size-3.5" /> : undefined}
              onToggle={(value) => onChange(toggle(filter, list, value))} />
          ))}
          {days && <fieldset className="space-y-2">
            <legend className="mb-2 font-medium text-sm">{t('graph.date')}</legend>
            <div className="flex flex-wrap gap-1.5">
              {SPANS.map((span) => {
                const on = !filter.to && filter.from === since(span);
                return <Chip key={span} on={on} onClick={() => onChange({ ...filter, from: on ? '' : since(span), to: '' })}>{t('graph.lastDays', { n: span })}</Chip>;
              })}
            </div>
            <div className="grid grid-cols-2 gap-2 max-[22rem]:grid-cols-1">
              {(['from', 'to'] as const).map((side) => (
                <label key={side} className="space-y-1 text-muted-foreground text-xs">
                  <span>{t(`graph.${side}`)}</span>
                  <DateInput aria-label={t(`graph.${side}`)} className="h-8 text-foreground" value={filter[side]}
                    min={side === 'to' ? filter.from || undefined : undefined} max={side === 'from' ? filter.to || undefined : undefined}
                    onChange={(day) => onChange({ ...filter, [side]: day })} />
                </label>
              ))}
            </div>
            <p className="text-muted-foreground text-xs">{t('graph.dateHint')}</p>
          </fieldset>}
        </div>
        {count > 0 && <div className="border-t p-2"><Button type="button" size="sm" variant="ghost" className="w-full" onClick={() => onChange(NO_FILTER)}>{t('graph.clearFilters')}</Button></div>}
      </PopoverContent>
    </Popover>
  );
}

function Options({ title, find, items, chosen, nameOf, mark, onToggle }: {
  title: string; find: string; items: Choice[]; chosen: string[];
  nameOf: (value: string) => string;
  mark?: (value: string) => ReactNode;
  onToggle: (value: string) => void;
}) {
  const { t } = useI18n();
  const [text, setText] = useState('');
  const needle = fold(text.trim());
  const found = needle ? items.filter((item) => fold(nameOf(item.value)).includes(needle)) : items;
  // What is switched on stays in sight, so it can be switched off.
  const shown = needle ? found.slice(0, FEW * 2) : [...items.filter((item) => chosen.includes(item.value)), ...items.filter((item) => !chosen.includes(item.value)).slice(0, FEW)];
  const more = found.length - shown.length;
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 font-medium text-sm">{title}</legend>
      {items.length > FEW && <Input type="search" value={text} placeholder={t('app.find')} aria-label={find} className="mb-2 h-8" onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Escape' && text) { setText(''); event.preventDefault(); event.stopPropagation(); } }} />}
      <div className="flex flex-wrap gap-1.5">
        {shown.map(({ value, count }) => (
          <Chip key={value} on={chosen.includes(value)} title={nameOf(value)} onClick={() => onToggle(value)}>
            {mark?.(value)}<span className="truncate">{nameOf(value)}</span><span className="text-muted-foreground tabular-nums">{count}</span>
          </Chip>
        ))}
      </div>
      {!shown.length && <p className="text-muted-foreground text-xs">{t('graph.noChoice')}</p>}
      {more > 0 && <p className="mt-1.5 text-muted-foreground text-xs">{t('graph.moreChoices', { n: more })}</p>}
    </fieldset>
  );
}

function Chip({ on, title, onClick, children }: { on: boolean; title?: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={on} title={title} onClick={onClick}
      className={cn('flex h-7 max-w-full items-center gap-1.5 rounded-md border px-2 text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring',
        on && 'border-foreground bg-secondary font-medium text-secondary-foreground')}>
      {children}
    </button>
  );
}
