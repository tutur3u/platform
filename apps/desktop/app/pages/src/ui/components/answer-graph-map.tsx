import { useQuery } from '@tanstack/react-query';
import { PanelRightOpen, Waypoints } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { type RefObject, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { AskSource } from '../../generate/ask-context';
import { useI18n } from '../i18n';
import { relationshipEdgesQuery } from '../learning-api';
import { linkedTogether } from '../lib/cited-links';
import { mergeDirectEdges } from '../lib/graph-relationships';
import { useGraphWords, wordLinks } from '../lib/graph-words';
import { useShowOnGraph } from '../lib/show-on-graph';
import { collectionsQuery, graphQuery } from '../queries';
import { ChangeButtons, ChangeForm, changeable, type ChangeKind } from './answer-graph-change';
import { ArtifactContext } from './artifact-frame';
import { CollectionMark } from './collection-mark';
import { GraphCanvas } from './graph-canvas';

/** Whether this is in sight or close to it. A long chat can hold many maps, and only these are drawn. */
function useNear(box: RefObject<HTMLElement | null>, there: boolean) {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const element = box.current;
    if (!there || !element) return;
    const root = element.closest('[data-chat-viewport]');
    const watch = new IntersectionObserver((entries) => {
      // Maximized, it is not in the chat, and what is seen of it there says nothing.
      if (root && !root.contains(element)) return;
      const seen = entries.at(-1)!.isIntersecting;
      // The keyboard is not taken away from a map that is scrolled past.
      if (seen || !element.contains(document.activeElement)) setNear(seen);
    }, { root, rootMargin: '300px 0px' });
    watch.observe(element);
    return () => watch.disconnect();
  }, [there, box]);
  return near;
}

/** As high as the map, while it is not there yet. */
const MapRoom = () => <div className="h-[17.625rem]" />;

/** Goes to the card that asks before anything is saved. The keyboard stops on the card, not on Save, so a second Enter saves nothing. */
function showCard(map: HTMLElement | null, id: string) {
  const answer = map?.closest('[data-chat-turn]');
  requestAnimationFrame(() => {
    const card = answer?.querySelector<HTMLElement>(`[data-change-item="${CSS.escape(id)}"]`);
    if (!card) return;
    card.scrollIntoView({ block: 'nearest' });
    card.focus({ preventScroll: true });
  });
}

