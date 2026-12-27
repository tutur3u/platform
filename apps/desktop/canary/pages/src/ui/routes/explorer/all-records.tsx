import { useHotkey } from '@tanstack/react-hotkeys';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, ChartNoAxesCombined, MoreHorizontal, SearchX, WandSparkles } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { cn } from '@tuturuuu/utils/format';
import { type ReactNode, useMemo, useRef, useState } from 'react';
import { startInLine } from '../../../domain/value-lists';
import type { RecordSummary } from '../../../mind/explorer';
import { BY_HAND } from '../../../mind/types';
import { api } from '../../api';
import { RecordMenus, RowMenuButton } from '../../components/record-menu';
import { ChoiceBadge } from '../../components/choice-badge';
import { CollectionIcon } from '../../components/collection-icon';
import { DataRelevance } from '../../components/data-relevance';
import { DateText } from '../../components/date-text';
import { ErrorState } from '../../components/error-state';
import { MissingRecord } from '../../components/not-found';
import { PopulateButton } from '../../components/populate/populate-button';
import { PopulateDialog } from '../../components/populate/populate-dialog';
import { usePopulateText } from '../../components/populate/use-populate-text';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../../components/single-line-menu';
import { VirtualTable } from '../../components/virtual-table';
import { allRecordsQuery, matchesQuery } from '../../explorer-api';
import { useI18n } from '../../i18n';
import { counted } from '../../lib/counted';
import { CHANGED, type Column, CREATED, DUE, filterRows, LINKED, matchesWords, SOURCE, sortRows, typedFirst } from '../../lib/explorer-query';
import { useSearchPart } from '../../lib/list-state';
import { useNarrow } from '../../lib/use-narrow';
import { useRoomy } from '../../lib/use-roomy';
import { sourcesQuery } from '../../mind-api';
import { listPage, usePageContext } from '../../page-context';
import { collectionsQuery } from '../../queries';
import type { Collection, StoredRecord } from '../../types';
import { useUiActions } from '../../ui-events';
import { ExplorerFrame } from './frame';
import { SectionHead } from './section-head';
import { RecordCards } from './record-cards';
import { useRecordWork } from './record-work';
import type { RecordsSearch } from './search';
import { ListToolbar } from './toolbar';
import { AllSelection } from './all-selection';
import { useGroups } from './use-groups';

const NONE: never[] = [];

