import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { FileText, Pencil } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useLocation } from '@tanstack/react-router';
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { RecordSource } from '../../data/record-timeline-types';
import { api, ApiError } from '../api';
import { historyQuery, timelineQuery } from '../data-api';
import { useI18n } from '../i18n';
import { dayOf } from '../lib/dates';
import { meansEdit } from '../lib/click-edit';
import { useShareWords } from '../lib/share-words';
import { conflicts, type RecordDraft, recordDrafts, useRecordDraft } from '../lib/record-drafts';
import { isAsOf } from '../lib/record-values';
import { splitTags, tagField } from '../lib/records';
import { withDone } from '../lib/task-done';
import { fileNameOf } from '../lib/record-file';
import { type OpenedAt, placeIn } from '../lib/source-place';
import { useSaved } from '../lib/undo-edit';
import { useInvalidate } from '../queries';
import type { Collection, LinkedRecord, RecordData, StoredRecord } from '../types';
import { CollectionIcon } from './collection-icon';
import { useLensName } from './data-lens';
import { DateText, useDates } from './date-text';
import { RecordFile } from './files/record-file';
import { Loading } from './loading';
import { MineButton } from './mine-button';
import { RawDetailDialog } from './raw-detail';
import { RecordFacts } from './record-facts';
import { OpenField } from './open-field';
import { editButton, IconButton, isOpenField, RecordFields, shownFields, useEditing } from './record-fields';
import { FrameButtons, FrameDescription, FrameTitle } from './record-frame';
import { RecordGuidance } from './record-guidance';
import { RelevanceChange } from './record-history';
import { RecordLinks } from './record-links';
import { RecordTimeline, useAuthor } from './record-timeline';
import { RelatedRecords } from './related-records';

/** Saves what was typed in these fields over the newest version, so a change made elsewhere to another field stays. */
function useSaveDraft() {
  const { errorMessage } = useI18n();
  const invalidate = useInvalidate();
  const saved = useSaved();
  return async (record: StoredRecord, keys: string[]) => {
    const only = ({ values, base }: RecordDraft): RecordDraft => {
      const pick = (data: RecordData) => Object.fromEntries(Object.entries(data).filter(([key]) => keys.includes(key)));
      return { values: pick(values), base: pick(base) };
    };
    const { values, base } = only(recordDrafts.get(record.id));
    const put = (current: StoredRecord) => api<StoredRecord>(`/api/records/${record.id}`, {
      method: 'PUT', body: { data: { ...current.data, ...withDone(record.collectionId, values) }, updatedAt: current.updatedAt },
    });
    try {
      const stored = await put(record).catch(async (error) => {
        if (!(error instanceof ApiError) || error.code !== 'record_changed') throw error;
        const newest = await api<StoredRecord>(`/api/records/${record.id}`);
        // Someone changed a field that is being edited: show both and let the person choose.
        if (conflicts(only(recordDrafts.get(record.id)), newest.data).length) throw error;
        return put(newest);
      });
      // The new values are read first, so the old ones do not show in between.
      await invalidate();
      recordDrafts.drop(record.id, keys, values);
      saved(stored, base);
      return true;
    } catch (error) {
      toast.error(errorMessage(error));
      await invalidate();
      return false;
    }
  };
}

const NOTHING: ReadonlySet<string> = new Set();

/** As wide as the text and what stands beside it, together. */
const WIDTH = 'max-w-[48rem] @4xl:max-w-[70.5rem] @6xl:max-w-[74.5rem]';
/** Puts the collection's name above the title, while the buttons stay in the corner. */
const INDENT = '@6xl:pl-[max(0px,calc((100cqw-77rem)/2))]';
/** A table or a page of a file takes the room there is. */
const FILE_WIDTH = 'max-w-none';

