import { ChevronDown, Layers, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { cn } from '@tuturuuu/utils/format';
import { type MouseEvent, useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { type Choices, countFilters, type GraphFilter, NO_FILTER, onlyType, toggle, toggleType } from '../lib/graph-filter';
import { LINK_LOOKS } from '../lib/graph-marks';
import { fitTypes } from '../lib/graph-types-fit';
import type { Collection } from '../types';
import { CollectionBadge, CollectionMark, LinkMark } from './collection-mark';
import { FoundNames, FoundWindow } from './organization-find';
import { CAPSULE, ROW_BUTTON, tip } from './graph-row';

/** Room kept for the button that clears the filters, so the bar stays under the pointer when it comes and goes. */
const CLEAR = [48, 128];
/** From this width on, two bars share a row. */
const SHARED = 640;

/** The types over the map, each a switch, with a menu for the rest and for what the lines mean. */
export function GraphTypes({ choices, filter, onChange, names, order, collections, looks, suggested, hubs, compact }: {
  choices: Choices; filter: GraphFilter; onChange: (filter: GraphFilter) => void; names: Map<string, string>; order: string[]; collections: Collection[];
  /** How the links with each label are drawn. */
  looks: Map<string, number>;
  /** Suggested links are on the graph. */
  suggested: boolean;
  /** Some records link to so many groups that their links are faint. */
  hubs: boolean;
  /** In the row over the full-screen graph: icons and counts only, in the space the row leaves. */
  compact?: boolean;
}) {
  const { t } = useI18n();
  const bar = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  const [open, setOpen] = useState(false);
  const [finding, setFinding] = useState(false);
  // The bar takes what the other one in the same row leaves.
  useLayoutEffect(() => {
    if (compact) {
      const own = bar.current;
      if (!own) return;
      const sizes = new ResizeObserver(() => setRoom(own.clientWidth));
      sizes.observe(own);
      setRoom(own.clientWidth);
      return () => sizes.disconnect();
    }
    const head = bar.current?.closest<HTMLElement>('[data-graph-head]');
    if (!head) return;
    const measure = () => {
      const wide = head.clientWidth >= SHARED;
      const beside = wide ? head.querySelector<HTMLElement>('[data-graph-bar]')?.offsetWidth : 0;
      setRoom(head.clientWidth - CLEAR[Number(wide)]! - (beside ? beside + 8 : 0));
    };
    const sizes = new ResizeObserver(measure);
    const watch = () => { sizes.disconnect(); sizes.observe(head); for (const item of head.children) if (!item.contains(bar.current)) sizes.observe(item); measure(); };
    const parts = new MutationObserver(watch);
    parts.observe(head, { childList: true });
    watch();
    return () => { sizes.disconnect(); parts.disconnect(); };
  }, [compact]);

  const counts = new Map(choices.types.map(({ value, count }) => [value, count]));
  const types = order.filter((id) => counts.has(id)).map((id) => ({
    id, count: counts.get(id)!, name: names.get(id) ?? '', on: !filter.types.length || filter.types.includes(id), collection: collections.find((entry) => entry.id === id),
  }));
  const all = types.map(({ id }) => id);
  const { inBar, named } = fitTypes(types, room, compact);
  // Without room for any type, the menu is one more icon.
  const only = compact && !inBar.length;
  const other = LINK_LOOKS.length - 1;
  const own = [...looks].filter(([, look]) => look < other);
  const lines = own.length > 1 || suggested || hubs;
  const press = (id: string, event: MouseEvent) => onChange(event.altKey || event.shiftKey || event.detail === 2 ? onlyType(filter, id) : toggleType(filter, id, all));
  const mark = ({ id, collection }: (typeof types)[number]) => collection ? <CollectionBadge order={order} collection={collection} /> : <CollectionMark order={order} id={id} />;
  const bare = !types.length && !lines && !countFilters(filter);
  if (bare && !compact) return null;
  const row = 'flex h-8 min-w-0 flex-1 items-center gap-2 rounded-(--radius-inner) px-2 text-left text-sm outline-none hover:bg-accent';
  return (
    <div ref={bar} data-tip-end={compact ? undefined : ''} className={cn('flex items-center gap-2', compact && 'min-w-0 flex-1')}>
    {!compact && countFilters(filter) > 0 && <Button type="button" size="sm" variant="secondary" className="h-9 shrink-0 rounded-full! shadow-elevation-2 @max-[640px]:order-last @max-[640px]:w-9 @max-[640px]:px-0" {...tip(t('graph.clearFilters'))} onClick={() => onChange(NO_FILTER)}>
      <X aria-hidden="true" /><span className="@max-[640px]:sr-only">{t('graph.clearFilters')}</span></Button>}
    {!bare && <div role="group" aria-label={t('graph.legend')} data-slot="floating-bar" data-graph-types="" data-graph-over={compact ? '' : undefined}
      onContextMenu={(event) => { event.preventDefault(); setOpen(true); }}
      className={cn(CAPSULE, 'w-fit select-none text-xs', !compact && 'shrink')}>
      {inBar.map((type) => (
        <button key={type.id} type="button" aria-pressed={type.on} aria-label={`${type.name}, ${type.count}`}
          {...tip(`${type.name}\n${t(type.on ? 'graph.typeHide' : 'graph.typeShow')}\n${t('graph.typeOnlyHint')}`)} onClick={(event) => press(type.id, event)}
          className={cn('flex h-8 shrink-0 items-center gap-1.5 rounded-(--radius-bar-inner) px-2 outline-none hover:bg-accent', !type.on && 'text-muted-foreground line-through')}>
          <span className={cn('flex', !type.on && 'opacity-35 grayscale')}>{mark(type)}</span>{named && <span className="max-w-40 truncate">{type.name}</span>}<span className="tabular-nums">{type.count}</span>
        </button>
      ))}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button type="button" size="sm" variant="ghost" className={cn('h-8 min-w-8 shrink-0 gap-1 px-2 text-xs', only && cn(ROW_BUTTON, 'min-w-0'))} aria-label={t('graph.marks')} {...tip(t('graph.marks'))}>
            {only ? <Layers aria-hidden="true" /> : <>{inBar.length < types.length && <span className="tabular-nums">+{types.length - inBar.length}</span>}<ChevronDown aria-hidden="true" /></>}</Button>
        </PopoverTrigger>
        <PopoverContent align="end" collisionPadding={8} aria-label={t('graph.marks')}
          className="max-h-[min(32rem,var(--radix-popover-content-available-height))] w-[min(19rem,calc(100vw-1rem))] select-none space-y-3 overflow-y-auto overscroll-contain p-3">
          {types.length > 0 && <section>
            <h2 className="mb-1 px-2 font-medium text-sm">{t('graph.type')}</h2>
            <ul>
              {types.map((type) => (
                <li key={type.id} className="flex items-center gap-1">
                  <button type="button" aria-pressed={type.on} title={t(type.on ? 'graph.typeHide' : 'graph.typeShow')} onClick={(event) => press(type.id, event)} className={cn(row, !type.on && 'text-muted-foreground')}>
                    <span className={cn('flex', !type.on && 'opacity-35 grayscale')}>{mark(type)}</span><span className={cn('min-w-0 flex-1 truncate', !type.on && 'line-through')}>{type.name}</span>
                    <span className="text-muted-foreground tabular-nums">{type.count}</span>
                  </button>
                  <Button type="button" size="sm" variant="ghost" className="h-8 px-2 text-xs" aria-pressed={filter.types.length === 1 && type.on} aria-label={t('graph.filterType', { name: type.name })}
                    onClick={() => onChange(onlyType(filter, type.id))}>{t('graph.typeOnly')}</Button>
                </li>
              ))}
            </ul>
          </section>}
          <FoundNames className="w-full justify-start" onOpen={() => { setOpen(false); setFinding(true); }} />
          {lines && <section>
            <h2 className="mb-1 px-2 font-medium text-sm">{t('graph.legendLinks')}</h2>
            <ul>
              {own.length > 1 && own.map(([label, look]) => {
                const on = filter.links.includes(label);
                const name = label || t('graph.directEdgeUnlabelled');
                return <li key={label} className="flex"><button type="button" aria-pressed={on} title={t('graph.filterLink', { name })} onClick={() => onChange(toggle(filter, 'links', label))}
                  className={cn(row, on ? 'bg-secondary font-medium text-secondary-foreground' : filter.links.length > 0 && 'text-muted-foreground')}><LinkMark look={look} /><span className="truncate">{name}</span></button></li>;
              })}
              {looks.size > own.length && <li className="flex h-8 items-center gap-2 px-2 text-muted-foreground text-sm"><LinkMark look={other} />{t('graph.otherLinks')}</li>}
              {suggested && <li className="flex h-8 items-center gap-2 px-2 text-muted-foreground text-sm"><LinkMark look="suggested" />{t('graph.suggestedLink')}</li>}
              {hubs && <li className="px-2 py-1.5 text-muted-foreground text-sm"><span className="flex items-center gap-2"><span className="opacity-40"><LinkMark look={0} /></span>{t('graph.hubLinks')}</span><span className="mt-1 block text-xs">{t('graph.hubLinksHint')}</span></li>}
            </ul>
          </section>}
        </PopoverContent>
      </Popover>
      <FoundWindow open={finding} onOpenChange={setFinding} />
    </div>}
    </div>
  );
}
