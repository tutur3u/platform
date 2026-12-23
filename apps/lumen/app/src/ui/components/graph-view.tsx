import { useQuery } from '@tanstack/react-query';
import { Database, Link2, Maximize2, Minimize2, Waypoints } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { toast } from '@tuturuuu/ui/sonner';
import { cn } from '@tuturuuu/utils/format';
import { type KeyboardEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { FULLSCREEN, isWriting, useFullscreen } from '../graph-fullscreen';
import { closeMap, type GraphAsk, openMap, useGraphAsk } from '../graph-ask';
import { useGraphReview } from '../graph-review';
import { identityQuery } from '../identity';
import { useI18n } from '../i18n';
import { relationshipEdgesQuery } from '../learning-api';
import { ARRANGEMENTS, type Arrangement, type GroupTitle } from '../lib/graph-arrange';
import { countFilters, type FilterList, filterChoices, filterRecords, findRecords, type GraphFilter, NO_FILTER, recordsWithin } from '../lib/graph-filter';
import { findHubs } from '../lib/graph-groups';
import { dateLocale, showDate } from '../lib/dates';
import { downloadBlob } from '../lib/download';
import { graphImage, imageName } from '../lib/graph-image';
import { type GraphContent, graphContent, type GraphNode } from '../lib/graph-layout';
import type { LinkRow } from '../lib/graph-links';
import { findPath, mostLinked, unlinked } from '../lib/graph-path';
import { mergeDirectEdges } from '../lib/graph-relationships';
import { parseSource } from '../lib/graph-search';
import type { SavedView } from '../lib/graph-saved';
import { useGraphWords, wordLinks } from '../lib/graph-words';
import { kept } from '../lib/same-place';
import { overviewQuery } from '../mind-api';
import { graphPage, usePageContext } from '../page-context';
import { readPreference, writePreference } from '../preferences';
import { useRelationshipFrame } from '../relationship-frame';
import { collectionsQuery, graphQuery } from '../queries';
import { Flows } from '../routes/home/charts';
import { ErrorState } from './error-state';
import { GraphCanvas, type MapView } from './graph-canvas';
import { GraphContext } from './graph-context';
import { ORGANIZATIONS, PARENT } from '../../mind/types';
import { partsOf } from '../../profile/tree';
import { GraphDisplay } from './graph-display';
import { GraphFilters } from './graph-filters';
import { GraphFocusBar } from './graph-focus-bar';
import { GraphLitBar } from './graph-lit-bar';
import { GraphPathBar } from './graph-path-bar';
import { GraphEmpty, type GraphEmptyReason, UnlinkedNotice } from './graph-empty';
import { GraphReview, REVIEW_KINDS, type ReviewKind } from './graph-review';
import { CAPSULE, GIVES_WAY, GraphButton, ROW_BUTTON, RowCount, tip } from './graph-row';
import { GraphSearch } from './graph-search';
import { GraphTime } from './graph-time';
import { GraphTypes } from './graph-types';
import { GraphViews } from './graph-views';
import { Page } from './page';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

const ALL = '__all__';
const VIEW_ICONS = { map: Waypoints, links: Link2, matrix: Database };
/** In full screen the row and what is below it share one cell, so the graph reaches every edge. */
const CELL = 'col-start-1 row-start-1 min-h-0 min-w-0';
const VIEWS = ['map', 'links', 'matrix'] as const;
const MOST_FOCUSED = 200;
const FEW_IDEAS = 5;
/** Records from the address are shown the way an answer shows its own. */
const GIVEN = { hold: false, alone: false };
export interface GraphSearch {
  view?: (typeof VIEWS)[number]; review?: ReviewKind;
  /** Records to open with, joined by commas: one is chosen, several are highlighted. */
  focus?: string;
  /** The id of a folder or zip. Review then lists only what is about its records. */
  source?: string;
}
/** The address can say anything, so only what looks like an id gets through. */
const parseFocus = (value: unknown) => typeof value !== 'string' ? undefined
  : [...new Set(value.slice(0, MOST_FOCUSED * 80).split(',').filter((id) => /^[\w-]{1,64}$/.test(id)))].slice(0, MOST_FOCUSED).join() || undefined;
export const parseGraphSearch = (search: Record<string, unknown>): GraphSearch => ({
  view: VIEWS.find((item) => item === search.view), review: REVIEW_KINDS.find((item) => item === search.review),
  focus: parseFocus(search.focus), source: parseSource(search.source),
});

/** What an answer lit up, and everything the person had before that. */
interface Lit { ask: GraphAsk; before: Before; /** Every filter was taken away to show the rest. */ widened: boolean }
interface Before {
  camera: MapView['camera']; chosen?: string; steps: number; ends?: { from: string; to?: string };
  filter: GraphFilter; collection: string; find: string; at?: number; first?: string;
}

export function GraphView({ search, onSearch }: { search: GraphSearch; onSearch: (search: GraphSearch) => void }) {
  const { t, language, collectionName, optionLabel } = useI18n();
  const page = useRef<HTMLDivElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const [full, setFull] = useFullscreen(page);
  const [selection, setSelection] = useState<GraphNode>();
  const opener = useRef<HTMLElement | null>(null);
  const [collection, setCollection] = useState('');
  const [filter, setFilter] = useState<GraphFilter>(NO_FILTER);
  // The chosen record, how many steps around it stay in focus, and the last record someone looked up.
  const [chosen, setChosen] = useState<string>();
  const [steps, setSteps] = useState(0);
  // The two ends of a path; the second one is missing while someone chooses it.
  const [ends, setEnds] = useState<{ from: string; to?: string }>();
  const [jump, setJump] = useState<{ id: string }>();
  const [lit, setLit] = useState<Lit>();
  const [back, setBack] = useState<{ camera: MapView['camera'] }>();
  const position = useRef<() => MapView>(null);
  // Records to draw even when there are too many to draw all.
  const [first, setFirst] = useState<string>();
  const [find, setFind] = useState('');
  const [searching, setSearching] = useState(false);
  // Counts the saved views someone opened, since each is shown whole, wherever the map was moved to.
  const [turn, setTurn] = useState(0);
  const [arrangement, setArrangement] = useState<Arrangement>(() => ARRANGEMENTS.find((item) => item === readPreference('lumen.graph.layout')) ?? 'groups');
  const [showSuggested, setShowSuggested] = useState(() => readPreference('lumen.graph.suggested') !== 'false');
  const arrange = (next: Arrangement) => { setArrangement(next); writePreference('lumen.graph.layout', next); };
  const collections = useQuery(collectionsQuery);
  const graph = useQuery(graphQuery(collection || undefined, first));
  const direct = useQuery(relationshipEdgesQuery(collection || undefined));
  const history = useRelationshipFrame({ collection: collection || undefined });
  // The present stays until the first moment of the past has arrived.
  const live = history.at === undefined || history.query.isPending;
  const frame = live ? undefined : history.query.data;
  // The past is only drawn on the map.
  const view = live ? search.view ?? 'map' : 'map';
  const flows = useQuery({ ...overviewQuery, enabled: view === 'matrix' }).data?.flows;
  const merged = useMemo(
    () => frame ? { ...frame.graph, edges: frame.edges } : !live ? undefined : graph.data && mergeDirectEdges(graph.data, direct.data?.edges ?? []),
    [frame, graph.data, direct.data, live]
  );
  const review = useGraphReview(collection, live && !!graph.data);
  const findings = live ? review.report.data?.items : undefined;
  const suggestions = useMemo(() => findings?.flatMap((item) => item.kind === 'connect'
    ? [{ source: item.left.id, target: item.right.id, words: [item.reason], label: item.label }] : []), [findings]);
  const { order, names, projects, fieldName, labelOf } = useGraphWords(collections.data);
  const you = useQuery(identityQuery).data?.record?.id;
  const { displayed, looks } = useMemo(() => {
    if (!merged) return { displayed: undefined, looks: new Map<string, number>() };
    const { byId, looks, edges } = wordLinks(merged, labelOf);
    // The person's own record says so wherever its name is written.
    const nodes = you && byId.has(you) ? merged.nodes.map((node) => node.id === you ? { ...node, title: node.title.trim() ? t('identity.youNamed', { name: node.title.trim() }) : t('identity.you') } : node) : merged.nodes;
    return { looks, displayed: { ...merged, nodes, edges } };
  }, [merged, labelOf, you, t]);
  const content = useMemo(() => displayed && graphContent(displayed, filter.linkedOnly, suggestions), [displayed, filter.linkedOnly, suggestions]);
  const saved = useMemo((): LinkRow[] => {
    const nodes = new Map(graph.data?.nodes.map((node) => [node.id, node]));
    const row = (source: string, target: string) => ({ left: nodes.get(source)!, right: nodes.get(target)! });
    const shown = ({ source, target }: { source: string; target: string }) => source !== target && nodes.has(source) && nodes.has(target);
    return [
      ...(direct.data?.edges ?? []).filter(shown).map((edge) => ({
        key: edge.id, ...row(edge.source, edge.target), type: edge.label || t('graph.directEdgeUnlabelled'), direct: { id: edge.id, label: edge.label },
      })),
      ...(graph.data?.edges ?? []).filter(shown).map((edge) => ({
        key: `${edge.source} ${edge.target} ${edge.field}`, ...row(edge.source, edge.target), type: fieldName(nodes.get(edge.source)!.collectionId, edge.field),
      })),
    ];
  }, [graph.data, direct.data, fieldName, t]);
  // The past lists records by their latest change; the present has the time of each.
  const latest = useMemo(() => (frame ? [...frame.graph.nodes] : [...displayed?.nodes ?? []].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)))
    .filter((node) => node.title.trim()).slice(0, 4).map((node) => node.title.trim()), [frame, displayed]);
  const total = displayed?.nodes.length ?? 0;
  const clear = () => setFilter(NO_FILTER);
  const choices = useMemo(() => content && filterChoices(content, projects, labelOf), [content, projects, labelOf]);
  const part = useMemo(() => {
    const nodes = content && filterRecords(content, filter, projects, labelOf);
    return nodes ? { nodes, edge: filter.links.length ? (edge: GraphContent['edges'][number]) => filter.links.includes(labelOf(edge)) : undefined } : null;
  }, [content, filter, projects, labelOf]);
  const shown = useMemo(() => {
    if (!content || !part) return content;
    const has = ({ source, target }: { source: GraphNode; target: GraphNode }) => part.nodes.has(source.id) && part.nodes.has(target.id);
    return { ...content, nodes: content.nodes.filter((node) => part.nodes.has(node.id)), edges: content.edges.filter((edge) => has(edge) && (!part.edge || part.edge(edge))) };
  }, [content, part]);
  const empty: GraphEmptyReason | null = !shown || shown.nodes.length ? null
    : total > 0 ? { kind: 'filtered', hidden: total, onShowAll: clear }
      : collection ? { kind: 'collectionEmpty', onShowAll: () => setCollection('') } : { kind: 'noRecords' };
  const words = find.trim();
  const found = useMemo(() => shown && words ? findRecords(shown.nodes, words) : [], [shown, words]);
  const matches = useMemo(() => words ? new Set(found.map((node) => node.id)) : null, [found, words]);
  const chosenNode = chosen === undefined ? undefined : shown?.nodes.find((node) => node.id === chosen);
  // What the address asks for holds until someone chooses something themselves, which also clears it there.
  const given = useMemo(() => search.focus?.split(','), [search.focus]);
  const known = useMemo(() => given && content ? content.nodes.filter((node) => given.includes(node.id)) : undefined, [given, content]);
  const group = known && known.length > 1 && !chosen;
  const from = ends && !group ? shown?.nodes.find((node) => node.id === ends.from) : undefined;
  const to = from && ends?.to ? shown?.nodes.find((node) => node.id === ends.to) : undefined;
  const path = useMemo(() => from && to && shown ? findPath(from.id, to.id, shown.nodes, shown.edges) : null, [from, to, shown]);
  const ideas = useMemo(() => {
    const loose = shown ? unlinked(shown.nodes) : [];
    const self = shown?.nodes.filter((node) => node.id === you) ?? [];
    return { loose: loose.length, sections: [
      { title: t('identity.you'), nodes: self, note: (node: GraphNode) => t('graph.links', { n: node.degree }) },
      { title: t('graph.mostLinked'), nodes: shown ? mostLinked(shown.nodes.filter((node) => node.id !== you), FEW_IDEAS) : [], note: (node: GraphNode) => t('graph.links', { n: node.degree }) },
      { title: t('graph.noLinks'), nodes: loose.slice(0, FEW_IDEAS), note: (node: GraphNode) => names.get(node.collectionId) },
    ] };
  }, [shown, names, you, t]);
  const parts = useMemo(() => chosenNode?.collectionId === ORGANIZATIONS && shown
    ? partsOf(chosenNode.id, shown.edges.filter(({ source, field }) => field === PARENT && source.collectionId === ORGANIZATIONS).map(({ source, target }) => ({ id: source.id, parent: target.id }))) : null, [chosenNode, shown]);
  // An organization in focus has all of its parts with it, however many steps away they are.
  const focus = useMemo(() => path ? new Set(path.map(({ node }) => node.id)) : group ? new Set(known.map((node) => node.id))
    : shown && chosenNode && steps ? new Set([...recordsWithin(chosenNode.id, steps, shown.edges), ...parts ?? []]) : null, [path, group, known, shown, chosenNode, steps, parts]);
  usePageContext(graphPage({ chosen: chosenNode?.id, focus, collection }));
  // What an answer lit up stands in front of what the person had in focus, and gives it back.
  const lights = useMemo(() => {
    const wanted = new Set(lit?.ask.sources.map((source) => source.id));
    return new Set(shown?.nodes.filter((node) => wanted.has(node.id)).map((node) => node.id));
  }, [lit, shown]);
  const inLight = lights.size ? lights : focus;
  const ask = useGraphAsk();
  const answered = useRef(ask);
  const onMap = view === 'map' && Boolean(content);
  useLayoutEffect(() => { if (onMap) { openMap(full); return closeMap; } }, [onMap]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { if (onMap) openMap(full); }, [onMap, full]);
  useLayoutEffect(() => {
    if (!ask || answered.current === ask) return;
    answered.current = ask;
    const now = position.current?.();
    setLit((last) => ({
      ask, widened: last?.widened ?? false,
      // After a second answer the way back still leads to the person's own view, also when they moved in between.
      before: !last ? { camera: now?.camera, chosen, steps, ends, filter, collection, find, at: history.at, first }
        : now?.own && !last.widened ? { ...last.before, camera: now.camera } : last.before,
    }));
    if (ask.sources.some((source) => shown?.nodes.some((node) => node.id === source.id))) { setChosen(undefined); setSteps(0); setEnds(undefined); }
  }, [ask]); // eslint-disable-line react-hooks/exhaustive-deps
  const widen = () => {
    if (!lit) return;
    setLit({ ...lit, widened: true, ask: { ...lit.ask, hold: false, alone: false } });
    setFilter(NO_FILTER); setCollection(''); setFind(''); history.setAt(undefined);
    setChosen(undefined); setSteps(0); setEnds(undefined);
  };
  const dark = lit ? lit.ask.sources.length - lights.size : 0;
  const reading = graph.isFetching || !live;
  useEffect(() => {
    // With no filter left, only the limit can still hide them.
    if (lit?.widened && dark && !reading && displayed?.truncated && !first) setFirst(lit.ask.sources.map((source) => source.id).join());
  }, [lit, dark, reading, displayed, first]);
  const goBack = () => {
    if (!lit) return;
    const { before } = lit;
    setLit(undefined);
    setFilter(before.filter); setCollection(before.collection); setFind(before.find); setFirst(before.first); history.setAt(before.at);
    setChosen(before.chosen); setSteps(before.steps); setEnds(before.ends);
    setBack({ camera: before.camera });
  };
  const settle = () => { setLit(undefined); if (search.focus) onSearch({ ...search, focus: undefined }); };
  const ready = Boolean(known && !direct.isPending && view === 'map');
  const taken = useRef<string>(undefined);
  useEffect(() => {
    if (!search.focus) taken.current = undefined;
    if (!ready || !known || taken.current === search.focus) return;
    taken.current = search.focus;
    setEnds(undefined);
    if (!known.length) { toast(t('graph.focusMissing')); onSearch({ ...search, focus: undefined }); }
    setSteps(0);
    setChosen(known.length === 1 ? known[0]!.id : undefined);
    if (known.length === 1) setJump({ id: known[0]!.id });
  }, [ready, known, search, onSearch, t]);
  const groupTitle = useCallback((title: GroupTitle) => {
    if (title.kind !== 'period') return t(title.kind === 'none' ? 'graph.noProject' : 'graph.undated');
    if (title.unit === 'day') return showDate(title.day, language);
    const day = new Date(`${title.day}T12:00`);
    if (title.unit === 'quarter') return t('graph.quarter', { n: Math.floor(day.getMonth() / 3) + 1, year: day.getFullYear() });
    return day.toLocaleDateString(dateLocale(language), title.unit === 'month' ? { month: 'short', year: 'numeric' } : { year: 'numeric' });
  }, [language, t]);
  const tagNames = useMemo(() => {
    const spelled = new Map<string, string>();
    for (const node of content?.nodes ?? []) for (const tag of node.tags ?? []) if (!spelled.has(tag.toLowerCase())) spelled.set(tag.toLowerCase(), tag);
    return spelled;
  }, [content]);
  const hubs = useMemo(() => Boolean(content && findHubs(content.nodes, content.edges.map(({ source, target }) => ({ source: source.id, target: target.id })), projects).size), [content, projects]);
  const hasProjects = Boolean(content?.nodes.some((node) => projects.has(node.collectionId)));
  const shape = arrangement === 'projects' && !hasProjects ? 'groups' : arrangement;
  const drawn = showSuggested ? suggestions : undefined;
  const nameOf = (list: FilterList, value: string) => {
    if (list === 'types') return names.get(value) ?? value;
    if (list === 'tags') return tagNames.get(value) ?? value;
    if (list === 'projects') return content?.nodes.find((node) => node.id === value)?.title || t('records.untitled');
    if (list === 'links') return value || t('graph.directEdgeUnlabelled');
    const owner = collections.data?.find((item) => item.fields.some((field) => field.type === 'choice' && field.options?.includes(value)));
    return optionLabel(owner, value);
  };
  const open = (node: GraphNode) => {
    if (lit) { opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; setChosen(node.id); setSelection(node); return; }
    // While the other end of a path is wanted, a record on the graph answers that.
    if (from && !ends?.to) { if (node.id !== from.id) setEnds({ from: from.id, to: node.id }); return; }
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    settle();
    setChosen(node.id);
    setSelection(node);
  };
  // The record that was open before an update.
  const [again, setAgain] = useState(() => kept('graph', ''));
  useEffect(() => {
    if (!again || !content) return;
    setAgain(undefined);
    const node = content.nodes.find(({ id }) => id === again);
    if (node) { setChosen(node.id); setSelection(node); }
  }, [again, content]);
  const focusOn = (node: GraphNode | undefined, within: number) => {
    settle();
    if (node) setChosen(node.id);
    setEnds(undefined);
    setSteps(within);
  };
  const showView = (view: SavedView) => {
    settle();
    setFind('');
    setFilter(view.filter);
    arrange(view.layout);
    setChosen(view.chosen);
    setSteps(view.steps);
    setEnds(view.ends);
    setTurn(turn + 1);
  };
  const saveImage = async () => {
    const canvas = page.current?.querySelector<HTMLCanvasElement>('[data-graph-canvas] [role=application] canvas');
    if (!canvas) throw new Error('No map');
    downloadBlob(imageName(), await graphImage(canvas));
  };
  const leavePath = () => {
    setEnds(undefined);
    page.current?.querySelector<HTMLElement>('[data-graph-canvas] [role=application]')?.focus({ preventScroll: true });
  };
  const keyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    // Menus and dialogs report here too, although they sit elsewhere on the page.
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.repeat || event.nativeEvent.isComposing
      || !(event.target instanceof Node) || !event.currentTarget.contains(event.target) || isWriting(event.target)) return;
    if (event.key.toLowerCase() === 'f' && !event.shiftKey) setFull(!full);
    else if (event.key === '/') { flushSync(() => setSearching(true)); searchField.current?.focus(); }
    else if (event.key === 'Escape' && !full && lit) goBack();
    else if (event.key === 'Escape' && !full && (focus || from)) focusOn(undefined, 0);
    else return;
    event.preventDefault();
  };
  const accept = (a: GraphNode, b: GraphNode, label: string) => {
    const match = findings?.find((item) => item.kind === 'connect' && [a.id, b.id].includes(item.left.id) && [a.id, b.id].includes(item.right.id));
    if (match) review.act({ action: 'apply', keys: [match.key], labels: [label] });
  };

  const types = choices && <GraphTypes compact={full} choices={choices} filter={filter} onChange={setFilter} names={names} order={order} collections={collections.data ?? []} looks={looks} suggested={Boolean(drawn?.length)} hubs={hubs} />;
  const only = lit?.ask.one ? shown?.nodes.find((node) => lights.has(node.id)) : undefined;
  const litBar = lit && <GraphLitBar ask={lit.ask} lit={lights} order={order} widened={lit.widened} waiting={lit.widened && (reading || Boolean(displayed?.truncated && !first))}
    onGo={lit.ask.hold ? () => setLit({ ...lit, ask: { ...lit.ask, hold: false } }) : undefined} onShow={widen} onOpen={only && (() => open(only))} onBack={goBack} onClose={settle} />;
  // The map lies under the row; a list or a message starts below it.
  const edgeless = view === 'map' && !graph.isError && !(!live && history.query.isError);
  const capsule = { 'data-slot': 'floating-bar', 'data-graph-over': '' };

  return (
    <Page id="guide-graph" ref={page} onKeyDown={keyboard} data-graph-full={full || undefined}
      className={cn('flex min-h-full flex-col gap-3 md:h-full lg:[[data-record-dock]_&]:pr-[calc(var(--record-dock)+1rem)]', full && [FULLSCREEN, 'grid grid-cols-1 grid-rows-[minmax(0,1fr)] gap-0 overflow-hidden p-0 md:p-0 lg:[[data-record-dock]_&]:pr-(--record-dock)'])}>
      <div data-graph-row={full ? '' : undefined} data-searching={full && searching ? '' : undefined}
        className={full ? cn(CELL, '@container pointer-events-none z-10 self-start pt-2 pr-2 pl-[max(0.5rem,env(titlebar-area-x,0px))]') : 'flex flex-wrap items-center gap-x-4 gap-y-2'}>
        {!full && <div className="mr-auto flex min-w-0 max-w-full items-baseline gap-x-3">
          <h1 className="shrink-0 font-semibold text-2xl tracking-tight">{t('graph.title')}</h1>
          {content && shown && (
            <p className="truncate text-muted-foreground text-sm">
              {shown.nodes.length < total ? t('graph.shownOf', { n: shown.nodes.length, total, edges: shown.edges.length })
                : t('graph.summary', { nodes: shown.nodes.length, edges: shown.edges.length })}
                {displayed?.truncated ? ` · ${t('graph.truncated')}` : ''}
            </p>
          )}
        </div>}
        <div className={full ? 'flex items-start gap-2 @max-[26rem]:gap-1' : 'flex min-w-0 flex-wrap items-center gap-2 max-sm:w-full'}>
          <div role="group" aria-label={t('net.view')} {...(full ? capsule : { 'data-segments': 'outline' })} className={full ? cn(CAPSULE, GIVES_WAY) : 'flex bg-card'}>
            {VIEWS.map((item) => {
              const Icon = VIEW_ICONS[item];
              const waiting = item === 'links' ? suggestions?.length ?? 0 : 0;
              return <Button key={item} type="button" size="sm" className={full ? ROW_BUTTON : 'h-8'} variant={view === item ? 'secondary' : 'ghost'} aria-pressed={view === item} disabled={!live}
                {...(full && { 'aria-label': waiting ? `${t(`net.${item}`)}, ${waiting}` : t(`net.${item}`), ...tip(t(`net.${item}`)) })}
                onClick={() => onSearch({ ...search, view: item === 'map' ? undefined : item })}>{full ? <Icon aria-hidden="true" /> : t(`net.${item}`)}
                {waiting > 0 && (full ? <RowCount n={waiting} /> : <span className="rounded bg-primary px-1.5 text-primary-foreground text-xs tabular-nums">{waiting}</span>)}</Button>;
            })}
          </div>
          <div className={full ? 'contents' : 'flex min-w-0 flex-wrap items-center gap-2 max-sm:w-full'}>
            <div {...(full && capsule)} className={full ? cn(CAPSULE, 'in-data-searching:@max-[40rem]:min-w-0 in-data-searching:@max-[40rem]:flex-1') : 'contents'}>
            <GraphSearch compact={full} expanded={searching} onExpand={setSearching} input={searchField} value={find} onChange={setFind} found={view === 'map' ? found : undefined} filtered={Boolean(shown && shown.nodes.length < total)}
              order={order} names={names} onClear={clear} ideas={ideas.sections}
              more={ideas.loose > FEW_IDEAS && !filter.looseOnly ? { label: t('graph.showUnlinked', { n: ideas.loose }), act: () => setFilter({ ...filter, linkedOnly: false, looseOnly: true }) } : undefined}
              onPick={(node) => { settle(); setFind(''); setChosen(node.id); if (focus && !focus.has(node.id)) { setSteps(0); setEnds(undefined); } setJump({ id: node.id }); }} />
            {(view === 'links' || collection || displayed?.truncated) && <Select value={collection || ALL} onValueChange={(value) => setCollection(value === ALL ? '' : value)}>
              <SelectTrigger className={full ? 'h-8 data-[size=default]:h-8 w-36 border-0 bg-transparent shadow-none hover:bg-accent dark:bg-transparent @max-[40rem]:w-(--row-button) @max-[40rem]:justify-center @max-[40rem]:px-0 @max-[40rem]:[&>svg:last-child]:hidden @max-[40rem]:[&>[data-slot=select-value]]:hidden!' : 'w-40'} aria-label={t('graph.collection')}>
                {full && <Database aria-hidden="true" className={cn('size-4 @min-[40rem]:hidden', collection && 'text-primary')} />}<SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{t('graph.allCollections')}</SelectItem>
                {(collections.data ?? []).map((item) => <SelectItem key={item.id} value={item.id}>{collectionName(item)}</SelectItem>)}
              </SelectContent>
            </Select>}
            {view === 'map' && choices && <GraphFilters compact={full} filter={filter} onChange={setFilter} choices={choices} nameOf={nameOf} order={order} />}
            </div>
            {full && view === 'map' && choices && <div className={cn('flex min-w-0 flex-1', GIVES_WAY)}>{types}</div>}
            <div {...(full && capsule)} data-tip-end="" className={full ? cn(CAPSULE, 'ml-auto', GIVES_WAY) : 'contents'}>
            {view === 'map' && <GraphDisplay compact={full} arrangement={shape} onArrangement={arrange} hasProjects={hasProjects} suggested={showSuggested} suggestions={suggestions?.length ?? 0}
              onSuggested={(on) => { setShowSuggested(on); writePreference('lumen.graph.suggested', String(on)); }} />}
            {view === 'map' && <GraphViews compact={full} now={{ filter, layout: arrangement, chosen: chosenNode?.id, steps: chosenNode ? steps : 0, ends: from && to ? { from: from.id, to: to.id } : undefined }} onShow={showView} onImage={saveImage} />}
            {view === 'map' && <GraphTime compact={full} history={history} paused={Boolean(selection)} latest={latest} />}
            <GraphButton compact={full} aria-pressed={full} label={t(full ? 'graph.leaveFullscreen' : 'graph.fullscreen')} onClick={() => setFull(!full)}>
              {full ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}</GraphButton>
            </div>
          </div>
        </div>
      </div>

      {selection && content && (live || frame) && (
        <GraphContext key={selection.id} onAccept={accept} onFocus={view === 'map' ? (node) => { setSelection(undefined); focusOn(node, 1); } : undefined} initial={selection} layout={content} collections={collections.data ?? []} frame={frame}
          close={() => setSelection(undefined)} returnFocus={() => opener.current?.focus({ preventScroll: true })} />
      )}
      <div className={full ? cn(CELL, 'flex flex-col *:rounded-none', edgeless ? '*:min-h-0! *:border-0' : 'overflow-y-auto pt-15 *:border-x-0 *:border-b-0') : 'contents'}>
      {!live && history.query.isError ? (
        <ErrorState error={history.query.error} onRetry={() => void history.query.refetch()} />
      ) : graph.isPending || (!live && !frame) ? (
        <Skeleton className="min-h-80 flex-1 rounded-lg" />
      ) : graph.isError ? (
        <ErrorState error={graph.error} onRetry={() => void graph.refetch()} />
      ) : view === 'links' ? (
        <GraphReview key={`${collection} ${search.source ?? ''}`} source={search.source} onSource={() => onSearch({ ...search, source: undefined })} review={review} kind={search.review ?? 'connect'} onKind={(kind) => onSearch({ ...search, review: kind })} saved={saved} find={find}
          collection={collection} names={names} order={order} onOpen={(id) => { const node = content?.nodes.find((item) => item.id === id); if (node) open(node); }} />
      ) : view === 'matrix' ? (
        <div className={cn('rounded-lg border bg-card p-4', full && 'flex-1')}><Flows flows={flows ?? []} names={names} onOpen={(id) => { setFilter({ ...NO_FILTER, types: [id] }); onSearch({}); }} /></div>
      ) : empty || !shown || !displayed ? (
        <>{lit && <div className={cn('flex', full && 'px-2 pt-15')}>{litBar}</div>}<GraphEmpty reason={empty ?? { kind: 'noRecords' }} /></>
      ) : (
        <>
          {live && !full && !content?.edges.length && <UnlinkedNotice onReview={() => onSearch({ view: 'links' })} />}
          <GraphCanvas graph={displayed} linkedOnly={filter.linkedOnly} projects={projects} order={order} collections={collections.data ?? []} matches={matches}
            part={part} view={`${JSON.stringify(filter)} ${turn}`} focus={inLight} lit={lights.size ? lit?.ask : group ? GIVEN : undefined} back={back} position={position} selected={chosenNode?.id ?? only?.id} parts={parts} jump={jump} fullscreen={full} row={full ? `${view} ${searching} ${countFilters(filter)}` : undefined} arrangement={shape} suggestions={drawn} titleOf={groupTitle} live={live} onOpen={open} onFocus={focusOn}
            types={!full && types}
            className="min-h-[60dvh] flex-1 md:min-h-80">
            {litBar}
            {!lit && from && (!ends?.to || to) && <GraphPathBar key={from.id} from={from} to={to} path={path} nodes={shown.nodes} filtered={shown.nodes.length < total} order={order} names={names} labelOf={labelOf}
              onPick={(node) => setEnds({ from: from.id, to: node.id })} onShow={(node) => { setChosen(node.id); setJump({ id: node.id }); }} onClear={clear} onClose={leavePath} />}
            {!lit && chosenNode && !from && <GraphFocusBar node={chosenNode} steps={focus ? steps : 0} count={focus?.size ?? 0} order={order} live={live}
              onSteps={setSteps} onPath={() => { settle(); setSteps(0); setEnds({ from: chosenNode.id }); }} onOpen={() => open(chosenNode)} onClose={() => { settle(); setChosen(undefined); }} />}
            {!lit && group && <div data-slot="floating-bar" className="flex items-center gap-2 rounded-(--radius-bar) bg-background p-(--bar-padding) ps-3 text-sm shadow-elevation-2 ring-1 ring-border">
              <span role="status">{t('graph.highlighted', { n: known.length })}</span>
              <Button type="button" size="sm" variant="outline" className="h-8" onClick={() => focusOn(undefined, 0)}>{t('graph.showAllAgain')}</Button></div>}
          </GraphCanvas>
        </>
      )}
      </div>
    </Page>
  );
}