/** One record in full, the same on Graph and in Data: a short summary, details, the text, connections, sources and timeline. */
export function RecordView({ record, collection, onOpen, onTag, back, actions, notes, origin, suggestions, footer, opened }: {
  /** What of its file was cited, where the record opens without an address of its own. Otherwise the address says it. */
  opened?: OpenedAt;
  record: StoredRecord; collection: Collection;
  onOpen: (target: LinkedRecord) => void;
  onTag?: (tag: string) => void;
  /** Before the collection's name, such as a way back. */
  back?: ReactNode;
  /** Beside the size buttons. */
  actions?: ReactNode;
  /** Above the summary. */
  notes?: ReactNode;
  /** Where it came from. Above the summary, too, but never before a file. */
  origin?: ReactNode;
  /** Among the connections. */
  suggestions?: ReactNode;
  footer?: ReactNode;
}) {
  const { t, collectionName, fieldLabel, errorMessage } = useI18n();
  const lensName = useLensName();
  const draft = useRecordDraft(record.id);
  const save = useSaveDraft();
  const [sending, setSending] = useState<ReadonlySet<string>>(NOTHING);
  const saving = sending.size > 0;
  const { id, editing, change, stop } = useEditing();
  const versions = useQuery(historyQuery(record.id)).data?.versions ?? [];
  const timeline = useInfiniteQuery(timelineQuery(record.id));
  const [raw, setRaw] = useState<string>();
  const [titleField] = collection.fields;
  const title = (titleField && String(record.data[titleField.key] ?? '')) || t('records.untitled');
  const typed = collection.fields.filter((field) => field.key in draft.values);
  const label = (key: string) => { const field = collection.fields.find((item) => item.key === key); return field ? fieldLabel(collection, field) : key; };
  const tags = tagField(collection.fields);

  // Closing the panel or opening another record keeps what was typed, and says so once.
  const name = useRef(title);
  name.current = title;
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // A development double mount is not a close.
      queueMicrotask(() => {
        if (!mounted.current && Object.keys(recordDrafts.get(record.id).values).length) toast.info(t('record.draftKept', { name: name.current }), { id: `draft-${record.id}` });
      });
    };
    // The record is the key of this view, and the language only words the message.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const write = (key: string, value?: string) => {
    change(key, true);
    if (value !== undefined && !(key in recordDrafts.get(record.id).values)) recordDrafts.type(record.id, key, value, record.data[key] ?? null);
    requestAnimationFrame(() => document.getElementById(`${id}-${key}`)?.focus());
  };
  /** A field that closed leaves the keyboard at its button, unless it went on elsewhere. */
  const closed = (key: string) => requestAnimationFrame(() => {
    const button = document.getElementById(editButton(id, key));
    // The frame takes the keyboard when what had it is gone.
    if (button && (!document.activeElement || document.activeElement.contains(button))) button.focus({ preventScroll: true });
  });
  const saves = useRef(Promise.resolve());
  /** Saves these fields, or everything typed. One save after another, so none is lost. */
  const submit = (keys?: string[]) => {
    saves.current = saves.current.then(async () => {
      const { values } = recordDrafts.get(record.id);
      const due = (keys ?? Object.keys(values)).filter((key) => key in values);
      const first = due[0] ?? [...editing][0];
      if (due.length) {
        setSending(new Set(due));
        const done = await save(record, due);
        setSending(NOTHING);
        if (!done) return;
      }
      if (keys) for (const key of keys) change(key, false); else stop();
      if (first) closed(first);
    });
  };
  /** Leaves a field as it was. What was typed can be brought back. */
  const leave = (key: string) => {
    const { values, base } = recordDrafts.get(record.id);
    recordDrafts.drop(record.id, [key]);
    change(key, false);
    closed(key);
    if (key in values) toast(t('record.discarded'), { action: { label: t('app.undo'), onClick: () => {
      const now = recordDrafts.get(record.id);
      recordDrafts.put(record.id, { values: { ...now.values, [key]: values[key]! }, base: { ...now.base, [key]: base[key]! } });
    } } });
  };
  const discard = () => {
    const kept = recordDrafts.get(record.id);
    recordDrafts.drop(record.id);
    stop();
    toast(t('record.discarded'), { action: { label: t('app.undo'), onClick: () => recordDrafts.put(record.id, kept) } });
  };
  const pages = timeline.data?.pages;
  const lens = versions[0]?.lens;
  const fields = { collection, record, draft, editing, sending, onEditing: change, onBack: leave, onDone: (key: string) => submit([key]), versions, onSubmit: () => submit() };
  const titleOpen = titleField && isOpenField(titleField, fields) && !sending.has(titleField.key);
  const file = fileNameOf(collection, record);
  const addressed = useLocation({ select: ({ state }) => state.place });
  // By its parts, as a new object with the same place would scroll the file back to it.
  const { record: at, passage, line, typed: looked } = opened ?? addressed ?? {};
  const place = useMemo(() => file && at ? placeIn(record, collection, { record: at, passage, line, typed: looked }) : undefined, [file, record, collection, at, passage, line, looked]);
  const text = shownFields('body', fields);
  const width = file ? FILE_WIDTH : WIDTH;
  const words = text.length > 0 && <RecordFields id={id} part="body" {...fields} />;
  const body = file ? <RecordFile place={place} record={record.id} name={file} text={String(record.data.text ?? '')} writing={text.some((field) => editing.has(field.key) || field.key in draft.values)}>{words}</RecordFile> : words;
  const main = body && <div data-record-body="" className="min-w-0 @4xl:col-start-1 @4xl:row-span-2 @4xl:row-start-1">{body}</div>;
  const summary = (
    <Summary record={record} collection={collection} pages={pages}>
      {/* The lens every collection starts with says nothing about a file. */}
      {lens && !(file && lens.id === 'personal') && <Badge variant="outline">{t('lens.version', { name: lensName(lens), n: lens.version })}</Badge>}
      {tags && splitTags(record.data[tags.key]).map((tag) => onTag
        ? <Badge key={tag} variant="secondary" asChild><button type="button" className="cursor-pointer" onClick={() => onTag(tag)}>{tag}</button></Badge>
        : <Badge key={tag} variant="secondary">{tag}</Badge>)}
    </Summary>
  );
  return (
    <>
      <header className="shrink-0 space-y-2 border-b px-5 py-4">
        <div className="flex min-h-8 items-center gap-1">
          <div className={`mr-auto min-w-0 ${file ? '' : INDENT}`}><FrameDescription>
            {back}<CollectionIcon collection={collection} className="size-4 shrink-0" />
            <span className="truncate">{collectionName(collection)}</span>
            {record.synthetic && <Badge variant="secondary">{t('data.synthetic')}</Badge>}
          </FrameDescription></div>
          {actions}<FrameButtons />
        </div>
        <div className={`mx-auto flex items-start gap-1 ${width}`}>
          {titleField && titleOpen ? (
            <form noValidate className="min-w-0 flex-1" onSubmit={(event) => { event.preventDefault(); submit([titleField.key]); }}>
              <div className="sr-only"><FrameTitle>{title}</FrameTitle></div>
              <OpenField id={`${id}-${titleField.key}`} name={fieldLabel(collection, titleField)} collection={collection} record={record} field={titleField} draft={draft}
                onTyped={(value) => { change(titleField.key, true); recordDrafts.type(record.id, titleField.key, value, record.data[titleField.key] ?? null); }}
                onBack={() => leave(titleField.key)} onDone={() => submit([titleField.key])} />
            </form>
          ) : (
            <div className={`min-w-0 flex-1 ${titleField ? 'cursor-text' : ''}`} onClick={titleField ? (event) => { if (meansEdit(event)) write(titleField.key); } : undefined}>
              <FrameTitle>{titleField && titleField.key in draft.values ? String(draft.values[titleField.key] ?? '') || t('records.untitled') : title}</FrameTitle>
            </div>
          )}
          {titleField && !titleOpen && (
            <IconButton id={editButton(id, titleField.key)} label={t('record.edit', { field: fieldLabel(collection, titleField) })} onClick={() => write(titleField.key)}><Pencil aria-hidden="true" /></IconButton>
          )}
        </div>
      </header>
      <div data-record-scroll="" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4"><div className={`mx-auto space-y-6 ${width}`}>
        {!file && origin}{notes}{!file && summary}
        {/* With room, the text is one readable column and everything about it stands beside it. Without any text, both share the space. */}
        <div className={`grid gap-x-10 gap-y-6 @4xl:grid-rows-[auto_1fr] ${file ? '@4xl:grid-cols-[minmax(0,1fr)_20rem]' : '@4xl:grid-cols-[minmax(0,48rem)_20rem] @6xl:grid-cols-[minmax(0,48rem)_24rem]'}`}>
          {/* A file comes first wherever there is one column, and for a screen reader. */}
          {file && main}
          <div className={`min-w-0 space-y-6 ${main ? '@4xl:col-start-2' : ''}`}>
            {file && <div className="space-y-2">{origin}{summary}</div>}
            <RecordGuidance record={record} collection={collection} title={title} onOpen={onOpen} onEdit={write} />
            <Section title={t('record.details')}><RecordFields id={id} part="details" {...fields} /></Section>
            <RecordFacts record={record} collection={collection} />
          </div>
          {!file && main}
          <div className="min-w-0 space-y-6 @4xl:col-start-2">
            <Section title={t('record.connections')}>
              <MineButton record={record} />
              <RecordLinks record={record} collection={collection} onOpen={onOpen} />
              {suggestions}
              <RelatedRecords record={record} onOpen={onOpen} />
            </Section>
            {pages?.[0] && <Section title={t('record.sources')}><Sources sources={pages[0].sources} onOpen={setRaw} /></Section>}
            <Section title={t('record.timeline')} part="timeline">
              <RelevanceChange versions={versions} />
              {timeline.error ? <p role="alert" className="text-destructive text-sm">{errorMessage(timeline.error)}</p>
                : !pages ? <Loading />
                  : <RecordTimeline record={record} collection={collection} pages={pages} onOpen={onOpen} onSource={setRaw}
                      more={timeline.hasNextPage && !timeline.isFetchingNextPage ? () => void timeline.fetchNextPage() : undefined} />}
            </Section>
          </div>
        </div>
      </div></div>
      {typed.length > 0 ? (
        <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t bg-background px-5 py-3">
          <p role="status" className="mr-auto min-w-0 text-sm [overflow-wrap:anywhere]">{t('record.unsaved', { fields: typed.map((field) => label(field.key)).join(', ') })}</p>
          <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={discard}>{t('record.discard')}</Button>
          <Button type="submit" size="sm" form={id} disabled={saving} title="⌘ ↵ / Ctrl ↵">{t('app.save')}</Button>
        </footer>
      ) : footer && <footer className="flex shrink-0 justify-end gap-2 border-t px-5 py-3">{footer}</footer>}
      <RawDetailDialog id={raw} recordId={record.id} close={() => setRaw(undefined)} />
    </>
  );
}

