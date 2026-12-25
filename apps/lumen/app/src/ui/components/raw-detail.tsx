import { DateText } from './date-text';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, ScanLine, Sparkles } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@tuturuuu/ui/dialog';
import { Tabs, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { slides } from '../lib/sliding-mark';
import { toast } from '@tuturuuu/ui/sonner';
import { useState } from 'react';
import { DOCX } from '../../data/office-types';
import type { RawDetail as Detail, Review } from '../../data/raw-types';
import type { FileKind } from '../../chat-files/types';
import { tableKind, wordsKind } from '../../previews/kinds';
import { listField } from '../../domain/value-lists';
import { hiddenDraft, replaced } from '../../secrets/hidden';
import { api, apiBlob } from '../api';
import { unlessGone } from '../chat-files';
import { rawQuery } from '../data-api';
import { useI18n } from '../i18n';
import { collectionsQuery, useInvalidate } from '../queries';
import type { RecordData, StoredRecord } from '../types';
import { useLensName } from './data-lens';
import { FieldInput } from './field-input';
import { LineageCompare } from './lineage-compare';
import { SavedFile, searchFirst } from './files/file-preview';
import { filesize } from './local-job-progress';
import { ProcessingControls, type ProcessingChoice } from './processing-controls';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';
import { UsageCharge } from './usage-charge';

/** What a browser draws without running anything in it. */
const PICTURES = /^image\/(png|jpeg|gif|webp)$/;
/** The file is drawn above its text when it looks different from it. */
function kindOf({ mime, title, error }: Detail['input']): FileKind | undefined {
  if (PICTURES.test(mime)) return 'picture';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) return 'video';
  if (error === 'data_file_heavy') return undefined;
  if (mime === 'application/pdf') return 'pdf';
  if (mime === DOCX) return 'word';
  if (tableKind(title, mime) === 'xlsx') return 'sheet';
  return ['table', 'markdown', 'mail', 'slides'].includes(wordsKind(title, mime) ?? '') ? 'text' : undefined;
}

export function RawDetailDialog({ id, close, recordId }: { id?: string; close: () => void; recordId?: string }) {
  const { t, errorMessage } = useI18n();
  const raw = useQuery({ ...rawQuery(id ?? ''), enabled: Boolean(id) });
  const detail = unlessGone(raw);
  return (
    <Dialog open={Boolean(id)} onOpenChange={(open) => !open && close()}>
      <DialogContent className="flex max-h-[90dvh] flex-col sm:max-w-5xl" onEscapeKeyDown={searchFirst}>
        <DialogTitle className="shrink-0 truncate pr-6">{detail?.input.title || t('data.rawInput')}</DialogTitle>
        <DialogDescription>{detail?.input.origin || detail?.input.mime}</DialogDescription>
        {detail && <RawDetails key={detail.input.id} raw={detail} recordId={recordId} />}
        {raw.error && <p role="alert" className="text-destructive">{errorMessage(raw.error)}</p>}
      </DialogContent>
    </Dialog>
  );
}

