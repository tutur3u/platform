import { useQuery } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import type { Size, Target } from '../lib/graph-camera';
import type { GraphLayout, PlacedGroup, PlacedNode } from '../lib/graph-layout';
import { plainValue } from '../lib/records';
import type { Collection } from '../types';
import { CollectionBadge, CollectionMark, LinkMark } from './collection-mark';
import { useDates } from './date-text';
import { recordQuery } from './conversation-record';
import { startInLine } from '../../domain/value-lists';
import { valueList } from '../lib/value-list';
import { ValueBadges } from './value-chips';

/** A pointer that only passes by does not look up the text of a record. */
const REST = 220;

/** What the record or bubble under the pointer is. It keeps to the side with room and never takes the pointer. */
export function GraphTooltip({ target, layout, anchor, avoid, size, order, collections, links, live, groupName, top = 0, onPlace }: {
  /** The height of what lies over the top edge. */
  top?: number;
  target: Target;
  layout: GraphLayout;
  /** Where the target is and how far to stay away. */
  anchor: { x: number; y: number; r: number };
  /** The points it should not cover. */
  avoid: { x: number; y: number }[];
  live: boolean;
  groupName: (group: PlacedGroup) => string;
  size: Size;
  order: string[];
  collections: Collection[];
  links: (count: number) => string;
  /** It has a new place, so the names around it need one too. */
  onPlace: (place: string) => void;
}) {
  const dates = useDates();
  const { t, collectionName, fieldLabel, optionLabel } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const [own, setOwn] = useState({ width: 260, height: 96 });
  useLayoutEffect(() => {
    const { offsetWidth: width, offsetHeight: height } = ref.current!;
    if (width !== own.width || height !== own.height) setOwn({ width, height });
  });
  const gap = anchor.r + 10;
  const [middle, center] = [anchor.y - own.height / 2, anchor.x - own.width / 2];
  // The side that covers the fewest of the linked points, and never the target itself.
  const sides = [[anchor.x + gap, middle], [anchor.x - gap - own.width, middle], [center, anchor.y - gap - own.height], [center, anchor.y + gap],
    [anchor.x + gap, anchor.y - gap - own.height], [anchor.x + gap, anchor.y + gap], [anchor.x - gap - own.width, anchor.y - gap - own.height], [anchor.x - gap - own.width, anchor.y + gap]]
    .map(([x, y], index) => {
      const at = { x: Math.max(6, Math.min(size.width - own.width - 6, x!)), y: Math.max(top + 6, Math.min(size.height - own.height - 6, y!)) };
      const holds = (point: { x: number; y: number }, room: number) => point.x > at.x - room && point.x < at.x + own.width + room && point.y > at.y - room && point.y < at.y + own.height + room;
      return { ...at, cost: avoid.filter((point) => holds(point, 8)).length + (holds(anchor, anchor.r) ? 1_000 : 0) + index * 0.01 };
    });
  const { x: left, y: shownTop } = sides.reduce((best, side) => side.cost < best.cost ? side : best);
  const place = [left, shownTop, own.width, own.height].join();
  useLayoutEffect(() => onPlace(place), [place, onPlace]);
  const nameOf = (id: string) => {
    const collection = collections.find((item) => item.id === id);
    return collection ? collectionName(collection) : '';
  };

  let body;
  if (target.kind === 'node') {
    const { node } = target;
    const collection = collections.find((item) => item.id === node.collectionId);
    const kinds = linkKinds(layout, node);
    const field = node.date ? collection?.fields.find((item) => item.type === 'date') : undefined;
    const rows: [string, string][] = [];
    if (node.status) rows.push([t('graph.status'), optionLabel(collection, node.status)]);
    if (node.date) rows.push([collection && field ? fieldLabel(collection, field) : t('graph.date'), dates.full(node.date)]);
    if (node.updatedAt) rows.push([t('graph.edited'), dates.full(node.updatedAt)]);
    body = <>
      <p className="line-clamp-6 break-words font-semibold">{node.title || t('records.untitled')}</p>
      {live && collection && <Summary key={node.id} id={node.id} collection={collection} />}
      <p className="flex items-center gap-1.5 text-muted-foreground text-xs">{collection ? <CollectionBadge order={order} collection={collection} /> : <CollectionMark order={order} id={node.collectionId} className="size-3.5" />}{nameOf(node.collectionId)} · {node.degree ? links(node.degree) : t('graph.loose')}</p>
      {rows.length > 0 && <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
        {rows.map(([name, value]) => <div key={name} className="contents"><dt className="text-muted-foreground">{name}</dt><dd className="truncate">{value}</dd></div>)}
      </dl>}
      {kinds.length > 0 && <ul className="space-y-0.5 text-xs">
        {kinds.slice(0, 5).map(({ words, look, count }) => <li key={words} className="flex items-center gap-1.5"><LinkMark look={look} /><span className="min-w-0 flex-1 truncate">{words}</span><span className="tabular-nums">{count}</span></li>)}
      </ul>}
      {layout.hubs.has(node.id) && <p className="max-w-72 text-muted-foreground text-xs">{t('graph.hubLinksHint')}</p>}
    </>;
  } else {
    const members = target.kind === 'group' ? target.group.members : layout.loose?.members ?? [];
    const counts = new Map<string, number>();
    for (const node of members) counts.set(node.collectionId, (counts.get(node.collectionId) ?? 0) + 1);
    body = <>
      <p className="line-clamp-6 break-words font-semibold">{target.kind === 'group' ? groupName(target.group) : t('graph.loose')}</p>
      <p className="text-muted-foreground text-xs">{t('graph.records', { n: members.length })}</p>
      <ul className="space-y-0.5 text-xs">
        {[...counts].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([id, count]) => <li key={id} className="flex items-center gap-1.5">
          <CollectionMark order={order} id={id} className="size-3.5" /><span className="min-w-0 flex-1 truncate">{nameOf(id)}</span><span className="tabular-nums">{count}</span></li>)}
      </ul>
    </>;
  }
  return (
    <div ref={ref} role="tooltip" data-graph-tooltip="" data-graph-over="" className="pointer-events-none absolute z-10 w-max max-w-80 space-y-1.5 rounded-lg border bg-popover px-3 py-2 text-popover-foreground text-sm shadow-md"
      style={{ left, top: shownTop }}>
      {body}
    </div>
  );
}

