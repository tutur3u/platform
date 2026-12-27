import { useVirtualizer } from '@tanstack/react-virtual';
import { ChevronDown, ChevronRight } from '@tuturuuu/icons/lucide';
import { cn } from '@tuturuuu/utils/format';
import { type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { type Place, softens, takePlaces, waysOf } from '../lib/list-motion';
import { mayMove } from '../lib/motion';
import { useDensity } from '../settings-api';
import './virtual-table.css';

/** Rows under a heading that opens and closes them. */
export interface ListGroup<Row> { key: string; label: string; rows: Row[]; open: boolean }

/** How far the chat bubble reaches up from the window's lower edge, with some air. */
const BUBBLE = 72;
const ROW_HEIGHTS = { comfortable: 44, compact: 34 } as const;

/** What makes a row the same one after the list has changed. */
const keyOf = (row: unknown) => typeof row === 'object' && row !== null && 'id' in row ? row.id : row;

/** Up and Down move between the rows' titles, wherever the page keeps its list. */
export function moveBetweenRows(event: KeyboardEvent<HTMLElement>) {
  if ((event.key !== 'ArrowDown' && event.key !== 'ArrowUp') || !(event.target instanceof HTMLElement) || !event.target.matches('.row-title')) return;
  const titles = [...event.currentTarget.querySelectorAll<HTMLElement>('.row-title')];
  const next = titles[titles.indexOf(event.target) + (event.key === 'ArrowDown' ? 1 : -1)];
  if (!next) return;
  event.preventDefault();
  next.focus();
}

/**
 * A table that draws only the rows in view, with a heading that stays and optional groups. Cells marked `list-pinned` stay
 * at the left when it scrolls sideways, and a row's `data-row` says how it is shaded.
 */
export function VirtualTable<Row>({ rows, groups, onToggle, columns, fill, goTo, label, head, children }: {
  rows: Row[]; groups?: ListGroup<Row>[]; onToggle?: (key: string) => void;
  /** How many columns a group's heading spans. */
  columns: number;
  /** The table takes the space that is left and scrolls by itself. Otherwise the page scrolls, never both. */
  fill: boolean;
  /** The item it opens at. It moves there once, so sorting and filtering afterwards stay where they are. */
  goTo?: number;
  label: string;
  head: ReactNode;
  /** One row, with the height it should have. */
  children: (row: Row, height: string) => ReactNode;
}) {
  const density = useDensity();
  const items = useMemo(() => groups ? groups.flatMap((group): ({ group: ListGroup<Row> } | { row: Row })[] =>
    [{ group }, ...(group.open ? group.rows.map((row) => ({ row })) : [])]) : rows.map((row) => ({ row })), [rows, groups]);
  const scroller = useRef<HTMLDivElement>(null);
  const [margin, setMargin] = useState(0);
  const [wide, setWide] = useState(false);
  const [low, setLow] = useState(false);
  useLayoutEffect(() => {
    const table = scroller.current;
    const page = table?.closest('main');
    if (!table || !page) return;
    const measure = () => {
      setMargin(fill ? 0 : Math.round(table.getBoundingClientRect().top - page.getBoundingClientRect().top + page.scrollTop));
      // Its last row can then scroll above the chat bubble.
      setLow(table.getBoundingClientRect().top + (table.firstElementChild?.clientHeight ?? 0) > window.innerHeight - BUBBLE);
      setWide(table.scrollWidth > table.clientWidth + 1);
    };
    const observer = new ResizeObserver(measure);
    for (const element of [page, page.firstElementChild, table, table.firstElementChild]) if (element) observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, [fill]);
  const virtual = useVirtualizer({
    count: items.length,
    getScrollElement: () => fill ? scroller.current : scroller.current?.closest('main') ?? null,
    scrollMargin: margin,
    estimateSize: () => ROW_HEIGHTS[density],
    overscan: 12,
  });
  const aim = useRef<number>(undefined);
  useEffect(() => {
    if (goTo === undefined || goTo < 0 || aim.current !== undefined) return;
    aim.current = goTo;
    virtual.scrollToIndex(goTo, { align: 'center' });
  }, [goTo, virtual]);
  const drawn = virtual.getVirtualItems();
  const body = useRef<HTMLTableSectionElement>(null);
  const last = useRef<{ places: Map<unknown, Place>; density: string }>(undefined);
  // Every row is as high as the others, so its place follows from its number and nothing has to be measured.
  useLayoutEffect(() => {
    const places = new Map(items.map((entry, index) => ['group' in entry ? `group:${entry.group.key}` : keyOf(entry.row), { x: 0, y: index * ROW_HEIGHTS[density] }]));
    const before = last.current;
    last.current = { places, density };
    if (!before?.places.size || before.density !== density || !mayMove()) return;
    const rows = [...body.current?.querySelectorAll<HTMLElement>(':scope > tr:not([aria-hidden])') ?? []];
    if (rows.length !== drawn.length) return;
    const { startIndex = 0, endIndex = -1 } = virtual.range ?? {};
    const keys = [...places.keys()];
    const shown = new Map(drawn.flatMap(({ index }, at) => index >= startIndex && index <= endIndex ? [[keys[index], rows[at]!] as const] : []));
    const now = new Map([...shown.keys()].map((key) => [key, places.get(key)!]));
    // A shorter list may have scrolled the page back at the same moment.
    const scrolled = (virtual.scrollElement?.scrollTop ?? 0) - (virtual.scrollOffset ?? 0);
    takePlaces([...waysOf(before.places, now, () => true, scrolled)].map(([key, way]) => [shown.get(key)!, way]), shown.size);
  }, [items]);
  const top = drawn[0] ? drawn[0].start - margin : 0;
  const bottom = virtual.getTotalSize() - (drawn.at(-1) ? drawn.at(-1)!.end - margin : 0);
  const height = density === 'compact' ? 'h-8.5' : 'h-11';
  return (
    <div ref={scroller} data-keeps-scroll={fill ? '' : undefined} onKeyDown={moveBetweenRows} onScroll={(event) => event.currentTarget.toggleAttribute('data-shifted', event.currentTarget.scrollLeft > 0)}
      className={cn('rounded-lg border bg-card', fill ? 'min-h-0 overflow-auto' : wide ? 'overflow-x-auto overflow-y-hidden' : 'overflow-clip', fill && low && 'pb-16')}>
      <table className="w-full caption-bottom border-separate border-spacing-0 text-sm" aria-label={label} aria-rowcount={items.length + 1}>
        <thead className="sticky top-0 z-10 bg-card">{head}</thead>
        <tbody ref={body}>
          {top > 0 && <tr aria-hidden="true"><td height={top} className="p-0" /></tr>}
          {drawn.map((item) => {
            const entry = items[item.index];
            if (!entry) return null;
            if ('row' in entry) return children(entry.row, height);
            const { group } = entry;
            return (
              <tr key={`group:${group.key}`} className={height}>
                <th scope="colgroup" colSpan={columns} className="border-b bg-muted/60 px-3 py-0 text-left font-medium">
                  <GroupToggle group={group} onToggle={() => onToggle?.(group.key)} />
                </th>
              </tr>
            );
          })}
          {bottom > 0 && <tr aria-hidden="true"><td height={bottom} className="p-0" /></tr>}
        </tbody>
      </table>
    </div>
  );
}

export function GroupToggle<Row>({ group, onToggle }: { group: ListGroup<Row>; onToggle: () => void }) {
  const Icon = group.open ? ChevronDown : ChevronRight;
  return (
    <button type="button" aria-expanded={group.open} onClick={onToggle}
      className="sticky left-3 inline-flex max-w-[min(100%,80vw)] items-center gap-1.5 rounded-sm py-1 text-sm">
      <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" /><span className="truncate" title={group.label}>{group.label}</span>
      <span ref={softens} className="font-normal text-muted-foreground text-xs tabular-nums">{group.rows.length}</span>
    </button>
  );
}
