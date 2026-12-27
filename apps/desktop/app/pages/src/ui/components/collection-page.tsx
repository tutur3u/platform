import { useHotkey } from '@tanstack/react-hotkeys';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { RowSelectionState } from '@tanstack/react-table';
import { BarChart3, Waypoints } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { toast } from '@tuturuuu/ui/sonner';
import { Tabs, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { slides } from '../lib/sliding-mark';
import { useId, useMemo, useRef, useState } from 'react';
import { relationIds } from '../../domain/fields';
import { startInLine } from '../../domain/value-lists';
import { ORGANIZATIONS, PARENT } from '../../mind/types';
import { inTree } from '../../profile/tree';
import { api } from '../api';
import { useOpenChat } from '../chat-api';
import { useI18n } from '../i18n';
import { counted } from '../lib/counted';
import { downloadRecords, downloadText } from '../lib/download';
import { filterRows, sortRows } from '../lib/explorer-query';
import { GRAPH_MOST, graphFocus } from '../lib/graph-focus';
import { useSearchPart } from '../lib/list-state';
import { transactions } from '../lib/ledger';
import { hasTag, splitTags, tagField, taskFields, taskStatus, todayIso } from '../lib/records';
import { addTag } from '../lib/save-changes';
import { useFieldColumns } from '../lib/use-field-columns';
import { useNarrow } from '../lib/use-narrow';
import { useRoomy } from '../lib/use-roomy';
import { listPage, usePageContext } from '../page-context';
import { RECORD_PAGE, collectionsQuery, recordsQuery, useInvalidate } from '../queries';
import { collectionRoute } from '../router';
import { NoMatch } from '../routes/explorer/all-records';
import { ExplorerFrame } from '../routes/explorer/frame';
import { type CardContent, RecordCards } from '../routes/explorer/record-cards';
import { useRecordWork } from '../routes/explorer/record-work';
import type { CollectionSearch } from '../routes/explorer/search';
import { type Chip, ListToolbar } from '../routes/explorer/toolbar';
import { useGroups } from '../routes/explorer/use-groups';
import type { Collection, StoredRecord } from '../types';
import { useUiActions } from '../ui-events';
import { ChoiceBadge } from './choice-badge';
import { CollectionHeader } from './collection-header';
import { DataRelevance } from './data-relevance';
import { DatasetDialog } from './dataset-dialog';
import { DatasetSnapshotDialog } from './dataset-snapshot';
import { DateText } from './date-text';
import { EmptyRecords } from './empty-records';
import { ErrorState } from './error-state';
import { ExportPreview, type JsonExport } from './export-preview';
import { useValueText } from './field-value';
import { ImportDialog } from './import-dialog';
import { Loading } from './loading';
import { MissingRecord } from './not-found';
import { FoundNames, FoundWindow } from './organization-find';
import { RecordMenus } from './record-menu';
import { RecordTable } from './record-table';
import { MissingCollection } from '../routes/explorer/missing-collection';
import { RelationChips } from './relation-input';
import { ResearchPanel } from './research-panel';
import { SelectionBar } from './selection-bar';
import { TransactionTotals } from './transaction-totals';

const NONE: never[] = [];
/** All a collection can hold. */
const EVERY = 20_000;

export function CollectionPage() {
  const { collectionId } = collectionRoute.useParams();
  const collections = useQuery(collectionsQuery);
  const search = collectionRoute.useSearch();
  const collection = collections.data?.find((item) => item.id === collectionId);
  if (!collection) return collections.isError ? <ErrorState error={collections.error} onRetry={() => void collections.refetch()} />
    : collections.data ? <MissingCollection key={collectionId} search={search} /> : null;
  return <CollectionView key={collection.id} collection={collection} collections={collections.data ?? []} search={search} />;
}

function CollectionView({ collection, collections, search }: { collection: Collection; collections: Collection[]; search: CollectionSearch }) {
  const { t, language, errorMessage, collectionName } = useI18n();
  const update = useSearchPart<CollectionSearch>();
  const invalidate = useInvalidate();
  const narrow = useNarrow();
  const searchInput = useRef<HTMLInputElement>(null);
  const analysisId = useId();
  const [analysisScope, setAnalysisScope] = useState<'visible' | 'selected'>();
  const [limit, setLimit] = useState(RECORD_PAGE);
  const [selection, setSelection] = useState<RowSelectionState>({});
  const [dialog, setDialog] = useState<'found' | 'import' | 'fields' | 'snapshot' | 'relevance'>();
  const [exportPreview, setExportPreview] = useState<JsonExport>();
  const name = collectionName(collection);

  const totals = collection.id === transactions && search.as === 'totals';
  // Order, groups, filters and totals mean something only over every record.
  const whole = Boolean(totals || search.sort || search.group || search.f || search.tag || search.status);
  const records = useQuery(recordsQuery(collection.id, search.q ?? '', whole ? EVERY : limit));
  const all = records.data?.records ?? (NONE as StoredRecord[]);
  const total = records.data?.total ?? collection.count;
  const partial = Boolean(records.data && total > all.length);
  const updating = records.isPlaceholderData || records.isPending;

  const columns = useFieldColumns(collection);

  const tags = tagField(collection.fields);
  const tasks = useMemo(() => taskFields(collection.fields), [collection.fields]);
  const today = todayIso();
  const inState = useMemo(() => all.filter((record) => (!search.tag || hasTag(record, tags, search.tag)) &&
    (!search.status || !tasks || taskStatus(record.data, tasks, today) === search.status)), [all, search.tag, search.status, tags, tasks, today]);
  const sorted = useMemo(() => sortRows(filterRows(inState, columns, search.f), columns, search.sort, language), [inState, columns, search.f, search.sort, language]);
  // Parts of an organization stand below it, and next to each other in the order that was asked for.
  const tree = useMemo(() => collection.id === ORGANIZATIONS && !search.group ? inTree(sorted, ({ id }) => id, ({ data }) => relationIds(data[PARENT])[0]) : undefined, [collection.id, search.group, sorted]);
  const shown = useMemo(() => tree?.map(({ item }) => item) ?? sorted, [tree, sorted]);
  const depths = useMemo(() => new Map(tree?.map(({ item, depth }) => [item.id, depth])), [tree]);
  const { groups, toggle, ordered } = useGroups(shown, columns, search.group);
  const order = useMemo(() => ordered.map((record) => record.id), [ordered]);
  const selected = useMemo(() => shown.filter((record) => selection[record.id] === true), [shown, selection]);

  const found = search.record ? all.find((record) => record.id === search.record) : undefined;
  const deepLink = useQuery({
    queryKey: ['record', search.record], enabled: Boolean(search.record && !found),
    queryFn: () => api<StoredRecord>(`/api/records/${search.record}`),
  });
  const open = found ?? (deepLink.data?.collectionId === collection.id ? deepLink.data : undefined);
  usePageContext(listPage({ record: open?.id, selected: selected.map(({ id }) => id), dataset: collection.id, q: search.q, f: search.f, tag: search.tag, status: search.status }));
  const openId = (id: string | undefined) => update({ record: id }, true);
  const work = useRecordWork({
    collection, collections, recent: all, record: open, order, onOpen: openId,
    onTag: (tag) => update({ tag, record: undefined }), onConverted: () => setSelection({}),
  });

  const startChat = useOpenChat();
  const ask = (list?: StoredRecord[]) => void startChat(
    list?.length ? { kind: 'records', ids: list.slice(0, 200).map((record) => record.id) } : { kind: 'collections', ids: [collection.id] }, name,
  ).catch((error) => toast.error(errorMessage(error)));
  const exportAll = async (format: 'csv' | 'json') => {
    try {
      const file = await api<{ fileName: string; content: string }>(`/api/collections/${collection.id}/export?format=${format}`);
      if (format === 'json') return setExportPreview(file);
      downloadText(file.fileName, file.content);
      toast.success(t('records.exported', { name: file.fileName }));
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  useUiActions((action) => {
    if (action === 'generate') work.generate();
    else if (action === 'add-record') work.add();
    else if (action === 'import') setDialog('import');
    else if (action === 'ask') ask();
    else if (action === 'export-csv') void exportAll('csv');
    else if (action === 'export-json') void exportAll('json');
    else if (action === 'focus-search') searchInput.current?.focus();
  });
  const free = !work.busy && !dialog && !open;
  useHotkey('G', () => work.generate(), { ignoreInputs: true, enabled: free });
  useHotkey('N', work.add, { ignoreInputs: true, enabled: free });
  useHotkey('/', () => searchInput.current?.focus(), { ignoreInputs: true });

  const card = useRecordCard(collection, (tag) => update({ tag }));
  const cards = (search.as === 'table' || search.as === 'cards' ? search.as : narrow ? 'cards' : 'table') === 'cards';
  const { q, sort, group, as, f, tag, status } = search;
  const view = { q, sort, group, as, f, tag, status };
  const filtered = Boolean(tag || status || q || f);
  const chips: Chip[] = tag ? [{ key: 'tag', label: t('records.taggedWith', { tag }), clear: () => update({ tag: undefined }) }] : [];
  const focus = selected.length > 0 ? graphFocus(selected.slice(0, GRAPH_MOST).map((record) => record.id)) : undefined;
  const analyzing = Boolean(analysisScope) && !totals;
  // Either the records scroll inside the page or the page scrolls, never both.
  const fill = useRoomy() && !analyzing && !totals && shown.length > 0;

  return (
    <ExplorerFrame tab="records" collection={collection.id} search={search} view={view} intake={free} fill={fill}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
          <CollectionHeader
            collection={collection}
            count={shown.length === total || partial ? t(counted('records.count', total), { n: total.toLocaleString(language) }) : t('ex.countOf', { n: shown.length.toLocaleString(language), total: collection.count.toLocaleString(language) })}
            onGenerate={() => work.generate()}
            onAdd={work.add}
            onImport={() => setDialog('import')}
            onExport={(format) => void exportAll(format)}
            onAsk={() => ask()}
            onEditFields={() => setDialog('fields')}
            onSnapshot={() => setDialog('snapshot')}
            onRelevance={() => setDialog('relevance')}
          />

          {collection.id === ORGANIZATIONS && <FoundNames className="self-start" onOpen={() => setDialog('found')} />}
          {(all.length > 0 || filtered || records.isPending) && (
            <ListToolbar columns={columns} rows={inState} search={search} onChange={(part) => update(part)} cards={cards} totals={collection.id === transactions ? totals : undefined} order={t('ex.lastAdded')} chips={chips}
              view={{ collection: collection.id, search: view }} input={searchInput}>
              {tasks && (
                <Tabs value={status ?? 'all'} onValueChange={(value) => update({ status: value === 'all' ? undefined : value as 'open' })} className="max-sm:order-last max-sm:w-full">
                  <TabsList ref={slides} className="h-9 max-sm:w-full">
                    <TabsTrigger value="all">{t('tasks.all')}</TabsTrigger>
                    <TabsTrigger value="open">{t('tasks.open')}</TabsTrigger>
                    <TabsTrigger value="overdue">{t('tasks.overdue')}</TabsTrigger>
                    <TabsTrigger value="done">{t('tasks.done')}</TabsTrigger>
                  </TabsList>
                </Tabs>
              )}
              {!totals && <Button type="button" size="sm" className="h-9" variant={analyzing ? 'secondary' : 'outline'} aria-expanded={analyzing} aria-controls={analyzing ? analysisId : undefined}
                aria-label={t('research.analyze')} title={t('research.analyze')} disabled={!analyzing && (updating || records.isError || !shown.length)}
                onClick={() => setAnalysisScope(analyzing ? undefined : selected.length ? 'selected' : 'visible')}>
                <BarChart3 aria-hidden="true" /><span className="max-2xl:sr-only">{t('research.analyze')}</span>
              </Button>}
            </ListToolbar>
          )}

          {analysisScope && !totals && (
            <div id={analysisId}>
              {updating ? <Loading /> : !records.isError && shown.length > 0 && (
                <ResearchPanel collection={collection} visible={shown} selected={selected} scope={analysisScope} onScope={setAnalysisScope} filtered={filtered} partial={partial}
                  onSelect={(rows) => setSelection(Object.fromEntries(rows.map((row) => [row.id, true])))} onOpen={(record) => openId(record.id)} />
              )}
            </div>
          )}

          {records.isPending ? (
            <div className="space-y-2" role="status" aria-label={t('app.loading')}>
              {Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-11 w-full" />)}
            </div>
          ) : records.isError ? <ErrorState error={records.error} onRetry={() => void records.refetch()} />
            : totals && !(filtered && shown.length === 0) ? (
              <TransactionTotals records={shown} waiting={partial && updating} partial={partial} by={search.group === 'date' ? 'month' : 'category'}
                onBy={(by) => update({ group: by === 'month' ? 'date' : undefined })} onAdd={work.add} onOpen={(record) => openId(record.id)} />
            ) : shown.length === 0 ? filtered ? <NoMatch /> : (
              <EmptyRecords collection={collection} filtered={false} onGenerate={() => work.generate()} onAdd={work.add} onImport={() => setDialog('import')} />
            ) : <RecordMenus onOpen={openId}>{cards ? (
              <RecordCards fill={fill} rows={shown} groups={groups} onToggle={toggle} label={name} card={(record) => ({ ...card(record), depth: depths.get(record.id) })} onOpen={(record) => openId(record.id)} activeId={open?.id} highlighted={work.highlighted}
                selection={{ has: (id) => selection[id] === true, set: (id, on) => setSelection(({ [id]: _, ...rest }) => on ? { ...rest, [id]: true } : rest) }} />
            ) : (
              <RecordTable fill={fill} collection={collection} label={name} records={shown} depths={depths} groups={groups} onToggleGroup={toggle} sort={sort} onSort={(next) => update({ sort: next })}
                selection={selection} onSelectionChange={setSelection} highlighted={work.highlighted} activeId={open?.id}
                onOpen={(record) => openId(record.id)} onSave={work.save} onTag={(next) => update({ tag: next })} />
            )}</RecordMenus>}
          {partial && !whole && shown.length > 0 && (
            <Button variant="ghost" size="sm" className="shrink-0 self-center" onClick={() => setLimit(limit + RECORD_PAGE)}>{t('ex.shownOf', { n: all.length.toLocaleString(language), total: total.toLocaleString(language) })}</Button>
          )}
      </div>

      <MissingRecord id={open ? undefined : search.record} collectionId={collection.id} onClose={() => openId(undefined)} />
      {collection.id === ORGANIZATIONS && <FoundWindow open={dialog === 'found'} onOpenChange={(on) => setDialog(on ? 'found' : undefined)} />}
      <SelectionBar
        count={selected.length}
        canTag={Boolean(tags)}
        onClear={() => setSelection({})}
        onDelete={() => {
          void work.actions.remove(selected);
          setSelection({});
        }}
        onCopy={(format) => void work.actions.copy(selected, format)}
        onExport={(format) => {
          downloadRecords(collection, selected, format);
          toast.success(t('records.exportedSelection', { n: selected.length }));
        }}
        onTag={async (next) => {
          if (!tags) return;
          let changed = 0;
          for (const record of selected) if (await addTag(record, tags, next).then(() => true, () => false)) changed += 1;
          await invalidate();
          toast.success(t('records.tagged', { n: changed, tag: next }));
        }}
        onConvert={() => work.convert(selected)}
        onDuplicate={() => void work.actions.duplicate(selected)}
        onAsk={() => ask(selected)}
        onMoreLike={() => work.generate(selected.slice(0, 5))}
        graph={focus && (selected.length > GRAPH_MOST
          ? <Button size="sm" variant="ghost" disabled title={t('ex.graphMost', { n: GRAPH_MOST })}><Waypoints aria-hidden="true" />{t('ex.showInGraph')}</Button>
          : <Button asChild size="sm" variant="ghost"><Link to="/graph" search={focus}><Waypoints aria-hidden="true" />{t('ex.showInGraph')}</Link></Button>)}
      />

      {work.view}
      <ImportDialog open={dialog === 'import'} onOpenChange={(value) => !value && setDialog(undefined)} collection={collection} onImported={work.highlight} />
      <ExportPreview file={exportPreview} close={() => setExportPreview(undefined)} />
      <DatasetDialog open={dialog === 'fields'} onOpenChange={(value) => !value && setDialog(undefined)} collection={collection} />
      <DatasetSnapshotDialog open={dialog === 'snapshot'} collection={collection.id} close={() => setDialog(undefined)} />
      <DataRelevance open={dialog === 'relevance'} collection={collection.id} close={() => setDialog(undefined)} />
    </ExplorerFrame>
  );
}

/** A record of this collection as a card: its text, then its choices, dates, links and tags. */
function useRecordCard(collection: Collection, onTag: (tag: string) => void) {
  const { t, fieldLabel } = useI18n();
  const valueText = useValueText();
  const tags = tagField(collection.fields);
  const tasks = taskFields(collection.fields);
  const today = todayIso();
  const [title, ...rest] = collection.fields;
  const long = rest.find((field) => field.type === 'longtext');
  return (record: StoredRecord): CardContent => {
    const names = splitTags(tags && record.data[tags.key]);
    const parts = rest.filter((field) => !(field === tasks?.done && collection.fields.some(({ key }) => key === 'status')) && field !== long && field !== tags && field.type !== 'longtext' && record.data[field.key] !== null && record.data[field.key] !== undefined && record.data[field.key] !== '' && record.data[field.key] !== false).slice(0, 5);
    const overdue = Boolean(tasks && taskStatus(record.data, tasks, today) === 'overdue');
    return {
      id: record.id, title: String(record.data[title!.key] ?? ''), synthetic: record.synthetic, text: long && startInLine(collection.id, long.key, String(record.data[long.key] ?? ''), 220, { noHeadings: true }),
      details: parts.length || names.length ? <>
        {parts.map((field) => {
          const value = record.data[field.key]!;
          if (field.type === 'choice') return <ChoiceBadge key={field.key} collection={collection} value={String(value)} />;
          if (field.type === 'relation') return <RelationChips key={field.key} field={field} value={value} />;
          if (field.type === 'boolean') return <Badge key={field.key} variant="secondary">{fieldLabel(collection, field)}</Badge>;
          if (field.type === 'date') return overdue && field === tasks?.due ? <Badge key={field.key} variant="error"><DateText value={String(value)} /></Badge>
            : <DateText key={field.key} value={String(value)} className="text-muted-foreground" />;
          return <span key={field.key} className="min-w-0 max-w-full truncate text-muted-foreground" title={`${fieldLabel(collection, field)}: ${valueText(collection, field, value)}`}>{valueText(collection, field, value)}</span>;
        })}
        {names.slice(0, 4).map((name) => <Badge key={name} variant="secondary" asChild><button type="button" className="relative z-1 max-w-36 cursor-pointer" title={t('records.taggedWith', { tag: name })} onClick={() => onTag(name)}><span className="truncate">{name}</span></button></Badge>)}
        {names.length > 4 && <span className="text-muted-foreground">+{names.length - 4}</span>}
      </> : undefined,
    };
  };
}
