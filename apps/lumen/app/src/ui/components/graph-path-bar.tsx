import { ArrowLeft, ArrowRight, Route, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { findRecords } from '../lib/graph-filter';
import type { GraphContent, GraphNode } from '../lib/graph-layout';
import type { PathStep } from '../lib/graph-path';
import { CollectionMark } from './collection-mark';
import { GraphSearch } from './graph-search';

/** The way from one record to another over the graph: choose the other end, then read the links between them. */
export function GraphPathBar({ from, to, path, nodes, filtered, order, names, labelOf, onPick, onShow, onClear, onClose }: {
  from: GraphNode;
  /** Missing until it is chosen here or on the graph. */
  to?: GraphNode;
  path: PathStep[] | null;
  nodes: GraphNode[];
  /** Some records are hidden by filters, so a way through them is not found. */
  filtered: boolean;
  order: string[];
  names: Map<string, string>;
  labelOf: (edge: GraphContent['edges'][number]) => string;
  onPick: (node: GraphNode) => void;
  /** Goes to a record on the way. */
  onShow: (node: GraphNode) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const bar = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const found = useMemo(() => findRecords(nodes, text).filter((node) => node.id !== from.id), [nodes, text, from.id]);
  const name = (node: GraphNode) => node.title || t('records.untitled');
  const end = to?.id;
  // The field takes the keyboard, and hands it on when the way is shown.
  useEffect(() => {
    if (!end) input.current?.focus({ preventScroll: true });
    else if (document.activeElement === document.body) bar.current?.focus({ preventScroll: true });
  }, [end]);
  const steps = (path?.length ?? 1) - 1;
  const summary = !to ? '' : path ? t(steps === 1 ? 'graph.pathStep' : 'graph.pathSteps', { n: steps }) : t(filtered ? 'graph.noPathFiltered' : 'graph.noPath', { a: name(from), b: name(to) });
  const mark = (node: GraphNode) => <><CollectionMark order={order} id={node.collectionId} /><span className="truncate">{name(node)}</span></>;
  return (
    <div ref={bar} role="group" tabIndex={-1} aria-label={t('graph.path')} data-slot="floating-bar" data-graph-path={to ? path ? steps : 'none' : 'pick'}
      onKeyDown={(event) => { if (event.key === 'Escape' && !event.defaultPrevented) { onClose(); event.preventDefault(); event.stopPropagation(); } }}
      className="flex min-w-0 items-center gap-(--bar-gap) rounded-(--radius-bar) bg-background p-(--bar-padding) text-sm shadow-elevation-2 outline-none ring-1 ring-border focus-visible:ring-2 focus-visible:ring-ring">
      <Route aria-hidden="true" className="ms-1.5 size-4 shrink-0 text-muted-foreground max-sm:hidden" />
      {!to ? <>
        <span className="flex min-w-0 max-w-44 items-center gap-1.5 px-1.5 font-medium" title={name(from)}>{mark(from)}</span>
        <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <GraphSearch input={input} end label={t('graph.pathTo')} value={text} onChange={setText} found={found} filtered={filtered} order={order} names={names} onPick={onPick} onClear={onClear} />
      </> : path ? <>
        <ol className="flex min-w-0 items-center gap-1 overflow-x-auto" aria-label={summary}>
          {path.map(({ node, edge }) => (
            <li key={node.id} className="flex shrink-0 items-center gap-1">
              {edge && <span className="flex items-center gap-1 text-muted-foreground text-xs">
                {edge.target.id === node.id ? null : <ArrowLeft aria-hidden="true" className="size-3.5" />}
                <span className="max-w-28 truncate">{labelOf(edge) || t('graph.directEdgeUnlabelled')}</span>
                {edge.target.id === node.id ? <ArrowRight aria-hidden="true" className="size-3.5" /> : null}
              </span>}
              <button type="button" title={name(node)} onClick={() => onShow(node)}
                className="flex h-8 max-w-44 items-center gap-1.5 rounded-(--radius-inner) px-1.5 font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">{mark(node)}</button>
            </li>
          ))}
        </ol>
        <span className="shrink-0 px-1 text-muted-foreground text-xs tabular-nums max-sm:hidden">{summary}</span>
      </> : <>
        <span className="min-w-0 px-1.5">{summary}</span>
        {filtered && <Button type="button" size="sm" variant="outline" className="h-8 shrink-0" onClick={onClear}>{t('graph.clearFilters')}</Button>}
      </>}
      <Button type="button" size="icon" variant="ghost" className="size-8 shrink-0" aria-label={t('graph.leavePath')} title={t('graph.leavePath')} onClick={onClose}><X aria-hidden="true" /></Button>
      <span role="status" className="sr-only">{summary}</span>
    </div>
  );
}