/** Every record of every collection in one list. */
export function AllRecords({ search }: { search: RecordsSearch }) {
  const { t, language, optionLabel, collectionName } = useI18n();
  const { p } = usePopulateText();
  const update = useSearchPart<RecordsSearch>();
  const narrow = useNarrow();
  const input = useRef<HTMLInputElement>(null);
  const [relevance, setRelevance] = useState(false);
  const [populating, setPopulating] = useState(false);
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  const query = useQuery(allRecordsQuery);
  const collections = useQuery(collectionsQuery).data ?? (NONE as Collection[]);
  const sources = useQuery(sourcesQuery).data?.sources;
  const matches = useQuery(matchesQuery(search.q ?? ''));
  const byId = useMemo(() => new Map(collections.map((item) => [item.id, item])), [collections]);
  const records = query.data?.records ?? (NONE as RecordSummary[]);

  const columns = useMemo((): Column<RecordSummary>[] => [
    { key: 'title', label: t('ex.title'), kind: 'text', read: (row) => row.title || null },
    { key: 'collection', label: t('ex.collection'), kind: 'choice', read: (row) => row.collectionId, options: collections.map((item) => ({ value: item.id, label: collectionName(item) })) },
    { key: 'status', label: t('ex.status'), kind: 'choice', read: (row) => row.status ?? null, name: (value) => optionLabel(undefined, value) },
    { key: 'tags', label: t('ex.tags'), kind: 'tags', read: (row) => row.tags?.join(',') ?? null },
    { key: 'date', label: t('ex.date'), kind: 'date', read: (row) => row.date ?? null },
    { key: SOURCE, label: t('ex.source'), kind: 'choice', read: (row) => row.source ?? null,
      options: [...(sources ?? []).filter((item) => item.kind !== 'upload').map((item) => ({ value: item.id, label: item.name })), { value: BY_HAND, label: t('ex.byHand') }] },
    { key: CHANGED, label: t('ex.changed'), kind: 'date', read: (row) => row.updatedAt },
    { key: CREATED, label: t('ex.created'), kind: 'date', read: (row) => row.createdAt },
    { key: DUE, label: t('ex.due'), kind: 'date', read: (row) => row.due ?? null },
    { key: LINKED, label: t('ex.linked'), kind: 'boolean', read: (row) => row.alone ? 'false' : 'true', options: [{ value: 'true', label: t('app.yes') }, { value: 'false', label: t('app.no') }] },
  ], [t, optionLabel, collectionName, collections, sources]);

  // Words shown on screen match at once; the server adds records that hold them deeper in their text.
  const deeper = matches.isPlaceholderData ? undefined : matches.data;
  const found = useMemo(() => {
    if (!search.q) return records;
    const ids = new Set(deeper?.ids);
    return typedFirst(records.filter((row) => ids.has(row.id) || matchesWords(row, search.q!)), search.q, deeper?.exact);
  }, [records, search.q, deeper]);
  const rows = useMemo(() => sortRows(filterRows(found, columns, search.f), columns, search.sort, language), [found, columns, search.f, search.sort, language]);
  const { groups, toggle, ordered } = useGroups(rows, columns, search.group);
  const order = useMemo(() => ordered.map((row) => row.id), [ordered]);

  // Only what the filters show can be acted on.
  const selected = useMemo(() => rows.filter((row) => selection.has(row.id)), [rows, selection]);
  usePageContext(listPage({ record: search.record, selected: selected.map(({ id }) => id), q: search.q, f: search.f }));
  const select = (id: string, on: boolean) => setSelection((before) => {
    const next = new Set(before);
    if (on) next.add(id); else next.delete(id);
    return next;
  });

  const fill = useRoomy() && rows.length > 0;
  const cards = (search.as ?? (narrow ? 'cards' : 'table')) === 'cards';
  const view = { q: search.q, sort: search.sort, group: search.group, as: search.as, f: search.f };
  const open = (id: string | undefined) => update({ record: id }, true);
  const tagged = (tag: string) => update({ f: { ...search.f, tags: { in: [tag] } }, record: undefined });
  const sourceName = (row: RecordSummary) => row.source && (columns[5]!.options!.find((item) => item.value === row.source)?.label ?? '');
  useUiActions((action) => { if (action === 'focus-search') input.current?.focus(); });
  useHotkey('/', () => input.current?.focus(), { ignoreInputs: true });

  const sorted = search.sort?.replace(/^-/, '');
  const heading = (key: string, className?: string) => {
    const label = columns.find((column) => column.key === key)!.label;
    const down = search.sort?.startsWith('-');
    const Icon = down ? ArrowDown : ArrowUp;
    return (
      <th scope="col" aria-sort={sorted === key ? down ? 'descending' : 'ascending' : undefined} className={cn('h-10 whitespace-nowrap border-b px-3 text-left font-medium text-muted-foreground', className)}>
        <button type="button" onClick={() => update({ sort: sorted !== key ? key : down ? undefined : `-${key}` })}
          className="inline-flex items-center gap-1 rounded-sm hover:text-foreground">
          {label}{sorted === key && <Icon aria-hidden="true" className="size-3.5" />}
        </button>
      </th>
    );
  };
  const tags = (row: RecordSummary, most: number): ReactNode => <>
    {row.tags?.slice(0, most).map((tag) => <Badge key={tag} variant="secondary" asChild><button type="button" className="relative z-1 max-w-32 cursor-pointer" title={t('records.taggedWith', { tag })} onClick={() => tagged(tag)}><span className="truncate">{tag}</span></button></Badge>)}
    {(row.tags?.length ?? 0) > most && <span className="text-muted-foreground text-xs">+{row.tags!.length - most}</span>}
  </>;

  return (
    <ExplorerFrame tab="records" search={search} view={view} intake={!search.record} fill={fill}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
          <SectionHead title={t('ex.allRecords')} detail={
              <p aria-live="polite" className="text-muted-foreground text-sm">{query.isPending ? '\u00a0' : rows.length === records.length ? t(counted('records.count', records.length), { n: records.length.toLocaleString(language) })
                : t('ex.countOf', { n: rows.length.toLocaleString(language), total: records.length.toLocaleString(language) })}</p>}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label={t('records.more.actions')} title={t('records.more.actions')}><MoreHorizontal /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuItem onSelect={() => setPopulating(true)}><WandSparkles />{p('populate.button')}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setRelevance(true)}><ChartNoAxesCombined />{t('data.relevanceHistory')}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SectionHead>
          {query.isError ? <ErrorState error={query.error} onRetry={() => void query.refetch()} /> : query.isPending ? (
            <div className="space-y-3" role="status" aria-label={t('app.loading')}>
              <Skeleton className="h-9 w-full" />
              <div className="space-y-2">{Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-11 w-full" />)}</div>
            </div>
          ) : records.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed p-6">
              <p className="text-muted-foreground text-sm">{t('data.processedEmpty')}</p><PopulateButton size="sm" />
            </div>
          ) : <>
            <ListToolbar columns={columns} rows={found} search={search} onChange={(part) => update(part)} cards={cards} order={t('ex.lastChanged')} view={{ search: view }} input={input} />
            <RecordMenus onOpen={open}>{rows.length === 0 ? <NoMatch /> : cards ? (
              <RecordCards fill={fill} rows={rows} groups={groups} onToggle={toggle} label={t('ex.allRecords')} activeId={search.record} selection={{ has: (id) => selection.has(id), set: select }} onOpen={(row) => open(row.id)} card={(row) => ({
                id: row.id, title: row.title, text: row.text && startInLine(row.collectionId, byId.get(row.collectionId)?.fields.find(({ type }) => type === 'longtext')?.key ?? '', row.text, 220, { noHeadings: true }), synthetic: row.synthetic,
                icon: <CollectionIcon collection={byId.get(row.collectionId)} className="size-4 text-muted-foreground" />,
                details: (row.status || row.tags?.length) ? <>{row.status && <ChoiceBadge value={row.status} />}{tags(row, 3)}</> : undefined,
                footer: <><span className="min-w-0 truncate">{byId.get(row.collectionId) && collectionName(byId.get(row.collectionId)!)}</span><DateText className="ml-auto shrink-0" value={row.updatedAt} relative={false} /></>,
              })} />
            ) : (
              <VirtualTable fill={fill} rows={rows} groups={groups} onToggle={toggle} columns={7} label={t('ex.allRecords')} head={
                <tr>
                  <th scope="col" className="list-pinned h-10 w-10 min-w-10 border-b px-3 text-left"><Checkbox aria-label={t('records.selectAll')} checked={selected.length === rows.length ? true : selected.length > 0 ? 'indeterminate' : false}
                    onCheckedChange={(on) => setSelection(new Set(on === true ? rows.map((row) => row.id) : []))} /></th>
                  {heading('title', 'list-pinned list-pinned-title w-2/5')}{heading('collection')}{heading('status')}{heading('tags', 'hidden 2xl:table-cell')}{heading(SOURCE, 'hidden xl:table-cell')}{heading(CHANGED)}</tr>}>
                {(row, height) => {
                  const collection = byId.get(row.collectionId);
                  const cell = 'border-b px-3 py-1';
                  return (
                    <tr key={row.id} data-record-row={row.id} data-row={search.record === row.id ? 'open' : selection.has(row.id) ? 'selected' : ''} className={cn(height, 'group')}>
                      <td className={cn(cell, 'list-pinned')}><Checkbox aria-label={t('ex.selectNamed', { name: row.title || t('records.untitled') })} checked={selection.has(row.id)} onCheckedChange={(on) => select(row.id, on === true)} /></td>
                      <td className={cn(cell, 'list-pinned list-pinned-title max-w-0')}>
                        <span className="flex min-w-0 items-center gap-2">
                          <CollectionIcon collection={collection} className="size-4 shrink-0 text-muted-foreground" />
                          <button type="button" onClick={() => open(row.id)} title={row.title}
                            className="row-title min-w-0 truncate rounded-sm text-left font-medium hover:underline">{row.title || t('records.untitled')}</button>
                          {row.synthetic && <Badge variant="outline" className="shrink-0 text-muted-foreground">{t('populate.synthetic')}</Badge>}
                          <RowMenuButton id={row.id} title={row.title} className="ml-auto" />
                        </span>
                      </td>
                      <td className={cell}><span className="block max-w-40 truncate text-muted-foreground" title={collection && collectionName(collection)}>{collection && collectionName(collection)}</span></td>
                      <td className={cell}>{row.status && <ChoiceBadge value={row.status} className="max-w-36" />}</td>
                      <td className={cn(cell, 'hidden 2xl:table-cell')}><span className="flex items-center gap-1">{tags(row, 2)}</span></td>
                      <td className={cn(cell, 'hidden xl:table-cell')}><span className="block max-w-44 truncate text-muted-foreground" title={sourceName(row)}>{sourceName(row)}</span></td>
                      <td className={cn(cell, 'whitespace-nowrap text-muted-foreground')}><DateText value={row.updatedAt} clock="minutes" /></td>
                    </tr>
                  );
                }}
              </VirtualTable>
            )}</RecordMenus>
          </>}
      </div>
      <AllSelection rows={selected} collections={collections} onClear={() => setSelection(new Set())} />
      <OpenRecord id={search.record} order={order} collections={collections} onOpen={open} onTag={tagged} />
      <MissingRecord id={search.record} onClose={() => open(undefined)} />
      {populating && <PopulateDialog open onOpenChange={setPopulating} />}
      <DataRelevance open={relevance} close={() => setRelevance(false)} />
    </ExplorerFrame>
  );
}

export function NoMatch() {
  const { t } = useI18n();
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-10 text-center">
      <SearchX className="size-8 text-muted-foreground" aria-hidden="true" /><p className="text-muted-foreground">{t('records.noMatch')}</p>
    </div>
  );
}

interface Opened { order: string[]; collections: Collection[]; onOpen: (id: string | undefined) => void; onTag: (tag: string) => void }

/** Opens a record over the list, whatever collection it is in. */
function OpenRecord({ id, collections, ...props }: Opened & { id?: string }) {
  const record = useQuery({
    queryKey: ['record', id], enabled: Boolean(id), queryFn: () => api<StoredRecord>(`/api/records/${id}`),
    // The last record stays while the next one is read, so the panel does not close in between.
    placeholderData: (before) => before,
  }).data;
  const collection = collections.find((item) => item.id === record?.collectionId);
  if (!collection) return null;
  return <Opened key={collection.id} collection={collection} collections={collections} record={id ? record : undefined} {...props} />;
}

function Opened({ collection, record, ...props }: Opened & { collection: Collection; record?: StoredRecord }) {
  return useRecordWork({ collection, record, onLinked: props.onOpen, recent: record ? [record] : [], ...props }).view;
}