function Section({ title, part, children }: { title: string; part?: string; children: ReactNode }) {
  const id = useId();
  return <section aria-labelledby={id} data-record-part={part} tabIndex={part ? -1 : undefined} className="space-y-3 outline-none"><h3 id={id} className="font-semibold text-sm">{title}</h3>{children}</section>;
}

/** How old it is and what belongs to all of it. Its fields and its text say the rest themselves. */
function Summary({ record, collection, pages, children }: { record: StoredRecord; collection: Collection; pages?: Parameters<typeof RecordTimeline>[0]['pages']; children: ReactNode }) {
  const { t } = useI18n();
  const dates = useDates();
  const author = useAuthor();
  const words = useShareWords();
  const share = pages?.[0]?.share;
  const asOf = collection.fields.find((field) => isAsOf(field) && dayOf(record.data[field.key]) !== null);
  const last = pages?.[0]?.entries.find((entry) => entry.type === 'version');
  return (
    <section aria-label={t('record.summary')} className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 empty:hidden">
        {asOf && <span>{t('record.asOf', { when: dates.full(String(record.data[asOf.key])) })}</span>}
        {children}
      </div>
      {share && <p>{t('record.cutFile', { share: words(share) })}</p>}
      {last && <p className="text-muted-foreground text-xs">{t('record.lastChanged', { when: dates.full(last.ts, 'minutes') })} · {author(last.author)}</p>}
    </section>
  );
}

