import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { Archive, ChartNoAxesCombined, Plus } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useState, type ReactNode } from 'react';
import { useI18n } from '../i18n';
import { CollectionIcon } from './collection-icon';
import { droppedFiles } from '../lib/import-files';
import { collectionsQuery } from '../queries';
import { AddData, type IntakeDraft } from './add-data';
import { GettingStartedChecklist } from './guide-view';
import { DatasetDialog } from './dataset-dialog';
import { DatasetSnapshotDialog } from './dataset-snapshot';
import { DataRelevance } from './data-relevance';
import { PopulateButton } from './populate/populate-button';
import { RawDataView } from './raw-data-view';
import { RawDetailDialog } from './raw-detail';

export interface DataSearch { layer?: 'raw' | 'processed'; add?: boolean; input?: string }

export function parseDataSearch(search: Record<string, unknown>): DataSearch {
  return {
    layer: search.layer === 'raw' || search.layer === 'processed' ? search.layer : undefined,
    add: search.add === true ? true : undefined,
    input: typeof search.input === 'string' ? search.input : undefined,
  };
}

export function DataFrame({ collection, search, processed }: { collection?: string; search: DataSearch; processed: ReactNode }) {
  const { t, collectionName, errorMessage } = useI18n();
  const navigate = useNavigate();
  const collections = useQuery(collectionsQuery);
  const [draft, setDraft] = useState<IntakeDraft>();
  const [newDataset, setDataset] = useState(false);
  const [snapshot, setSnapshot] = useState(false);
  const [relevance, setRelevance] = useState(false);
  const layer = search.layer ?? 'processed';
  const update = (part: Partial<DataSearch>) => void navigate({
    to: '.', search: (before) => ({ ...before, ...part }), replace: true,
  });
  const openRaw = (id: string) => update({ layer: 'raw', input: id, add: undefined });
  const closeAdd = () => { setDraft(undefined); if (search.add) update({ add: undefined }); };

  useEffect(() => {
    if (draft || search.add || search.input || newDataset || snapshot) return;
    const paste = (event: ClipboardEvent) => {
      if (event.defaultPrevented || document.querySelector('[role=dialog][data-state=open]') ||
        (event.target instanceof Element && event.target.closest('input, textarea, [contenteditable]')) ||
        !event.clipboardData) return;
      const files = [...event.clipboardData.files];
      const text = event.clipboardData.getData('text/plain');
      if (!files.length && !text.trim()) return;
      event.preventDefault();
      setDraft(files.length ? { files } : { text });
    };
    document.addEventListener('paste', paste);
    return () => document.removeEventListener('paste', paste);
  }, [draft, newDataset, search.add, search.input, snapshot]);

  return (
    <section className="min-h-full min-w-0" onDragOver={(event) => {
      if (!draft && !search.add && event.dataTransfer.types.includes('Files')) event.preventDefault();
    }} onDrop={(event) => {
      if (draft || search.add || !event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      void droppedFiles(event.dataTransfer).then((files) => setDraft({ files }), (error) => toast.error(errorMessage(error)));
    }}>
      <header className="space-y-3 px-4 pt-4 pb-3 md:px-6 md:pt-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="font-semibold text-2xl tracking-tight">{t('data.title')}</h1>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="icon" className="size-8" title={t('data.relevanceHistory')} aria-label={t('data.relevanceHistory')}
              onClick={() => setRelevance(true)}><ChartNoAxesCombined aria-hidden="true" /></Button>
            {collection && <Button variant="outline" size="sm" onClick={() => setSnapshot(true)}><Archive />{t('data.snapshot')}</Button>}
            {!collection && <PopulateButton size="sm" />}
            <Button size="sm" onClick={() => setDraft({})}><Plus aria-hidden="true" />{t('data.add')}</Button>
          </div>
        </div>
        <nav className="flex min-w-0 items-center gap-1 overflow-x-auto border-b pb-1" aria-label={t('chat.collections')}>
          <Button asChild variant={!collection ? 'secondary' : 'ghost'} size="sm">
            <Link to="/data" search={{ layer }} aria-current={!collection ? 'page' : undefined}>{t('data.all')}</Link>
          </Button>
          {collections.data?.map((item) => (
            <Button key={item.id} asChild variant={collection === item.id ? 'secondary' : 'ghost'} className="max-w-48 shrink-0" size="sm">
              <Link to="/c/$collectionId" params={{ collectionId: item.id }} search={{ layer }} title={collectionName(item)} aria-current={collection === item.id ? 'page' : undefined}>
                <CollectionIcon collection={item} className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">{collectionName(item)}</span>
                <span className="text-muted-foreground text-xs tabular-nums">{item.count}</span>
              </Link>
            </Button>
          ))}
          <Button variant="ghost" size="icon" className="size-8 shrink-0" aria-label={t('nav.newDataset')} title={t('nav.newDataset')} onClick={() => setDataset(true)}><Plus /></Button>
        </nav>
        <Tabs value={layer} onValueChange={(value) => update({ layer: value as DataSearch['layer'], input: undefined })}>
          <TabsList>
            <TabsTrigger value="raw">{t('data.raw')}</TabsTrigger>
            <TabsTrigger value="processed">{t('data.processed')}</TabsTrigger>
          </TabsList>
        </Tabs>
      </header>
      {!collection && <GettingStartedChecklist compact />}
      {layer === 'raw' ? <RawDataView collection={collection} onOpen={openRaw} /> : processed}
      <DataRelevance open={relevance} collection={collection} close={() => setRelevance(false)} />
      <DatasetDialog open={newDataset} onOpenChange={setDataset} />
      {collection && <DatasetSnapshotDialog open={snapshot} collection={collection} close={() => setSnapshot(false)} />}
      <AddData draft={draft ?? (search.add ? {} : undefined)} collection={collection} close={closeAdd} onReview={openRaw} />
      <RawDetailDialog id={search.input} close={() => update({ input: undefined })} />
    </section>
  );
}
