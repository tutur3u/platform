import { ChevronDown, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { cn } from '@tuturuuu/utils/format';
import { type MouseEvent, useLayoutEffect, useRef, useState } from 'react';
import {
  CollectionBadge,
  CollectionMark,
  LinkMark,
} from '../../components/collection-mark';
import { CAPSULE, tip } from '../../components/graph-row';
import { useI18n } from '../../i18n';
import {
  type Choices,
  countFilters,
  type GraphFilter,
  NO_FILTER,
  onlyType,
  toggle,
  toggleType,
} from '../../lib/graph-filter';
import { LINK_LOOKS } from '../../lib/graph-marks';
import { fitTypes } from '../../lib/graph-types-fit';
import type { Collection } from '../../types';

/** Room for the button that clears the filters: below another bar, and beside it. */
const CLEAR = { below: 48, beside: 128 };
/** From this width on, two bars share a row. */
const SHARED = 640;
const OTHER = LINK_LOOKS.length - 1;
const ROW =
  'flex h-8 min-w-0 flex-1 items-center gap-2 rounded-(--radius-inner) px-2 text-left text-sm outline-none hover:bg-accent';
const NOTE = 'flex h-8 items-center gap-2 px-2 text-muted-foreground text-sm';

/**
 * The datasets over the map, each one a switch, with a menu for the rest and for
 * what the lines mean. Lumen's own one also looks for names in the records. It
 * asks the engine itself for that, which a page of this app can't do.
 */
export function Types({
  choices,
  filter,
  onChange,
  names,
  order,
  collections,
  looks,
  hubs,
}: {
  choices: Choices;
  filter: GraphFilter;
  onChange: (filter: GraphFilter) => void;
  names: Map<string, string>;
  order: string[];
  collections: Collection[];
  /** How the links with each label are drawn. */
  looks: ReadonlyMap<string, number>;
  /** Some records link to so many groups that their links are faint. */
  hubs: boolean;
}) {
  const { t } = useI18n();
  const bar = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const head = bar.current?.closest<HTMLElement>('[data-graph-head]');
    if (!head) return;
    // It takes what the other bar in the same row leaves.
    const measure = () => {
      const isWide = head.clientWidth >= SHARED;
      const beside = isWide
        ? (head.querySelector<HTMLElement>('[data-graph-bar]')?.offsetWidth ??
          0)
        : 0;
      const clear = isWide ? CLEAR.beside : CLEAR.below;
      setRoom(head.clientWidth - clear - (beside && beside + 8));
    };
    const sizes = new ResizeObserver(measure);
    const watch = () => {
      sizes.disconnect();
      sizes.observe(head);
      for (const item of head.children)
        if (!item.contains(bar.current)) sizes.observe(item);
      measure();
    };
    const parts = new MutationObserver(watch);
    parts.observe(head, { childList: true });
    watch();
    return () => {
      sizes.disconnect();
      parts.disconnect();
    };
  }, []);

  const counts = new Map(
    choices.types.map(({ value, count }) => [value, count])
  );
  const types = order.flatMap((id) => {
    const count = counts.get(id);
    if (count === undefined) return [];
    const isOn = !filter.types.length || filter.types.includes(id);
    const collection = collections.find((one) => one.id === id);
    return [{ id, count, name: names.get(id) ?? '', isOn, collection }];
  });
  const all = types.map(({ id }) => id);
  const { inBar, named } = fitTypes(types, room);
  const own = [...looks].filter(([, look]) => look < OTHER);
  const hasLines = own.length > 1 || hubs;
  const hasFilter = countFilters(filter) > 0;
  const press = (id: string, event: MouseEvent) => {
    const isOnly = event.altKey || event.shiftKey || event.detail === 2;
    onChange(isOnly ? onlyType(filter, id) : toggleType(filter, id, all));
  };
  const mark = ({ id, isOn, collection }: (typeof types)[number]) => (
    <span className={cn('flex', !isOn && 'opacity-35 grayscale')}>
      {collection ? (
        <CollectionBadge order={order} collection={collection} />
      ) : (
        <CollectionMark order={order} id={id} />
      )}
    </span>
  );
  if (!types.length && !hasLines && !hasFilter) return null;
  return (
    <div ref={bar} data-tip-end="" className="flex items-center gap-2">
      {hasFilter && (
        <Button
          type="button"
          size="sm"
          variant="secondary"
          className="h-9 shrink-0 rounded-full! shadow-elevation-2 @max-[640px]:order-last @max-[640px]:w-9 @max-[640px]:px-0"
          {...tip(t('graph.clearFilters'))}
          onClick={() => onChange(NO_FILTER)}
        >
          <X aria-hidden="true" />
          <span className="@max-[640px]:sr-only">
            {t('graph.clearFilters')}
          </span>
        </Button>
      )}
      <div
        role="group"
        aria-label={t('graph.legend')}
        data-slot="floating-bar"
        data-graph-types=""
        className={cn(CAPSULE, 'w-fit shrink select-none text-xs')}
      >
        {inBar.map((type) => (
          <button
            key={type.id}
            type="button"
            aria-pressed={type.isOn}
            aria-label={`${type.name}, ${type.count}`}
            {...tip(
              `${type.name}\n${t(type.isOn ? 'graph.typeHide' : 'graph.typeShow')}\n${t('graph.typeOnlyHint')}`
            )}
            onClick={(event) => press(type.id, event)}
            className={cn(
              'flex h-8 shrink-0 items-center gap-1.5 rounded-(--radius-bar-inner) px-2 outline-none hover:bg-accent focus-visible:outline-2',
              !type.isOn && 'text-muted-foreground line-through'
            )}
          >
            {mark(type)}
            {named && <span className="max-w-40 truncate">{type.name}</span>}
            <span className="tabular-nums">{type.count}</span>
          </button>
        ))}
        <Popover>
          <PopoverTrigger asChild>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 min-w-8 shrink-0 gap-1 px-2 text-xs"
              aria-label={t('graph.marks')}
              {...tip(t('graph.marks'))}
            >
              {inBar.length < types.length && (
                <span className="tabular-nums">
                  +{types.length - inBar.length}
                </span>
              )}
              <ChevronDown aria-hidden="true" />
            </Button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            collisionPadding={8}
            aria-label={t('graph.marks')}
            className="max-h-[min(32rem,var(--radix-popover-content-available-height))] w-[min(19rem,calc(100vw-1rem))] select-none space-y-3 overflow-y-auto overscroll-contain p-3"
          >
            {types.length > 0 && (
              <section>
                <h2 className="mb-1 px-2 font-medium text-sm">
                  {t('graph.type')}
                </h2>
                <ul>
                  {types.map((type) => (
                    <li key={type.id} className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-pressed={type.isOn}
                        title={t(
                          type.isOn ? 'graph.typeHide' : 'graph.typeShow'
                        )}
                        onClick={(event) => press(type.id, event)}
                        className={cn(
                          ROW,
                          'focus-visible:outline-2',
                          !type.isOn && 'text-muted-foreground'
                        )}
                      >
                        {mark(type)}
                        <span
                          className={cn(
                            'min-w-0 flex-1 truncate',
                            !type.isOn && 'line-through'
                          )}
                        >
                          {type.name}
                        </span>
                        <span className="text-muted-foreground tabular-nums">
                          {type.count}
                        </span>
                      </button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-8 px-2 text-xs"
                        aria-pressed={filter.types.length === 1 && type.isOn}
                        aria-label={t('graph.filterType', { name: type.name })}
                        onClick={() => onChange(onlyType(filter, type.id))}
                      >
                        {t('graph.typeOnly')}
                      </Button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {hasLines && (
              <section>
                <h2 className="mb-1 px-2 font-medium text-sm">
                  {t('graph.legendLinks')}
                </h2>
                <ul>
                  {own.length > 1 &&
                    own.map(([label, look]) => {
                      const isOn = filter.links.includes(label);
                      const name = label || t('graph.directEdgeUnlabelled');
                      return (
                        <li key={label} className="flex">
                          <button
                            type="button"
                            aria-pressed={isOn}
                            title={t('graph.filterLink', { name })}
                            onClick={() =>
                              onChange(toggle(filter, 'links', label))
                            }
                            className={cn(
                              ROW,
                              'focus-visible:outline-2',
                              isOn
                                ? 'bg-secondary font-medium text-secondary-foreground'
                                : filter.links.length > 0 &&
                                    'text-muted-foreground'
                            )}
                          >
                            <LinkMark look={look} />
                            <span className="truncate">{name}</span>
                          </button>
                        </li>
                      );
                    })}
                  {looks.size > own.length && (
                    <li className={NOTE}>
                      <LinkMark look={OTHER} />
                      {t('graph.otherLinks')}
                    </li>
                  )}
                  {hubs && (
                    <li className="px-2 py-1.5 text-muted-foreground text-sm">
                      <span className="flex items-center gap-2">
                        <span className="opacity-40">
                          <LinkMark look={0} />
                        </span>
                        {t('graph.hubLinks')}
                      </span>
                      <span className="mt-1 block text-xs">
                        {t('graph.hubLinksHint')}
                      </span>
                    </li>
                  )}
                </ul>
              </section>
            )}
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}
