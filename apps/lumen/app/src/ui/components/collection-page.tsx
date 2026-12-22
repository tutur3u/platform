import { Loading } from './loading';
import { useHotkey } from '@tanstack/react-hotkeys';
import { useDebouncedValue } from '@tanstack/react-pacer';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import type { RowSelectionState, SortingState } from '@tanstack/react-table';
import { BarChart3, Search, X } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { toast } from '@tuturuuu/ui/sonner';
import { Tabs, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { useCallback, useId, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import { ExportPreview, type JsonExport } from './export-preview';
import { useI18n } from '../i18n';
import { usd } from '../model-catalog-api';
import { downloadRecords, downloadText } from '../lib/download';
import { hasTag, tagField, taskFields, taskStatus, todayIso, withTags } from '../lib/records';
import { useRecordActions } from '../lib/use-record-actions';
import { collectionRoute } from '../router';
import { collectionsQuery, metaQuery, RECORD_PAGE, recordsQuery, useCreateRecords, useInvalidate } from '../queries';
import type { Collection, RecordData, StoredRecord } from '../types';
import { useUiActions } from '../ui-events';
import { useOpenChat } from '../chat-api';
import { CollectionHeader } from './collection-header';
import { DataFrame } from './data-frame';
import { ConvertDialog } from './convert-dialog';
import { DatasetDialog } from './dataset-dialog';
import { EmptyRecords } from './empty-records';
import { ErrorState } from './error-state';
import { GenerateDialog, type GenerateMode, type GenerateResult } from './generate-dialog';
import { ImportDialog } from './import-dialog';
import { RecordPanel } from './record-panel';
import { RecordTable } from './record-table';
import { ResearchPanel } from './research-panel';
import { SelectionBar } from './selection-bar';

type Dialog =
  | { name: 'none' }
  | { name: 'generate'; mode: GenerateMode }
  | { name: 'new-record' }
  | { name: 'import' }
  | { name: 'convert'; records: StoredRecord[] }
  | { name: 'fields' };

export function CollectionPage() {
  const { collectionId } = collectionRoute.useParams();
  const collections = useQuery(collectionsQuery);
  const search = collectionRoute.useSearch();
  const collection = collections.data?.find((item) => item.id === collectionId);
  if (!collection) {
    return collections.data ? <ErrorState error={new Error('not_found')} onRetry={() => void collections.refetch()} /> : null;
  }
  return <DataFrame key={collection.id} collection={collection.id} search={search}
    processed={<CollectionView collection={collection} collections={collections.data ?? []} />} />;
}

function CollectionView({ collection, collections }: { collection: Collection; collections: Collection[] }) {
  const { t, language, errorMessage, collectionName } = useI18n();
  const search = collectionRoute.useSearch();
  const navigate = useNavigate({ from: collectionRoute.fullPath });
  const meta = useQuery(metaQuery);
  const invalidate = useInvalidate();
  const create = useCreateRecords(collection.id, 'generate');
  const searchInput = useRef<HTMLInputElement>(null);

  const [analysisScope, setAnalysisScope] = useState<'visible' | 'selected'>();
  const analyzing = Boolean(analysisScope);
  const analysisId = useId();
  const [query, setQuery] = useState('');
  const [debounced] = useDebouncedValue(query, { wait: 200 });
  const [limit, setLimit] = useState(RECORD_PAGE);
  const records = useQuery(recordsQuery(collection.id, debounced, limit));
  const [sorting, setSorting] = useState<SortingState>([]);
  const [selection, setSelection] = useState<RowSelectionState>({});
  const [highlighted, setHighlighted] = useState<Set<string>>(new Set());
  const [order, setOrder] = useState<string[]>([]);
  const [dialog, setDialog] = useState<Dialog>({ name: 'none' });

  const highlight = useCallback((created: StoredRecord[]) => {
    setHighlighted(new Set(created.map((record) => record.id)));
    setTimeout(() => setHighlighted(new Set()), 8_000);
  }, []);
  const actions = useRecordActions(collection, highlight);

  const tags = tagField(collection.fields);
  const tasks = useMemo(() => taskFields(collection.fields), [collection.fields]);
  const today = todayIso();
  const all = records.data?.records ?? [];
  const shown = useMemo(
    () =>
      all.filter(
        (record) =>
          (!search.tag || hasTag(record, tags, search.tag)) &&
          (!search.status || !tasks || taskStatus(record.data, tasks, today) === search.status)
      ),
    [all, search.tag, search.status, tags, tasks, today]
  );
  const selected = useMemo(() => shown.filter((record) => selection[record.id] === true), [shown, selection]);
  const updating = query !== debounced || records.isPlaceholderData || records.isPending;
  const found = search.record ? all.find((record) => record.id === search.record) : undefined;
  const deepLink = useQuery({
    queryKey: ['record', search.record], enabled: Boolean(search.record && !found),
    queryFn: () => api<StoredRecord>(`/api/records/${search.record}`),
  });
  const open = found ?? (deepLink.data?.collectionId === collection.id ? deepLink.data : undefined);
  const position = open ? order.indexOf(open.id) : -1;

  const setSearch = (change: Partial<typeof search>) =>
    void navigate({ search: (current) => ({ ...current, ...change }), replace: !('record' in change) });
  const openRecord = (record: StoredRecord) => setSearch({ record: record.id });
  const startChat = useOpenChat();
  const ask = (records?: StoredRecord[]) => void startChat(
    records?.length ? { kind: 'records', ids: records.slice(0, 200).map((record) => record.id) } : { kind: 'collections', ids: [collection.id] },
    collectionName(collection),
  ).catch((error) => toast.error(errorMessage(error)));

  const [exportPreview, setExportPreview] = useState<JsonExport>();
  const exportAll = async (format: 'csv' | 'json') => {
    try {
      const file = await api<{ fileName: string; content: string }>(`/api/collections/${collection.id}/export?format=${format}`);
      if (format === 'json') {
        setExportPreview(file);
        return;
      }
      downloadText(file.fileName, file.content);
      toast.success(t('records.exported', { name: file.fileName }));
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  useUiActions((action) => {
    if (action === 'generate') setDialog({ name: 'generate', mode: { kind: 'create' } });
    else if (action === 'add-record') setDialog({ name: 'new-record' });
    else if (action === 'import') setDialog({ name: 'import' });
    else if (action === 'ask') ask();
    else if (action === 'export-csv') void exportAll('csv');
    else if (action === 'export-json') void exportAll('json');
    else if (action === 'focus-search') searchInput.current?.focus();
  });
  useHotkey('G', () => setDialog({ name: 'generate', mode: { kind: 'create' } }), { ignoreInputs: true, enabled: dialog.name === 'none' && !open });
  useHotkey('N', () => setDialog({ name: 'new-record' }), { ignoreInputs: true, enabled: dialog.name === 'none' && !open });
  useHotkey('/', () => searchInput.current?.focus(), { ignoreInputs: true });

  const saveCell = useCallback(
    async (record: StoredRecord, data: RecordData, model?: string) => {
      try {
        await api(`/api/records/${record.id}`, { method: 'PUT', body: { data, ...(model ? { source: 'generate', model } : {}) } });
        await invalidate();
        toast.success(t('records.saved'), { duration: 1_500 });
        return true;
      } catch (error) {
        toast.error(errorMessage(error));
        return false;
      }
    },
    [invalidate, t, errorMessage]
  );

  /** Follows a run to its end in a toast, which stays when the dialog is closed. */
  const followRun = (run: Promise<GenerateResult & { saved?: boolean }>) => {
    const id = toast.loading(t('generate.running'));
    run.then(
      (result) => {
        if (result.saved) {
          void invalidate();
          toast.success(t('generate.done', { n: result.items.length }), { id, description: [
            result.skipped ? t('generate.skipped', { n: result.skipped }) : '',
            result.usage?.costUsd == null ? '' : t('usage.estimate', { amount: usd(result.usage.costUsd, language) }),
          ].filter(Boolean).join(' · ') || undefined });
        } else {
          toast.success(t('generate.ready', { n: result.items.length }), { id, duration: 3_000 });
        }
      },
      (error) => {
        if ((error as { code?: string })?.code === 'cancelled') toast.dismiss(id);
        else toast.error(errorMessage(error), { id });
      }
    );
  };

  const accept = async (mode: GenerateMode, items: RecordData[], model: string) => {
    if (mode.kind === 'rewrite') {
      const merged = { ...mode.record.data, ...items[0] };
      return saveCell(mode.record, merged, model);
    }
    try {
      const created = await create.mutateAsync({ items, model });
      highlight(created);
      toast.success(t('generate.done', { n: created.length }), {
        duration: 10_000,
        action: { label: t('app.undo'), onClick: () => void actions.remove(created) },
        description: (
          <span className="mt-1 flex gap-3">
            <button type="button" className="underline-offset-2 hover:underline" onClick={() => created[0] && openRecord(created[0])}>
              {t('generate.view')}
            </button>
            <button type="button" className="underline-offset-2 hover:underline" onClick={() => downloadRecords(collection, created, 'csv')}>
              {t('generate.export')}
            </button>
            <button
              type="button"
              className="underline-offset-2 hover:underline"
              onClick={() => setDialog({ name: 'generate', mode: { kind: 'create', examples: created.slice(0, 3) } })}
            >
              {t('generate.more')}
            </button>
          </span>
        ),
      });
      return true;
    } catch (error) {
      toast.error(errorMessage(error));
      return false;
    }
  };

  const providers = meta.data?.providers ?? [];
  const filtered = Boolean(search.tag || search.status || debounced);

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-4 p-4 md:p-6">
      <CollectionHeader
        collection={collection}
        total={records.data?.total}
        onGenerate={() => setDialog({ name: 'generate', mode: { kind: 'create' } })}
        onAdd={() => setDialog({ name: 'new-record' })}
        onImport={() => setDialog({ name: 'import' })}
        onExport={(format) => void exportAll(format)}
        onAsk={() => ask()}
        onEditFields={() => setDialog({ name: 'fields' })}
      />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 max-w-sm grow basis-36">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            ref={searchInput}
            type="search"
            className="pl-8"
            value={query}
            placeholder={t('records.search')}
            aria-label={t('records.search')}
            onChange={(event) => {
              setQuery(event.target.value);
              setLimit(RECORD_PAGE);
            }}
          />
        </div>
        <Button type="button" variant={analyzing ? 'secondary' : 'outline'} aria-expanded={analyzing}
          aria-controls={analyzing ? analysisId : undefined} disabled={!analyzing && (updating || records.isError || !shown.length)}
          onClick={() => setAnalysisScope(analyzing ? undefined : selected.length ? 'selected' : 'visible')}>
          <BarChart3 aria-hidden="true" />{t('research.analyze')}
        </Button>
        {tasks && (
          <Tabs value={search.status ?? 'all'} onValueChange={(value) => setSearch({ status: value === 'all' ? undefined : (value as 'open') })}>
            <TabsList>
              <TabsTrigger value="all">{t('tasks.all')}</TabsTrigger>
              <TabsTrigger value="open">{t('tasks.open')}</TabsTrigger>
              <TabsTrigger value="overdue">{t('tasks.overdue')}</TabsTrigger>
              <TabsTrigger value="done">{t('tasks.done')}</TabsTrigger>
            </TabsList>
          </Tabs>
        )}
        {search.tag && (
          <Badge variant="secondary" className="gap-1 py-1 pr-1">
            {t('records.taggedWith', { tag: search.tag })}
            <button type="button" aria-label={t('records.clearTag')} className="rounded-sm p-0.5 hover:bg-background" onClick={() => setSearch({ tag: undefined })}>
              <X className="size-3" aria-hidden="true" />
            </button>
          </Badge>
        )}
      </div>

      {analysisScope && (
        <div id={analysisId}>
          {updating ? <Loading />
            : !records.isError && shown.length > 0 && (
              <ResearchPanel collection={collection} visible={shown} selected={selected} scope={analysisScope} onScope={setAnalysisScope}
                filtered={filtered} partial={Boolean(records.data && records.data.total > all.length)}
                onSelect={(rows) => setSelection(Object.fromEntries(rows.map((row) => [row.id, true])))}
                onOpen={openRecord} />
            )}
        </div>
      )}

      {records.isPending ? (
        <div className="space-y-2" role="status" aria-label={t('app.loading')}>
          {Array.from({ length: 6 }, (_, index) => (
            <Skeleton key={index} className="h-11 w-full" />
          ))}
        </div>
      ) : records.isError ? (
        <ErrorState error={records.error} onRetry={() => void records.refetch()} />
      ) : shown.length === 0 ? (
        <EmptyRecords
          collection={collection}
          filtered={filtered}
          onGenerate={() => setDialog({ name: 'generate', mode: { kind: 'create' } })}
          onAdd={() => setDialog({ name: 'new-record' })}
          onImport={() => setDialog({ name: 'import' })}
        />
      ) : (
        <>
          <RecordTable
            collection={collection}
            records={shown}
            sorting={sorting}
            onSortingChange={setSorting}
            selection={selection}
            onSelectionChange={setSelection}
            highlighted={highlighted}
            activeId={open?.id}
            onOpen={openRecord}
            onSave={saveCell}
            onTag={(tag) => setSearch({ tag })}
            onOrderChange={setOrder}
          />
          {records.data && records.data.total > all.length && (
            <button type="button" className="self-center text-muted-foreground text-sm hover:text-foreground" onClick={() => setLimit(limit + RECORD_PAGE)}>
              {t('records.more')}
            </button>
          )}
        </>
      )}

      <SelectionBar
        collection={collection}
        selected={selected}
        onClear={() => setSelection({})}
        onDelete={() => {
          void actions.remove(selected);
          setSelection({});
        }}
        onCopy={(format) => void actions.copy(selected, format)}
        onExport={(format) => {
          downloadRecords(collection, selected, format);
          toast.success(t('records.exportedSelection', { n: selected.length }));
        }}
        onTag={async (tag) => {
          if (!tags) return;
          let changed = 0;
          for (const record of selected) if (await saveQuiet(record, withTags(record.data, tags, [tag]))) changed += 1;
          await invalidate();
          toast.success(t('records.tagged', { n: changed, tag }));
        }}
        onConvert={() => setDialog({ name: 'convert', records: selected })}
        onDuplicate={() => void actions.duplicate(selected)}
        onAsk={() => ask(selected)}
        onMoreLike={() => setDialog({ name: 'generate', mode: { kind: 'create', examples: selected.slice(0, 5) } })}
      />

      <RecordPanel
        collection={collection}
        record={dialog.name === 'new-record' ? undefined : open}
        open={dialog.name === 'new-record' || Boolean(open)}
        onOpenChange={(value) => {
          if (value) return;
          if (dialog.name === 'new-record') setDialog({ name: 'none' });
          setSearch({ record: undefined });
        }}
        previous={position > 0 ? order[position - 1] : undefined}
        next={position >= 0 && position < order.length - 1 ? order[position + 1] : undefined}
        onNavigate={(id) => setSearch({ record: id })}
        onCreated={(record) => {
          setDialog({ name: 'none' });
          highlight([record]);
          setSearch({ record: record.id });
        }}
        onTag={(tag) => setSearch({ tag, record: undefined })}
        actions={{
          moreLikeThis: (record) => setDialog({ name: 'generate', mode: { kind: 'create', examples: [record] } }),
          rewrite: (record) => setDialog({ name: 'generate', mode: { kind: 'rewrite', record } }),
          convert: (list) => setDialog({ name: 'convert', records: list }),
        }}
        recordActions={actions}
      />

      {dialog.name === 'generate' && (
        <GenerateDialog
          open
          onOpenChange={(value) => !value && setDialog({ name: 'none' })}
          collection={collection}
          providers={providers}
          recent={all}
          mode={dialog.mode}
          onAccept={(items, model) => accept(dialog.mode, items, model)}
          onRun={followRun}
        />
      )}
      <ImportDialog open={dialog.name === 'import'} onOpenChange={(value) => !value && setDialog({ name: 'none' })} collection={collection} onImported={highlight} />
      {dialog.name === 'convert' && (
        <ConvertDialog
          open
          onOpenChange={(value) => !value && setDialog({ name: 'none' })}
          source={collection}
          records={dialog.records}
          collections={collections}
          onConverted={(target, created, moved) => {
            setSelection({});
            toast.success(t(moved ? 'convert.moved' : 'convert.copied', { n: created.length, name: collectionName(target) }), {
              action: { label: t('convert.open'), onClick: () => void navigate({ to: '/c/$collectionId', params: { collectionId: target.id }, search: {} }) },
            });
          }}
        />
      )}
      <ExportPreview file={exportPreview} close={() => setExportPreview(undefined)} />
      <DatasetDialog open={dialog.name === 'fields'} onOpenChange={(value) => !value && setDialog({ name: 'none' })} collection={collection} />
    </div>
  );
}

async function saveQuiet(record: StoredRecord, data: RecordData) {
  try {
    await api(`/api/records/${record.id}`, { method: 'PUT', body: { data } });
    return true;
  } catch {
    return false;
  }
}