function RawDetails({ raw, recordId }: { raw: Detail; recordId?: string }) {
  const { t, language, errorMessage, fieldLabel } = useI18n();
  const client = useQueryClient();
  const invalidate = useInvalidate();
  const lensName = useLensName();
  const { input, reviews } = raw;
  const kind = kindOf(input);
  const collection = useQuery(collectionsQuery).data?.find((item) => item.id === input.collectionId);
  const [layout, setLayout] = useState<'raw' | 'processed' | 'compare'>(reviews.length ? 'compare' : 'raw');
  const [selection, setSelection] = useState('');
  const [editing, setEditing] = useState<RecordData>();
  const [choice, setChoice] = useState<ProcessingChoice>({ provider: 'sample', model: '', lensId: input.lens.id });
  const review = reviews.find((item) => item.id === selection) ?? reviews[0];
  const existing = useQuery({
    queryKey: ['record', review?.recordId], enabled: Boolean(review?.recordId && review.state === 'review'),
    queryFn: () => api<StoredRecord>(`/api/records/${review!.recordId}`),
  });
  const refresh = () => {
    for (const key of [['raw', input.id], ['raw-list'], ['record-history'], ['relationship-history']]) void client.invalidateQueries({ queryKey: key });
    void invalidate();
  };
  const process = useMutation({
    mutationFn: () => api<Review>(`/api/data/raw/${input.id}/process`, { method: 'POST', body: { ...choice, recordId, locale: language } }),
    onSuccess: (draft) => { setSelection(draft.id); setLayout('compare'); setEditing(undefined); refresh(); },
  });
  const action = useMutation({
    mutationFn: (kind: 'accept' | 'discard') => api(`/api/data/reviews/${review!.id}/${kind}`, {
      method: 'POST', body: kind === 'accept' && editing ? { data: editing } : {},
    }),
    onSuccess: () => { setEditing(undefined); refresh(); },
  });
  const extract = useMutation({
    mutationFn: (provider?: string) => api(`/api/data/raw/${input.id}/extract`, {
      method: 'POST', body: { provider, consent: Boolean(provider), locale: language },
    }),
    onSuccess: refresh,
  });
  const error = process.error ?? action.error ?? extract.error;
  const draft = review?.state === 'review' ? editing ?? review.data : undefined;
  // The fields to look at before Accept.
  const over = draft && review?.recordId && collection ? replaced(draft, existing.data?.data ?? {}).flatMap((key) => collection.fields.find((field) => field.key === key) ?? []) : [];
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline">{t(`data.kind.${input.kind}`)}</Badge>
        {input.synthetic && <Badge variant="secondary">{t('data.synthetic')}</Badge>}
        <span className="text-muted-foreground text-xs"><DateText value={input.ts} clock="minutes" /> · {filesize(input.bytes, language)}</span>
        <code className="max-w-44 truncate text-muted-foreground text-xs" title={input.hash}>SHA-256 {input.hash}</code>
        <Button variant="ghost" size="icon" className="ml-auto size-8" title={t('data.original')} aria-label={t('data.original')} onClick={() => {
          void apiBlob(`/api/data/raw/${input.id}/download`).then((blob) => {
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url; link.download = input.title; link.click();
            setTimeout(() => URL.revokeObjectURL(url), 500);
          }, (error) => toast.error(errorMessage(error)));
        }}><Download /></Button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs value={layout} onValueChange={(value) => setLayout(value as typeof layout)}>
          <TabsList ref={slides}>
            <TabsTrigger value="raw">{t('data.raw')}</TabsTrigger>
            <TabsTrigger value="processed">{t('data.processed')}</TabsTrigger>
            <TabsTrigger value="compare">{t('data.compare')}</TabsTrigger>
          </TabsList>
        </Tabs>
        {review && <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary">{t('lens.version', { name: lensName(review.lens), n: review.lens.version })}</Badge>
          {review.model && <span className="text-muted-foreground text-xs">{review.model}</span>}
          <DateText className="text-muted-foreground text-xs" value={review.ts} clock="minutes" />
          <UsageCharge value={review.usage} />
          {reviews.length > 1 && <Select value={review.id} onValueChange={(value) => { setSelection(value); setEditing(undefined); }}>
            <SelectTrigger className="w-32" aria-label={t('data.version')}><SelectValue /></SelectTrigger>
            <SelectContent>{reviews.map((item, i) => <SelectItem key={item.id} value={item.id}>{t('data.versionN', { n: reviews.length - i })}</SelectItem>)}</SelectContent>
          </Select>}
        </div>}
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-auto pr-1">
        {layout !== 'processed' && kind && <div className="files-original"><SavedFile original={{ ...input, name: input.title, record: recordId ?? '', kind, text: Boolean(raw.text) }} alone /></div>}
        <LineageCompare raw={raw} review={review} collection={collection} previous={existing.data?.data} layout={layout} />
        {editing && collection && <div className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2">
          {collection.fields.map((field, i) => {
            // A label around several controls would press the first of them wherever it is clicked.
            const Around = listField(collection.id, field.key) ? 'div' : 'label';
            return <Around key={field.key} className="min-w-0 space-y-1 text-sm">
              {fieldLabel(collection, field)}
              <FieldInput id={`review-${field.key}`} collection={collection} field={field} required={i === 0} value={editing[field.key] ?? null} onChange={(value) => setEditing({ ...editing, [field.key]: value })} />
            </Around>;
          })}
        </div>}
        {raw.text && <ProcessingControls choice={choice} change={setChoice} textLength={raw.text.length} disabled={process.isPending} />}
        {collection && over.length > 0 ? <p role="status" className="text-sm">{t('data.hiddenOver', { fields: over.map((field) => fieldLabel(collection, field)).join(', ') })}</p>
          : draft && review?.model && hiddenDraft(draft, raw.text ?? '') && <p role="status" className="text-sm">{t('data.hiddenDraft')}</p>}
        {error && <p role="alert" className="text-destructive text-sm">{errorMessage(error)}</p>}
        {input.kind === 'media' && (!raw.text || input.mime.startsWith('image/')) && (
          <div className="flex flex-wrap gap-2">
            {/* A service gets the file as it is, which has to be said before anything is pressed. */}
            <p className="basis-full text-sm">{t(input.mime.startsWith('video/') ? 'data.videoGoes' : input.mime.startsWith('image/') ? 'data.photoGoes' : 'data.soundGoes')}</p>
            {!raw.text && <Button variant="outline" size="sm" disabled={extract.isPending} onClick={() => extract.mutate(undefined)}><ScanLine />{t('data.extractLocal')}</Button>}
            <Button variant="outline" size="sm" disabled={extract.isPending} onClick={() => extract.mutate('google')}>{t('data.extractGoogle')}</Button>
            {!input.mime.startsWith('image/') && <Button variant="outline" size="sm" disabled={extract.isPending} onClick={() => extract.mutate('openai')}>{t('data.extractOpenAI')}</Button>}
          </div>
        )}
      </div>
      <DialogFooter>
        {raw.text && <Button variant="outline" disabled={process.isPending || (choice.provider !== 'sample' && !choice.model)} onClick={() => process.mutate()}>
          <Sparkles />{t(review ? 'data.reprocess' : 'data.process')}
        </Button>}
        {review?.state === 'review' && <>
          <Button variant="outline" disabled={action.isPending} onClick={() => action.mutate('discard')}>{t('data.discard')}</Button>
          <Button variant="outline" disabled={action.isPending} onClick={() => setEditing({ ...review.data })}>{t('data.editFields')}</Button>
          <Button disabled={action.isPending} onClick={() => action.mutate('accept')}>{t('data.accept')}</Button>
        </>}
      </DialogFooter>
    </>
  );
}
