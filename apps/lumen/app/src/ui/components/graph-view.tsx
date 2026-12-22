import { useQuery } from '@tanstack/react-query';
import { GraphContext } from './graph-context';
import { Search, Sparkles } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { Switch } from '@tuturuuu/ui/switch';
import { useId, useMemo, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { collectionTone, layoutGraph, type PlacedNode } from '../lib/graph-layout';
import { GraphReview } from './graph-review';
import { useGraphReview, explain } from '../graph-review';
import { mergeDirectEdges } from '../lib/graph-relationships';
import { relationshipEdgesQuery } from '../learning-api';
import { GraphEmpty, type GraphEmptyReason, UnlinkedNotice } from './graph-empty';
import { collectionsQuery, graphQuery } from '../queries';
import { RelationshipTimeline, useRelationshipFrame } from './history-timeline';
import { GraphCanvas } from './graph-canvas';
import { ErrorState } from './error-state';

const ALL = '__all__';
export function GraphView() {
  const { t, collectionName } = useI18n();
  const ids = useId();
  const [selection, setSelection] = useState<PlacedNode>();
  const opener = useRef<HTMLElement | SVGElement | null>(null);
  const [collection, setCollection] = useState('');
  const [linkedOnly, setLinkedOnly] = useState(false);
  const [suggest, setSuggest] = useState(false);
  const [find, setFind] = useState('');
  const [hover, setHover] = useState<string | null>(null);
  const collections = useQuery(collectionsQuery);
  const graph = useQuery(graphQuery(collection || undefined));
  const direct = useQuery(relationshipEdgesQuery(collection || undefined));
  const history = useRelationshipFrame({ collection: collection || undefined });
  const frame = history.at !== undefined ? history.query.data : undefined;
  const live = history.at === undefined;
  const displayed = useMemo(
    () => frame ? { ...frame.graph, edges: frame.edges } : !live ? undefined : graph.data && mergeDirectEdges(graph.data, direct.data?.edges ?? []),
    [frame, graph.data, direct.data, live]
  );
  const review = useGraphReview(collection,live && !!graph.data);
  const findings = live ? review.report.data?.items : undefined;
  const suggestions = useMemo(() => suggest && findings ? findings.flatMap(item => item.kind==='connect' && item.right
    ? [{source:item.left.id,target:item.right.id,words:[...new Set(item.evidence.map(e=>explain(e,t)))]}] : []) : undefined,[suggest,findings,t]);
  function accept(a:PlacedNode,b:PlacedNode) {
    const match = findings?.find(item => item.kind==='connect' && ((item.left.id===a.id && item.right?.id===b.id) || (item.left.id===b.id && item.right?.id===a.id)));
    if (match) review.act({action:'apply',keys:[match.key]});
  }
  const layout = useMemo(
    () => (displayed ? layoutGraph(displayed, { linkedOnly, suggestions }) : null),
    [displayed, linkedOnly, suggestions]
  );
  const total = displayed?.nodes.length ?? 0;
  const empty: GraphEmptyReason | null = !displayed || layout?.nodes.length
    ? null
    : total > 0
      ? { kind: 'filtered', hidden: total, onShowAll: () => setLinkedOnly(false) }
      : collection
        ? { kind: 'collectionEmpty', onShowAll: () => setCollection('') }
        : { kind: 'noRecords' };
  const order = useMemo(() => (collections.data ?? []).map((item) => item.id), [collections.data]);
  const names = useMemo(
    () => new Map((collections.data ?? []).map((item) => [item.id, collectionName(item)])),
    [collections.data, collectionName]
  );
  const needle = find.trim().toLowerCase();
  const matches = useMemo(
    () => (layout && needle ? new Set(layout.nodes.filter((node) => node.title.toLowerCase().includes(needle)).map((node) => node.id)) : null),
    [layout, needle]
  );
  const open = (node: PlacedNode, target?: SVGGElement) => {
    const element = target ?? document.activeElement;
    opener.current = element instanceof HTMLElement || element instanceof SVGElement ? element : null;
    setHover(null);
    setSelection(node);
  };

  return (
    <div id="guide-graph" className="mx-auto flex h-full w-full max-w-6xl flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-semibold text-2xl tracking-tight">{t('graph.title')}</h1>
          {graph.data && (
            <p className="text-muted-foreground text-sm">
              {t('graph.summary', { nodes: layout?.nodes.length ?? 0, edges: layout?.edges.length ?? 0 })}
              {layout && layout.nodes.length < total ? ` · ${t('graph.hidden', { n: total - layout.nodes.length })}` : ''}
              {layout && live && suggest ? ` · ${t('graph.suggestedCount', { n: layout.suggested.length })}` : ''}
              {graph.data.truncated ? ` ${t('graph.truncated')}` : ''}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="-translate-y-1/2 absolute top-1/2 left-2.5 size-4 text-muted-foreground" aria-hidden="true" />
            <Input
              value={find}
              onChange={(event) => setFind(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.repeat || event.key !== 'Enter' || !layout || !matches?.size) return;
                const first = layout.nodes.find((node) => matches.has(node.id));
                if (!first) return;
                event.preventDefault();
                event.stopPropagation();
                open(first);
              }}
              placeholder={t('graph.find')}
              aria-label={t('graph.find')}
              className="w-48 pl-8"
            />
          </div>
          <Select value={collection || ALL} onValueChange={(value) => setCollection(value === ALL ? '' : value)}>
            <SelectTrigger className="w-44" aria-label={t('graph.collection')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('graph.allCollections')}</SelectItem>
              {(collections.data ?? []).map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  {collectionName(item)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="flex items-center gap-2">
            <Switch id={`${ids}-linked`} checked={linkedOnly} onCheckedChange={setLinkedOnly} />
            <Label htmlFor={`${ids}-linked`}>{t('graph.linkedOnly')}</Label>
          </div>
          {live && <div className="flex items-center gap-2">
            <Switch id={`${ids}-suggest`} checked={suggest} onCheckedChange={setSuggest} />
            <Label htmlFor={`${ids}-suggest`} className="flex items-center gap-1.5">
              <Sparkles className="size-3.5 text-muted-foreground" aria-hidden="true" />
              {t('review.lines')}
            </Label>
          </div>}
          {live && <GraphReview key={collection} review={review} collection={collection} names={names} />}
        </div>
      </div>

      <RelationshipTimeline history={history} paused={Boolean(selection)} />
      {selection && layout && (live || frame) && (
        <GraphContext onAccept={accept} initial={selection} layout={layout} collections={collections.data ?? []} frame={frame}
          close={() => setSelection(undefined)} returnFocus={() => opener.current?.focus({ preventScroll: true })} />
      )}
      {!live && history.query.isError ? (
        <ErrorState error={history.query.error} onRetry={() => void history.query.refetch()} />
      ) : graph.isPending || (!live && !frame) ? (
        <Skeleton className="min-h-96 flex-1 rounded-lg" />
      ) : graph.isError ? (
        <ErrorState error={graph.error} onRetry={() => void graph.refetch()} />
      ) : empty || !layout ? (
        <GraphEmpty reason={empty ?? { kind: 'noRecords' }} />
      ) : (
        <>
        {live && !layout.edges.length && !suggest && <UnlinkedNotice onSuggest={() => setSuggest(true)} />}
        <GraphCanvas
          layout={layout}
          order={order}
          names={names}
          matches={matches}
          hover={hover}
          onHover={setHover}
          onOpen={open}
          label={t('graph.canvas', { nodes: layout.nodes.length, edges: layout.edges.length })}
          resetLabel={t('graph.reset')}
          edgeHistory={frame?.edges}
          untitled={t('records.untitled')}
          suggestedLabel={(words) => `${t('graph.suggestedEdge', { words: words.join(', ') })}. ${t('graph.acceptSuggestion')}`}
          directLabel={(label) => (label ? t('graph.directEdge', { label }) : t('graph.directEdgeUnlabelled'))}
          onAccept={live ? accept : undefined}
        />
        </>
      )}
      {layout && layout.nodes.length > 0 && (order.length > 1 || suggest) && (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground text-xs" aria-label={t('graph.legend')}>
          {live && suggest && (
            <>
              <li className="flex items-center gap-1.5">
                <svg className="h-2 w-5" aria-hidden="true"><line x1="0" y1="4" x2="20" y2="4" className="stroke-foreground" strokeOpacity={0.55} /></svg>
                {t('graph.legendSaved')}
              </li>
              <li className="flex items-center gap-1.5">
                <svg className="h-2 w-5" aria-hidden="true"><line x1="0" y1="4" x2="20" y2="4" className="stroke-muted-foreground" strokeOpacity={0.5} strokeDasharray="3 4" /></svg>
                {t('graph.legendSuggested')}
              </li>
            </>
          )}
          {order.length > 1 && order
            .filter((id) => layout.nodes.some((node) => node.collectionId === id))
            .map((id) => (
              <li key={id} className="flex items-center gap-1.5">
                <span className="size-2.5 rounded-full" style={{ background: collectionTone(order, id) }} aria-hidden="true" />
                {names.get(id)}
              </li>
            ))}
        </ul>
      )}
    </div>
  );
}
