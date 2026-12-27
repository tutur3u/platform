import { Maximize2, Minimize2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import {
  type KeyboardEvent,
  useCallback,
  useMemo,
  useRef,
  useState,
} from 'react';
import { GraphCanvas } from '../../components/graph-canvas';
import { GraphDisplay } from '../../components/graph-display';
import { GraphEmpty } from '../../components/graph-empty';
import { GraphFilters } from '../../components/graph-filters';
import { GraphFocusBar } from '../../components/graph-focus-bar';
import { GraphPathBar } from '../../components/graph-path-bar';
import { GraphButton } from '../../components/graph-row';
import { GraphSearch } from '../../components/graph-search';
import { GraphTime } from '../../components/graph-time';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/single-line-select';
import { FULLSCREEN, isWriting, useFullscreen } from '../../graph-fullscreen';
import { type Panel, useModuleChoice, usePanel } from '../chat/module-panel';
import { useI18n } from '../../i18n';
import { dateLocale, showDate } from '../../lib/dates';
import type { Arrangement, GroupTitle } from '../../lib/graph-arrange';
import {
  countFilters,
  type FilterList,
  filterChoices,
  filterRecords,
  findRecords,
  type GraphFilter,
  NO_FILTER,
  recordsWithin,
} from '../../lib/graph-filter';
import { findHubs } from '../../lib/graph-groups';
import {
  type GraphContent,
  type GraphNode,
  graphContent,
} from '../../lib/graph-layout';
import { findPath, mostLinked, unlinked } from '../../lib/graph-path';
import { mergeDirectEdges } from '../../lib/graph-relationships';
import { useGraphWords, wordLinks } from '../../lib/graph-words';
import type { LinkedRecord } from '../../types';
import type { WholeGraph } from './calls';
import { Details, type DirectLink } from './details';
import { Matrix } from './matrix';
import { momentOf, usePast } from './past';
import { Picture } from './picture';
import { Types } from './types';
import { useWords, wordFor } from './words';

const ALL = '__all__';
const FEW_IDEAS = 5;
const VIEWS = ['map', 'matrix'] as const;
type Edge = GraphContent['edges'][number];

/** The direct links of one record, seen from it. */
export const directOf = (
  id: string,
  { direct, graph }: WholeGraph
): DirectLink[] => {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  return direct.flatMap(({ id: key, source, target, label }) => {
    if (source === target || (source !== id && target !== id)) return [];
    const record = byId.get(source === id ? target : source);
    return record ? [{ key, label, record }] : [];
  });
};

/** The person's own record says so wherever its name is written. */
export const withYou = (
  whole: WholeGraph,
  you: string | undefined,
  nameFor: (title: string) => string
): WholeGraph => {
  if (!whole.graph.nodes.some(({ id }) => id === you)) return whole;
  const nodes = whole.graph.nodes.map((node) =>
    node.id === you ? { ...node, title: nameFor(node.title.trim()) } : node
  );
  return { ...whole, graph: { ...whole.graph, nodes } };
};

/** The map with its search, filters and layout, and beside it the record that is open. */
export function GraphMap({
  read,
  you,
  collection,
  onCollection,
}: {
  read: WholeGraph;
  /** The record that is the person. */
  you?: string;
  collection: string;
  onCollection: (collection: string) => void;
}) {
  const { t, language, collectionName, optionLabel } = useI18n();
  const word = useWords();
  const history = usePast(collection);
  // The present stays until the first moment of the past is there.
  const isLive = history.at === undefined || history.query.isPending;
  const frame = isLive ? undefined : history.query.data;
  const whole = useMemo(() => {
    const shown = frame
      ? {
          collections: read.collections,
          graph: { ...frame.graph, edges: frame.edges },
          direct: [],
        }
      : read;
    return withYou(shown, you, (name) =>
      name ? t('identity.youNamed', { name }) : t('identity.you')
    );
  }, [read, frame, you, t]);
  const page = useRef<HTMLDivElement>(null);
  const [chosenView, setView] = useModuleChoice<(typeof VIEWS)[number]>(
    'graph-view',
    'map'
  );
  // The past is only drawn on the map.
  const view = isLive ? chosenView : 'map';
  const [isFull, setFull] = useFullscreen(page);
  const searchField = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [filter, setFilter] = useModuleChoice<GraphFilter>(
    'graph-filter',
    NO_FILTER
  );
  const [find, setFind] = useModuleChoice('graph-find', '');
  const [arrangement, setArrangement] = useModuleChoice<Arrangement>(
    'graph-layout',
    'groups'
  );
  /** The record that is marked, and how many steps around it stay in focus. */
  const [chosen, setChosen] = useState<string>();
  const [steps, setSteps] = useState(0);
  /** The two ends of a path. The second is missing while somebody chooses it. */
  const [ends, setEnds] = useState<{ from: string; to?: string }>();
  const [jump, setJump] = useState<{ id: string }>();
  const [open, setOpen] = useState<LinkedRecord>();

  const { collections } = whole;
  const { order, names, projects, labelOf } = useGraphWords(collections);
  const { graph, looks } = useMemo(() => {
    const merged = mergeDirectEdges(whole.graph, whole.direct);
    const { edges, looks } = wordLinks(merged, labelOf);
    return { graph: { ...merged, edges }, looks };
  }, [whole, labelOf]);
  const content = useMemo(
    () => graphContent(graph, filter.linkedOnly),
    [graph, filter.linkedOnly]
  );
  const choices = useMemo(
    () => filterChoices(content, projects, labelOf),
    [content, projects, labelOf]
  );
  const hasHubs = useMemo(() => {
    const links = content.edges.map(({ source, target }) => ({
      source: source.id,
      target: target.id,
    }));
    return findHubs(content.nodes, links, projects).size > 0;
  }, [content, projects]);
  const part = useMemo(() => {
    const nodes = filterRecords(content, filter, projects, labelOf);
    if (!nodes) return null;
    const edge = filter.links.length
      ? (one: Edge) => filter.links.includes(labelOf(one))
      : undefined;
    return { nodes, ...(edge && { edge }) };
  }, [content, filter, projects, labelOf]);
  const shown = useMemo(() => {
    if (!part) return content;
    const { nodes, edge } = part;
    return {
      ...content,
      nodes: content.nodes.filter(({ id }) => nodes.has(id)),
      edges: content.edges.filter(
        (one) =>
          nodes.has(one.source.id) &&
          nodes.has(one.target.id) &&
          (!edge || edge(one))
      ),
    };
  }, [content, part]);

  const total = graph.nodes.length;
  const isPart = shown.nodes.length < total;
  const nodeAt = (id: string | undefined) =>
    id === undefined ? undefined : shown.nodes.find((node) => node.id === id);
  const words = find.trim();
  const found = useMemo(
    () => (words ? findRecords(shown.nodes, words) : []),
    [shown, words]
  );
  const matches = useMemo(
    () => (words ? new Set(found.map(({ id }) => id)) : null),
    [found, words]
  );
  const marked = nodeAt(chosen);
  const from = nodeAt(ends?.from);
  const to = from && nodeAt(ends?.to);
  const path = useMemo(
    () =>
      from && to ? findPath(from.id, to.id, shown.nodes, shown.edges) : null,
    [from, to, shown]
  );
  const focus = useMemo(() => {
    if (path) return new Set(path.map(({ node }) => node.id));
    if (!marked || !steps || from) return null;
    return new Set(recordsWithin(marked.id, steps, shown.edges));
  }, [path, marked, steps, from, shown]);
  const ideas = useMemo(() => {
    const note = (node: GraphNode) => t('graph.links', { n: node.degree });
    const loose = unlinked(shown.nodes);
    return {
      loose: loose.length,
      sections: [
        {
          title: t('identity.you'),
          nodes: shown.nodes.filter(({ id }) => id === you),
          note,
        },
        {
          title: t('graph.mostLinked'),
          nodes: mostLinked(
            shown.nodes.filter(({ id }) => id !== you),
            FEW_IDEAS
          ),
          note,
        },
        {
          title: t('graph.noLinks'),
          nodes: loose.slice(0, FEW_IDEAS),
          note: (node: GraphNode) => names.get(node.collectionId),
        },
      ],
    };
  }, [shown, names, you, t]);
  const direct = useMemo(() => {
    if (!open) return [];
    if (!frame) return directOf(open.id, whole);
    // The past has no other list of links, so all of them come from the map.
    const links = graph.edges.map((edge, index) => {
      const { state } = frame.edges[index] ?? {};
      const change = state === 'added' ? 'linkAdded' : 'linkRemoved';
      const label = edge.words || t('graph.directEdgeUnlabelled');
      return {
        id: String(index),
        source: edge.source,
        target: edge.target,
        label: state ? `${label} (${word(change)})` : label,
      };
    });
    return directOf(open.id, { ...whole, direct: links });
  }, [open, frame, whole, graph, t, word]);
  /** What changed last at that time. The past lists it first, the present has the time of each. */
  const latest = useMemo(() => {
    const nodes = frame
      ? graph.nodes
      : [...graph.nodes].sort(
          (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)
        );
    return nodes
      .map(({ title }) => title.trim())
      .filter(Boolean)
      .slice(0, 4);
  }, [frame, graph]);

  const hasProjects = content.nodes.some(({ collectionId }) =>
    projects.has(collectionId)
  );
  const layout =
    arrangement === 'projects' && !hasProjects ? 'groups' : arrangement;
  const titleOf = useCallback(
    (title: GroupTitle) => {
      if (title.kind !== 'period')
        return t(title.kind === 'none' ? 'graph.noProject' : 'graph.undated');
      const { unit, day } = title;
      if (unit === 'day') return showDate(day, language);
      const date = new Date(`${day}T12:00`);
      const year = date.getFullYear();
      if (unit === 'quarter')
        return t('graph.quarter', {
          n: Math.floor(date.getMonth() / 3) + 1,
          year,
        });
      return date.toLocaleDateString(dateLocale(language), {
        year: 'numeric',
        ...(unit === 'month' && { month: 'short' }),
      });
    },
    [language, t]
  );
  const nameOf = (list: FilterList, value: string) => {
    if (list === 'types') return names.get(value) ?? value;
    if (list === 'projects')
      return (
        content.nodes.find(({ id }) => id === value)?.title ||
        t('records.untitled')
      );
    if (list === 'links') return value || t('graph.directEdgeUnlabelled');
    if (list === 'tags') return value;
    const owner = collections.find(({ fields }) =>
      fields.some(
        ({ type, options }) => type === 'choice' && options?.includes(value)
      )
    );
    return optionLabel(owner, value);
  };

  const showAll = () => setFilter(NO_FILTER);
  const showView = (next: typeof view) => {
    setOpen(undefined);
    setView(next);
  };
  // Session views use the same filters and layout controls as the map.
  const [views, save] = useModuleChoice<
    {
      id: string;
      collection: string;
      filter: GraphFilter;
      arrangement: Arrangement;
      find: string;
    }[]
  >('graph-saved', []);
  const panel = useMemo<Panel | undefined>(() => {
    if (!isLive) return;
    const rows = VIEWS.map((item) => ({
      id: item,
      text: t(`net.${item}`),
      letters: t(`net.${item}`).slice(0, 1),
    }));
    const session = language === 'vi' ? 'Trong phiên này' : 'This session';
    return {
      part: 'graph',
      selected: view,
      menus: {
        saved: [
          {
            id: 'remove-view',
            text: language === 'vi' ? 'Xóa chế độ xem' : 'Remove view',
          },
        ],
      },
      remove(id) {
        save((old) => old.filter((item) => item.id !== id));
      },
      groups: [
        { id: 'graph-views', text: t('net.view'), rows },
        {
          id: 'graph-filters',
          text: t('graph.filters'),
          rows: [
            { id: 'graph-all', text: t('graph.clearFilters'), letters: '∞' },
            { id: 'linked', text: t('graph.linkedOnly'), letters: '↔' },
            { id: 'loose', text: t('graph.looseOnly'), letters: '○' },
          ],
        },
        {
          id: 'graph-saved',
          text: t('graph.savedViews') + ' · ' + session,
          rows: [
            ...(view === 'map' && views.length < 12
              ? [{ id: 'save-view', text: t('graph.saveView'), letters: '+' }]
              : []),
            ...views.map((item, at) => ({
              id: item.id,
              menu: 'saved',
              text: item.find || t('net.map') + ' ' + (at + 1),
              letters: String(at + 1),
            })),
          ],
        },
      ].filter((group) => group.rows.length),
      open(id) {
        const next = VIEWS.find((item) => item === id);
        if (next) {
          setOpen(undefined);
          setView(next);
          return;
        }
        if (id === 'save-view') {
          const item = {
            id: crypto.randomUUID(),
            collection,
            filter,
            arrangement,
            find,
          };
          save((old) => (old.length < 12 ? [...old, item] : old));
          return;
        }
        const saved = views.find((item) => item.id === id);
        if (!saved && !['graph-all', 'linked', 'loose'].includes(id)) return;
        setOpen(undefined);
        setView('map');
        setSteps(0);
        setChosen(undefined);
        setEnds(undefined);
        setFind(saved?.find ?? '');
        if (saved) {
          setArrangement(saved.arrangement);
          onCollection(saved.collection);
        }
        setFilter(
          saved?.filter ?? {
            ...NO_FILTER,
            linkedOnly: id === 'linked',
            looseOnly: id === 'loose',
          }
        );
      },
    };
  }, [
    isLive,
    t,
    language,
    view,
    views,
    collection,
    onCollection,
    filter,
    arrangement,
    find,
    save,
    setView,
    setFind,
    setArrangement,
    setFilter,
  ]);
  usePanel(panel);
  const openRecord = (record: LinkedRecord) => {
    if (!open)
      opener.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
    setChosen(record.id);
    setOpen(record);
  };
  const openNode = (node: GraphNode) => {
    // While the other end of a path is wanted, a record on the map answers that.
    if (from && !ends?.to) {
      if (node.id !== from.id) setEnds({ from: from.id, to: node.id });
      return;
    }
    openRecord(node);
  };
  const goTo = (record: { id: string }) => {
    setChosen(record.id);
    setJump({ id: record.id });
  };
  const focusOn = (node: GraphNode | undefined, within: number) => {
    if (node) setChosen(node.id);
    setEnds(undefined);
    setSteps(within);
  };
  const toMap = () =>
    page.current
      ?.querySelector<HTMLElement>('[role=application]')
      ?.focus({ preventScroll: true });
  const close = () => {
    setOpen(undefined);
    if (opener.current?.isConnected)
      opener.current.focus({ preventScroll: true });
    else toMap();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // Menus report here too, although they stand elsewhere on the page.
    const { target } = event;
    const isOurs =
      target instanceof Node && event.currentTarget.contains(target);
    if (event.defaultPrevented || event.repeat || !isOurs) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.nativeEvent.isComposing || isWriting(target)) return;
    if (event.key === '/') searchField.current?.focus();
    else if (event.key.toLowerCase() === 'f' && !event.shiftKey)
      setFull(!isFull);
    else if (event.key !== 'Escape') return;
    else if (open) close();
    else if (focus || from) focusOn(undefined, 0);
    else return;
    event.preventDefault();
  };

  return (
    <div
      ref={page}
      onKeyDown={onKeyDown}
      className={cn(
        'flex min-h-0 flex-1 flex-col gap-3',
        isFull && [FULLSCREEN, 'p-3']
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <p role="status" className="mr-auto text-muted-foreground text-sm">
          {isPart
            ? t('graph.shownOf', {
                n: shown.nodes.length,
                total,
                edges: shown.edges.length,
              })
            : t('graph.summary', { nodes: total, edges: shown.edges.length })}
          {whole.graph.truncated && ` · ${t('graph.truncated')}`}
        </p>
        <div
          role="group"
          aria-label={t('net.view')}
          data-segments="outline"
          className="flex bg-card"
        >
          {VIEWS.map((item) => (
            <Button
              key={item}
              type="button"
              size="sm"
              className="h-8"
              variant={view === item ? 'secondary' : 'ghost'}
              aria-pressed={view === item}
              disabled={!isLive}
              onClick={() => showView(item)}
            >
              {t(`net.${item}`)}
            </Button>
          ))}
        </div>
        {view === 'map' && (
          <>
            <GraphSearch
              input={searchField}
              value={find}
              onChange={setFind}
              found={found}
              filtered={isPart}
              order={order}
              names={names}
              onClear={showAll}
              ideas={ideas.sections}
              {...(ideas.loose > FEW_IDEAS &&
                !filter.looseOnly && {
                  more: {
                    label: t('graph.showUnlinked', { n: ideas.loose }),
                    act: () =>
                      setFilter({
                        ...filter,
                        linkedOnly: false,
                        looseOnly: true,
                      }),
                  },
                })}
              onPick={(node) => {
                setFind('');
                if (focus && !focus.has(node.id)) focusOn(node, 0);
                goTo(node);
              }}
            />
            {(collection || whole.graph.truncated) && (
              <Select
                value={collection || ALL}
                onValueChange={(value) =>
                  onCollection(value === ALL ? '' : value)
                }
              >
                <SelectTrigger
                  className="w-40"
                  aria-label={t('graph.collection')}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>
                    {t('graph.allCollections')}
                  </SelectItem>
                  {collections.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {collectionName(item)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <GraphFilters
              filter={filter}
              onChange={setFilter}
              choices={choices}
              nameOf={nameOf}
              order={order}
            />
            {/* The last in the row: their hints open to the left, so the page never gets wider. */}
            <div data-tip-end="" className="contents">
              <GraphDisplay
                arrangement={layout}
                onArrangement={setArrangement}
                hasProjects={hasProjects}
                suggested={false}
                onSuggested={() => {}}
                suggestions={0}
              />
              {shown.nodes.length > 0 && <Picture page={page} />}
              <GraphTime
                history={history}
                paused={Boolean(open)}
                latest={latest}
              />
            </div>
          </>
        )}
        <div data-tip-end="" className="contents">
          <GraphButton
            aria-pressed={isFull}
            label={t(isFull ? 'graph.leaveFullscreen' : 'graph.fullscreen')}
            onClick={() => setFull(!isFull)}
          >
            {isFull ? (
              <Minimize2 aria-hidden="true" />
            ) : (
              <Maximize2 aria-hidden="true" />
            )}
          </GraphButton>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 md:flex-row">
        {!isLive && history.query.isError ? (
          <div
            role="alert"
            className="flex min-h-80 flex-1 flex-col items-center justify-center gap-4 rounded-lg border border-dashed p-8 text-center"
          >
            <p className="max-w-md font-medium">
              {word(wordFor(history.query.error))}
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void history.query.refetch()}
            >
              {word('again')}
            </Button>
          </div>
        ) : view === 'matrix' ? (
          <Matrix
            names={names}
            onOpen={(id) => {
              setFilter({ ...NO_FILTER, types: [id] });
              showView('map');
            }}
          />
        ) : shown.nodes.length ? (
          // `live` stays off: with it the parts would ask Lumen's own page for more.
          <GraphCanvas
            graph={graph}
            linkedOnly={filter.linkedOnly}
            projects={projects}
            order={order}
            collections={collections}
            matches={matches}
            part={part}
            view={JSON.stringify(filter)}
            focus={focus}
            selected={marked?.id}
            jump={jump}
            arrangement={layout}
            titleOf={titleOf}
            live={false}
            fullscreen={isFull}
            types={
              <Types
                choices={choices}
                filter={filter}
                onChange={setFilter}
                names={names}
                order={order}
                collections={collections}
                looks={looks}
                hubs={hasHubs}
              />
            }
            onOpen={openNode}
            onFocus={focusOn}
            className="min-h-[60dvh] min-w-0 flex-1 md:min-h-80"
          >
            {from && (!ends?.to || to) && (
              <GraphPathBar
                key={from.id}
                from={from}
                to={to}
                path={path}
                nodes={shown.nodes}
                filtered={isPart}
                order={order}
                names={names}
                labelOf={labelOf}
                onPick={(node) => setEnds({ from: from.id, to: node.id })}
                onShow={goTo}
                onClear={showAll}
                onClose={() => {
                  setEnds(undefined);
                  toMap();
                }}
              />
            )}
            {marked && !from && (
              <GraphFocusBar
                node={marked}
                steps={focus ? steps : 0}
                count={focus?.size ?? 0}
                order={order}
                live={false}
                onSteps={setSteps}
                onPath={() => {
                  setSteps(0);
                  setEnds({ from: marked.id });
                }}
                onOpen={() => openRecord(marked)}
                onClose={() => setChosen(undefined)}
              />
            )}
          </GraphCanvas>
        ) : (
          <GraphEmpty
            reason={
              total || countFilters(filter)
                ? { kind: 'filtered', hidden: total, onShowAll: showAll }
                : {
                    kind: 'collectionEmpty',
                    onShowAll: () => onCollection(''),
                  }
            }
          />
        )}
        {open && (
          <Details
            key={open.id}
            node={open}
            collections={collections}
            order={order}
            direct={direct}
            at={frame && momentOf(frame, open.id)}
            onOpen={(record) => {
              openRecord(record);
              goTo(record);
            }}
            onClose={close}
          />
        )}
      </div>
    </div>
  );
}
