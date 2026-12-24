import { useDates } from '../../components/date-text';
import { useQuery } from '@tanstack/react-query';
import { sameText } from '../../../domain/same-text';
import { useBlocker, useNavigate } from '@tanstack/react-router';
import { ChevronLeft, FileCode2, NotebookText, Search, SquarePen, Trash2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { toast } from '@tuturuuu/ui/sonner';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api';
import { EntryContext } from '../../components/entry/context';
import { Loading } from '../../components/loading';
import { Page, PAGE_X } from '../../components/page';
import { RecordLinks } from '../../components/record-links';
import { WikilinkTextarea } from '../../components/wikilink-textarea';
import { useI18n } from '../../i18n';
import { kept, useKept } from '../../lib/same-place';
import { useDeleteOne } from '../../lib/use-delete-one';
import { listPage, usePageContext } from '../../page-context';
import { collectionsQuery, RECORD_PAGE, recordsQuery, titlesQuery, useCreateRecords, useUpdateRecord } from '../../queries';
import { useQueryClient } from '@tanstack/react-query';
import type { StoredRecord } from '../../types';
import { changed, fields, mergeNote, type NoteFields, notesId, ready, snippet, titleOf } from './draft';

const PageEditor = lazy(() => import('./page-editor'));
const DAY = 86_400_000;

interface Sheet { record?: StoredRecord; draft: NoteFields; saved: NoteFields; failure: string; key: number; rich: boolean | null }
const sheet = (record: StoredRecord | undefined, key: number): Sheet =>
  ({ record, draft: fields(record?.data), saved: fields(record?.data), failure: '', key, rich: null });

/** Notes on the left, one page on the right. Everything saves by itself. */
export function NotesView() {
  const { t, errorMessage } = useI18n();
  const dates = useDates();
  const [query, search] = useState('');
  const [limit, setLimit] = useState(() => kept('most', 0) ?? RECORD_PAGE);
  useKept('most', limit);
  const results = useQuery(recordsQuery(notesId, query, limit));
  const collection = useQuery(collectionsQuery).data?.find((item) => item.id === notesId);
  const create = useCreateRecords(notesId);
  const update = useUpdateRecord();
  const { deleteOne } = useDeleteOne();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [page, setPage] = useState<Sheet>(() => sheet(undefined, 0));
  // On a phone the list and the page take turns.
  const [reading, setReading] = useState(false);
  useKept('note', reading ? page.record?.id : undefined);
  const [saving, setSaving] = useState(false);
  usePageContext(listPage({ record: page.record?.id, dataset: notesId, q: query }));
  const now = useRef(page);
  const writing = useRef<Promise<void> | null>(null);
  const title = useRef<HTMLInputElement>(null);
  const put = (change: Partial<Sheet>) => { now.current = { ...now.current, ...change }; setPage(now.current); };
  const edit = (change: Partial<NoteFields>) => put({ draft: { ...now.current.draft, ...change } });
  const dirty = changed(page.saved, page.draft);
  const named = titleOf(page.draft);

  async function write() {
    const { record, draft, saved, failure, key } = now.current;
    const data = { ...draft, title: titleOf(draft) };
    if (!ready(changed(saved, draft), data.title, false, Boolean(failure))) return;
    setSaving(true);
    try {
      let stored: StoredRecord | undefined;
      if (record) {
        const latest = await api<StoredRecord>(`/api/records/${record.id}`);
        const merged = mergeNote(record, latest, data);
        if (!merged) return put({ failure: t('notes.stale') });
        stored = await update.mutateAsync({ id: record.id, before: latest.data, data: merged });
      } else [stored] = await create.mutateAsync([data]);
      if (!stored) throw new Error('Missing saved note');
      // Anything typed meanwhile stays unsaved until its own turn.
      if (now.current.key === key) put({ record: stored, saved: draft });
    } catch (error) {
      if (now.current.key === key) put({ failure: errorMessage(error) });
    } finally {
      setSaving(false);
    }
  }
  /** Finishes every pending write. False when something could not be saved. */
  async function flush() {
    for (let turn = 0; turn < 4; turn++) {
      if (writing.current) await writing.current;
      const { draft, saved, failure } = now.current;
      if (!changed(saved, draft)) return true;
      if (failure || !titleOf(draft)) break;
      writing.current = write().finally(() => { writing.current = null; });
    }
    // Only spaces were typed, so there is nothing to keep.
    const { draft, record, failure } = now.current;
    return !failure && !record && !titleOf(draft) && !draft.tags.trim();
  }
  useEffect(() => {
    if (!ready(dirty, named, saving, Boolean(page.failure))) return;
    const timer = window.setTimeout(() => void flush(), 700);
    return () => window.clearTimeout(timer);
  }, [page, dirty, saving, named]);
  useBlocker({
    shouldBlockFn: async () => {
      if (await flush()) return false;
      toast.error(now.current.failure || t('notes.needsTitle'), { description: t('notes.stay') });
      return true;
    },
    enableBeforeUnload: () => changed(now.current.saved, now.current.draft) || writing.current !== null,
  });

  async function open(record?: StoredRecord) {
    if (!(await flush())) return void toast.error(now.current.failure || t('notes.needsTitle'), { description: t('notes.stay') });
    put(sheet(record, now.current.key + 1));
    setReading(true);
    if (!record) requestAnimationFrame(() => title.current?.focus());
  }
  useEffect(() => {
    const id = kept('note', '');
    // Anything opened or written meanwhile goes first.
    if (id) void api<StoredRecord>(`/api/records/${id}`).then((record) => { if (now.current.key === 0 && !changed(now.current.saved, now.current.draft)) return open(record); }, () => undefined);
  }, []);
  async function follow(name: string) {
    const found = (await client.fetchQuery(titlesQuery(name, undefined, 8))).find((item) => sameText(item.title, name));
    if (!found) return;
    if (found.collectionId === notesId) return open(await api<StoredRecord>(`/api/records/${found.id}`));
    void navigate({ to: '/c/$collectionId', params: { collectionId: found.collectionId }, search: { record: found.id } });
  }
  async function discard() {
    if (writing.current) await writing.current;
    const { record } = now.current;
    const fresh = record && await api<StoredRecord>(`/api/records/${record.id}`).catch(() => record);
    put(sheet(fresh, now.current.key + 1));
  }
  async function erase() {
    if (writing.current) await writing.current;
    const { record } = now.current;
    if (record && !(await deleteOne(record.id, t('notes.deleted')))) return;
    put(sheet(undefined, now.current.key + 1));
    setReading(false);
  }

  const list = results.isPlaceholderData ? undefined : results.data;
  const today = new Date().setHours(0, 0, 0, 0);
  const group = (at: number) => at >= today ? t('auto.today') : at >= today - 7 * DAY ? t('notes.week') : t('notes.earlier');
  const sorted = [...list?.records ?? []].sort((a, b) => b.updatedAt - a.updatedAt);
  const status = page.failure ? '' : dirty || saving ? (named ? t('notes.saving') : t('notes.needsTitle')) : page.record ? t('notes.edited', { time: dates.full(page.record.updatedAt, 'minutes') }) : '';

  return (
    <div className="flex h-full min-h-0">
      <aside aria-label={t('collection.notes')} className={`${reading ? 'hidden md:flex' : 'flex'} w-full shrink-0 flex-col md:w-72 md:border-r`}>
        <header data-page="" className={`flex items-center gap-2 pt-4 pb-2 md:pt-6 ${PAGE_X}`}>
          <h1 className="mr-auto font-semibold text-lg">{t('collection.notes')}</h1>
          <Button size="icon" variant="ghost" aria-label={t('notes.new')} title={t('notes.new')} onClick={() => void open()}><SquarePen aria-hidden="true" /></Button>
        </header>
        <div className={`relative pb-2 ${PAGE_X}`}><Search aria-hidden="true" className="pointer-events-none absolute top-2.5 left-7 size-4 md:left-9 text-muted-foreground" />
          <Input type="search" className="pl-9" aria-label={t('notes.search')} placeholder={t('app.find')} value={query} onChange={(event) => { search(event.target.value); setLimit(RECORD_PAGE); }} /></div>
        <div data-keeps-scroll="" className="min-h-0 flex-1 overflow-y-auto px-1 pb-24 md:px-3">
          {results.isError ? <p role="alert" className="p-3">{errorMessage(results.error)}</p> : !list ? <Loading /> : <>
            {!sorted.length && <p className="p-3 text-muted-foreground text-sm">{query ? t('notes.noMatch') : t('notes.none')}</p>}
            {sorted.map((item, index) => {
              const note = fields(item.data);
              const heading = group(item.updatedAt);
              const current = page.record?.id === item.id;
              return <div key={item.id}>
                {(index === 0 || heading !== group(sorted[index - 1]!.updatedAt)) && <h2 className="px-3 pt-4 pb-1 font-medium text-muted-foreground text-xs">{heading}</h2>}
                <button type="button" aria-current={current || undefined} onClick={() => void open(item)}
                  className={`w-full rounded-lg px-3 py-2 text-left ${current ? 'bg-accent text-accent-foreground' : 'hover:bg-muted'}`}>
                  <span className="block truncate font-medium text-sm">{note.title}</span>
                  <span className="flex gap-2 text-muted-foreground text-xs"><span className="shrink-0 tabular-nums">{dates.exact(item.updatedAt)}</span><span className="truncate">{snippet(note) || t('notes.empty')}</span></span>
                </button>
              </div>;
            })}
            {list.records.length < list.total && <Button variant="ghost" className="mt-2 w-full" onClick={() => setLimit((n) => n + RECORD_PAGE)}>{t('records.more')}</Button>}
          </>}
        </div>
      </aside>
      <section data-keeps-scroll="" aria-label={named || t('notes.new')} className={`${reading ? 'flex' : 'hidden md:flex'} min-w-0 flex-1 flex-col overflow-y-auto`}>
        <Page className="flex flex-1 flex-col pb-24 md:pb-24">
          <div className="flex min-h-9 items-center gap-1">
            <Button size="sm" variant="ghost" className="-ml-2 md:hidden" onClick={() => void flush().then((done) => { if (done) setReading(false); })}><ChevronLeft aria-hidden="true" />{t('notes.back')}</Button>
            <span role="status" className="mr-auto text-muted-foreground text-xs">{status}</span>
            {page.failure && <Button size="sm" variant="ghost" onClick={() => void discard()}>{t('notes.discard')}</Button>}
            {page.record && <Button size="icon" variant="ghost" className="size-8" aria-label={t('app.delete')} title={t('app.delete')} onClick={() => void erase()}><Trash2 aria-hidden="true" className="size-4" /></Button>}
          </div>
          <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col">
            {page.failure && <p role="alert" className="mb-2 rounded-lg border border-destructive/50 p-3 text-sm">{page.failure} {t('notes.stay')}</p>}
            <input ref={title} data-saves-itself aria-label={t('notes.title')} placeholder={t('notes.title')} value={page.draft.title} onChange={(event) => edit({ title: event.target.value })}
              onKeyDown={(event) => {
                if ((event.key !== 'Enter' && event.key !== 'ArrowDown') || event.nativeEvent.isComposing) return;
                event.preventDefault();
                event.currentTarget.closest('section')?.querySelector<HTMLElement>('.lumen-note,textarea')?.focus();
              }}
              className="w-full bg-transparent py-1 font-semibold text-2xl outline-none placeholder:text-muted-foreground" />
            <Body key={page.key} page={page} onBody={(body) => edit({ body })} onRich={(rich) => put({ rich })} onOpen={(name) => void follow(name)} />
            <input data-saves-itself aria-label={t('notes.tags')} placeholder={t('notes.tags')} value={page.draft.tags} onChange={(event) => edit({ tags: event.target.value })}
              className="mt-6 w-full border-t bg-transparent py-3 text-muted-foreground text-sm outline-none focus-visible:text-foreground placeholder:text-muted-foreground" />
            {page.record && collection && <RecordLinks key={page.record.id} record={page.record} collection={collection} />}
          </div>
        </Page>
      </section>
    </div>
  );
}

function Body({ page, onBody, onRich, onOpen }: { page: Sheet; onBody: (body: string) => void; onRich: (rich: boolean) => void; onOpen: (title: string) => void }) {
  const { t } = useI18n();
  const { body } = page.draft;
  const place = useMemo(() => ({ entry: page.record?.id, collection: notesId, depth: 0 }), [page.record?.id]);
  if (page.rich !== false) return (
    <EntryContext value={place}><Suspense fallback={<p className="min-h-64 flex-1 whitespace-pre-wrap break-words py-3">{body}</p>}>
      <PageEditor value={body} label={t('notes.body')} focus={page.rich === true} onChange={onBody} onOpen={onOpen}
        tools={<Button type="button" size="icon" variant="ghost" className="size-8" aria-label={t('notes.markdown')} title={t('notes.markdown')} onClick={() => onRich(false)}><FileCode2 aria-hidden="true" className="size-4" /></Button>} />
    </Suspense></EntryContext>
  );
  return (
    <div className="space-y-2 py-2">
      <Button type="button" size="sm" variant="ghost" className="-ml-2" onClick={() => onRich(true)}><NotebookText aria-hidden="true" />{t('notes.rich')}</Button>
      <WikilinkTextarea data-saves-itself aria-label={t('notes.body')} className="min-h-64 font-mono text-sm" value={body} placeholder={t('notes.start')} onValueChange={onBody} />
    </div>
  );
}