/** The records an answer used and the links between them, in the colours of the Graph page. Nothing when too few are linked. */
export default function AnswerGraphMap({ sources, threadId, turnId, full = false, onLeave, onOpen }: {
  sources: AskSource[];
  threadId: string;
  turnId: string;
  full?: boolean;
  /** Ends maximized. */
  onLeave?: () => void;
  onOpen: (source: AskSource) => void;
}) {
  const { t } = useI18n();
  const showOnGraph = useShowOnGraph();
  const answer = useContext(ArtifactContext);
  const collections = useQuery(collectionsQuery).data;
  // Read again when somebody comes back, so a record deleted elsewhere does not stay.
  const whole = useQuery({ ...graphQuery(), refetchOnWindowFocus: true });
  const ids = useMemo(() => new Set(sources.map((source) => source.id)), [sources]);
  // Only a graph too large to be read whole can leave one of them out.
  const cut = Boolean(whole.data?.truncated && sources.some((source) => !whole.data.nodes.some((node) => node.id === source.id)));
  const rest = useQuery({ ...graphQuery(undefined, [...ids].join()), enabled: cut, refetchOnWindowFocus: true });
  const read = cut ? rest.data : whole.data;
  const direct = useQuery({ ...relationshipEdgesQuery(), refetchOnWindowFocus: true }).data;
  const { order, projects, labelOf } = useGraphWords(collections);
  const own = useMemo(() => {
    if (!read || !direct) return undefined;
    const edges = [...read.edges, ...direct.edges].filter((edge) => ids.has(edge.source) && ids.has(edge.target));
    return { linked: linkedTogether(ids, edges), nodes: read.nodes.filter((node) => ids.has(node.id)) };
  }, [read, direct, ids]);
  const box = useRef<HTMLDivElement>(null);
  const shown = Boolean(own?.linked && collections);
  const near = useNear(box, shown) || full;
  const graph = useMemo(() => {
    if (!near || !own || !read || !direct) return undefined;
    // Links look as they do on the whole map, so they are counted there.
    const { edges } = wordLinks(mergeDirectEdges(read, direct.edges), labelOf);
    return { nodes: own.nodes, edges: edges.filter((edge) => edge.source !== edge.target && ids.has(edge.source) && ids.has(edge.target)), truncated: false };
  }, [near, own, read, direct, ids, labelOf]);
  const [chosen, setChosen] = useState<string>();
  /** What the person is adding to the chosen record, and the second record of a connection. */
  const [asking, setAsking] = useState<{ kind: ChangeKind; to?: string }>();
  const [returning, setReturning] = useState<ChangeKind>();
  const second = useMemo(() => asking?.to ? new Set([asking.to]) : null, [asking?.to]);
  if (!own || !shown || !collections) return <MapRoom />;
  // A record deleted since is no longer among the points, and neither are its name and its buttons.
  // The answer kept the name of its time; the point has the one of now.
  const there = (id?: string) => {
    const point = own.nodes.find((node) => node.id === id);
    const cited = point && sources.find((item) => item.id === id);
    return cited && { ...cited, collectionId: point.collectionId, title: point.title };
  };
  const open = own.nodes.filter((node) => changeable(node.collectionId)).map((node) => node.id);
  const source = there(chosen);
  const form = source && asking;
  const to = form ? there(asking.to) : undefined;
  const choose = (id: string) => {
    if (form?.kind === 'connect') { if (id !== chosen && open.includes(id)) setAsking({ kind: 'connect', to: id }); return; }
    setAsking(undefined);
    setReturning(undefined);
    setChosen(id === chosen ? undefined : id);
  };
  const ask = (kind: ChangeKind) => {
    setAsking({ kind });
    // The second record is chosen on the map, so the keyboard goes there.
    if (kind === 'connect') box.current?.querySelector<HTMLElement>('[role=application]')?.focus({ preventScroll: true });
  };
  const end = (card?: string) => {
    setReturning(card ? undefined : asking?.kind);
    setAsking(undefined);
    if (!card) return;
    // A chat that follows its end would move the card out of sight as it grows.
    answer?.hold?.();
    // The card stands in the chat, which a maximized map covers.
    if (full) onLeave?.();
    showCard(box.current, card);
  };
  return (
    <figure data-answer-graph={own.nodes.length} className="flex h-full w-full min-w-0 flex-col text-foreground"
      onKeyDownCapture={(event) => {
        // Escape ends this one step, not the maximized map or the chat window around it.
        if (!form || event.key !== 'Escape' || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        end();
      }}>
      <div ref={box} className={full ? 'min-h-0 flex-1' : 'h-60'}>
        {graph && <GraphCanvas embedded={!full} fill={full} live graph={graph} linkedOnly={false} projects={projects} order={order} collections={collections} selected={source?.id} parts={to && second}
          onOpen={(node) => choose(node.id)} className="h-full min-h-0 rounded-none border-0" />}
      </div>
      <figcaption className="flex min-w-0 flex-wrap items-center gap-1.5 border-t p-1.5 ps-3 text-sm">
        {form ? <ChangeForm key={form.kind} kind={form.kind} from={source} to={to} threadId={threadId} turnId={turnId} onEnd={end} /> : <>
          <span className="mr-auto flex min-w-0 items-center gap-1.5">
            <span role="status" className="flex min-w-0 items-center gap-1.5">
              {source ? <><CollectionMark order={order} id={source.collectionId} /><span className="truncate font-medium">{source.title || t('records.untitled')}</span></>
                : <span className="text-muted-foreground text-xs">{t('graph.answerChoose')}</span>}
            </span>
            {source && <Button type="button" size="sm" variant="ghost" className="h-7 shrink-0 gap-1.5 px-2 text-xs" onClick={() => onOpen(source)}><PanelRightOpen aria-hidden="true" />{t('graph.answerOpen')}</Button>}
          </span>
          <span className="flex flex-wrap items-center gap-1.5" data-answer-actions="">
            {source && open.includes(source.id) && <ChangeButtons second={open.length > 1} returning={returning} onAsk={ask} />}
            <Button type="button" size="sm" variant="outline" className="h-7 gap-1.5 px-2 text-xs" onClick={() => void showOnGraph(source ? [source] : sources)}><Waypoints aria-hidden="true" />{t('graph.showIn')}</Button>
          </span>
        </>}
      </figcaption>
    </figure>
  );
}