function Sources({ sources, onOpen }: { sources: RecordSource[]; onOpen: (id: string) => void }) {
  const { t } = useI18n();
  if (!sources.length) return <p className="text-muted-foreground text-sm">{t('sources.none')}</p>;
  return (
    <ul className="space-y-2 text-sm">
      {sources.map((source) => (
        <li key={source.type + source.id} className="flex gap-3">
          <FileText aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          {source.type === 'gone' ? <p className="text-muted-foreground">{t('sources.gone')}</p> : (
            <div className="min-w-0 [overflow-wrap:anywhere]">
              {source.type === 'original'
                ? <button type="button" className="text-left underline underline-offset-2" onClick={() => onOpen(source.id)}>{source.title || t('records.untitled')}</button>
                : <p>{source.title || t('records.untitled')}</p>}
              <p className="text-muted-foreground text-xs">
                {source.type === 'original' && `${t(`data.kind.${source.kind}`)} · `}
                <SourceDate label={source.type === 'original' ? 'sources.added' : 'sources.read'} ts={source.ts} />
                {source.type === 'file' && source.missing && ` · ${t('sources.missing')}`}
              </p>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

function SourceDate({ label, ts }: { label: 'sources.added' | 'sources.read'; ts: number }) {
  const { t } = useI18n();
  const [before, after] = t(label, { when: '\n' }).split('\n');
  return <>{before}<DateText value={ts} clock="minutes" />{after}</>;
}