/** What the links of a record say, the most frequent first. */
function linkKinds(layout: GraphLayout, node: PlacedNode) {
  const kinds = new Map<string, { words: string; look: number; count: number }>();
  for (const { source, target, words, style = 0 } of layout.edges) {
    if (!words || (source.id !== node.id && target.id !== node.id)) continue;
    const kind = kinds.get(words);
    if (kind) kind.count++; else kinds.set(words, { words, look: style, count: 1 });
  }
  return [...kinds.values()].sort((a, b) => b.count - a.count);
}

/** The first words of a record's text, once the pointer has rested on it. Its line is there from the start, so nothing moves. */
function Summary({ id, collection }: { id: string; collection: Collection }) {
  const [rested, setRested] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setRested(true), REST);
    return () => clearTimeout(timer);
  }, []);
  const fields = collection.fields.slice(1).filter((field) => field.type === 'longtext' || (field.type === 'text' && field.key !== 'tags'));
  const record = useQuery({ ...recordQuery(id), enabled: rested && fields.length > 0, staleTime: 30_000, retry: false });
  if (!fields.length) return null;
  const data = record.data?.data;
  const first = data && fields.map((field) => ({ field, text: startInLine(collection.id, field.key, plainValue(field, data[field.key]), 90) })).find(({ text }) => text);
  const list = first && valueList(collection.id, first.field.key, data[first.field.key]);
  return <div className="min-h-5 max-w-72 truncate text-muted-foreground text-xs">{list?.values.length ? <ValueBadges list={list} room={40} /> : first?.text}</div>;
}
