import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileUp, Plus, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { Progress } from '@tuturuuu/ui/progress';
import { toast } from '@tuturuuu/ui/sonner';
import { Tabs, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { slides } from '../lib/sliding-mark';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useEffect, useId, useRef, useState } from 'react';
import { isCode } from '../../data/code-types';
import { RAW_MAX_BYTES, type RawInput } from '../../data/raw-types';
import { ApiError, apiUpload } from '../api';
import { collectionLensQuery, lensesQuery } from '../data-api';
import { useI18n } from '../i18n';
import { addEntries } from '../lib/add-entries';
import { droppedFiles, fileBase64, limitedFiles, MAX_FILES } from '../lib/import-files';
import { usd } from '../model-catalog-api';
import { useCatalogModels } from '../model-choice-api';
import { collectionsQuery, metaQuery, useInvalidate } from '../queries';
import { useLensName } from './data-lens';
import { filesize } from './local-job-progress';
import { ProcessingControls, processingEstimate, type ProcessingChoice } from './processing-controls';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

const MODES = ['text', 'file', 'media', 'url', 'synthetic'] as const;
type Mode = (typeof MODES)[number];
export interface IntakeDraft { files?: File[]; text?: string; chatOrigin?: string; mode?: Mode }

export function AddData({ draft, collection, close, onReview }: {
  draft?: IntakeDraft; collection?: string; close: () => void; onReview: (id: string) => void;
}) {
  return (
    <Dialog open={Boolean(draft)} onOpenChange={(open) => !open && close()}>
      <DialogContent className="flex max-h-[90dvh] flex-col sm:max-w-2xl">
        {draft && <AddForm draft={draft} collection={collection} close={close} onReview={onReview} />}
      </DialogContent>
    </Dialog>
  );
}

function AddForm({ draft, collection, close, onReview }: {
  draft: IntakeDraft; collection?: string; close: () => void; onReview: (id: string) => void;
}) {
  const { t, language, collectionName, errorMessage } = useI18n();
  const id = useId();
  const lensName = useLensName();
  const client = useQueryClient();
  const invalidate = useInvalidate();
  const collections = useQuery(collectionsQuery);
  const [collectionId, setCollection] = useState(collection ?? collections.data?.[0]?.id ?? '');
  const lens = useQuery({ ...collectionLensQuery(collectionId), enabled: Boolean(collectionId) });
  const [mode, setMode] = useState<Mode>(draft.mode ?? (draft.files?.length ? 'file' : 'text'));
  const [text, setText] = useState(draft.text ?? '');
  const [files, setFiles] = useState(draft.files ?? []);
  /** Files with code from inside a folder. They wait for a yes, for nobody chose them one by one. */
  const [code, setCode] = useState<File[]>([]);
  const [split, setSplit] = useState(false);
  const [review, setReview] = useState(true);
  const [prepare, setPrepare] = useState(true);
  const [choice, setChoice] = useState<ProcessingChoice>({ provider: 'sample', model: '' });
  const [progress, setProgress] = useState<{ index: number; fraction: number }>();
  const [rows, setRows] = useState<{ name: string; input?: RawInput; error?: unknown }[]>([]);
  /** How many were added without the model, after its key or the model itself was refused. */
  const [without, setWithout] = useState(0);
  const upload = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const fileMode = mode === 'file' || mode === 'media';
  const source = mode === 'media' ? 'file' : mode === 'text' && draft.chatOrigin ? 'chat' : mode;
  const activeLens = choice.lensId ?? lens.data?.id;
  const allLenses = useQuery(lensesQuery);
  const displayLens = allLenses.data?.find((item) => item.id === activeLens) ?? lens.data;
  const local = useQuery(metaQuery).data?.providers.find((item) => item.id === choice.provider)?.local;
  const models = useCatalogModels(local === false && choice.provider !== 'sample');
  const syntheticPrompt = t('data.syntheticPrompt', { name: collections.data?.find((item) => item.id === collectionId)?.name ?? '', lens: lens.data ? lensName(lens.data) : '' });

  useEffect(() => () => upload.current?.abort(), []);
  const tooMany = () => toast.warning(t('read.fifty', { n: MAX_FILES }), { duration: 20_000 });
  function addFiles(next: File[]) {
    if (files.length + next.length > MAX_FILES) tooMany();
    setFiles((prior) => limitedFiles([...prior, ...next]));
  }

  const askCode = (next: File[]) => setCode((prior) => limitedFiles([...prior, ...next]));

  async function send() {
    if (upload.current || !collectionId) return;
    const entries = fileMode ? files : (mode === 'url' ? text.split(/\r?\n/) : split && mode === 'text' ? text.split(/\n\s*\n/) : [text || (mode === 'synthetic' ? syntheticPrompt : '')])
      .filter((value) => value.trim()).slice(0, 50);
    if (!entries.length) return;
    const signal = new AbortController();
    upload.current = signal;
    const results: typeof rows = [];
    setRows([]);
    setWithout(0);
    try {
      setWithout(await addEntries<string | File>(entries, signal.signal, async (item, index, model) => {
        setProgress({ index, fraction: 0 });
        const name = typeof item === 'string' ? item.slice(0, 80) : item.webkitRelativePath || item.name;
        let problem: unknown;
        try {
          if (typeof item !== 'string' && item.size > RAW_MAX_BYTES) throw new ApiError('data_size');
          const value = typeof item === 'string' ? item : await fileBase64(item);
          const result = await apiUpload<{ input: RawInput; processingError?: string }>('/api/data/raw', {
            collectionId, source, value, ...(source === 'chat' ? { origin: draft.chatOrigin } : {}), ...(typeof item === 'string' ? {} : { name: name.slice(0, 200) }),
            ...choice, lensId: activeLens, locale: language, prepare: prepare && model, review: review || mode === 'synthetic',
          }, (fraction) => setProgress({ index, fraction }), signal.signal);
          problem = result.processingError ? new ApiError(result.processingError) : undefined;
          results.push({ name, input: result.input, error: problem });
        } catch (error) {
          problem = error;
          if (!signal.signal.aborted) results.push({ name, error });
        }
        setRows([...results]);
        return problem ? problem instanceof ApiError ? problem.code : 'data_failed' : undefined;
      }));
    } finally {
      setProgress(undefined);
      upload.current = null;
      void client.invalidateQueries({ queryKey: ['raw-list'] });
      void invalidate();
    }
  }
  const selectedRows = rows.filter((row) => row.input);
  return (
    <>
      <DialogTitle id="guide-import">{t('data.add')}</DialogTitle>
      <DialogDescription>{t('data.addHint')}</DialogDescription>
      <div className="min-h-0 space-y-3 overflow-y-auto pr-1">
        <div className="flex flex-wrap items-center gap-2">
          <Select value={collectionId} onValueChange={setCollection} disabled={Boolean(progress)}>
            <SelectTrigger className="w-48" aria-label={t('chat.collections')}><SelectValue /></SelectTrigger>
            <SelectContent>{collections.data?.map((item) => <SelectItem key={item.id} value={item.id}>{collectionName(item)}</SelectItem>)}</SelectContent>
          </Select>
          <Tabs value={mode} onValueChange={(value) => { setMode(value as Mode); if (value === 'synthetic') setChoice({ ...choice, provider: '', model: '' }); else if (!choice.provider) setChoice({ ...choice, provider: 'sample' }); }}>
            <TabsList ref={slides} className="max-w-full overflow-auto">
              {MODES.map((item) => <TabsTrigger key={item} value={item} disabled={Boolean(progress)}>{t(`data.kind.${item}`)}</TabsTrigger>)}
            </TabsList>
          </Tabs>
        </div>
        {fileMode ? (
          <div className="grid justify-items-center gap-2 rounded-xl border border-dashed bg-muted/30 p-5"
            onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
              event.preventDefault(); event.stopPropagation(); void droppedFiles(event.dataTransfer, tooMany, askCode).then(addFiles);
            }}>
            <FileUp className="size-6" aria-hidden="true" />
            <p className="font-semibold text-sm">{t('data.drop')}</p>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => fileInput.current?.click()}>{t('data.chooseFiles')}</Button>
              <Button variant="outline" size="sm" onClick={() => folderInput.current?.click()}>{t('data.chooseFolder')}</Button>
            </div>
            <Input ref={fileInput} type="file" multiple className="hidden" onChange={(event) => addFiles([...event.target.files ?? []])} />
            <input type="file" multiple className="hidden" ref={(node) => { folderInput.current = node; node?.setAttribute('webkitdirectory', ''); }}
              onChange={(event) => { const chosen = [...event.target.files ?? []]; addFiles(chosen.filter(({ name }) => !isCode(name))); askCode(chosen.filter(({ name }) => isCode(name))); }} />
          </div>
        ) : (
          <Textarea value={text} rows={6} onChange={(event) => setText(event.target.value)} disabled={Boolean(progress)}
            aria-label={t(`data.kind.${mode}`)} placeholder={mode === 'synthetic' ? syntheticPrompt : t(mode === 'url' ? 'data.urlsHint' : 'data.textHint')} />
        )}
        {fileMode && code.length > 0 && <div role="status" className="flex flex-wrap items-center gap-2 rounded-lg border p-3 text-sm">
          <p className="min-w-0 flex-1 basis-56"><span className="font-medium">{t('code.askForm')}</span> {t('code.count', { n: code.length })}</p>
          <Button variant="ghost" size="sm" disabled={Boolean(progress)} onClick={() => setCode([])}>{t('code.leave')}</Button>
          <Button variant="outline" size="sm" disabled={Boolean(progress)} onClick={() => { addFiles(code); setCode([]); }}>{t('read.code')}</Button>
        </div>}
        {fileMode && files.length > 0 && (
          <ul className="max-h-44 divide-y overflow-auto rounded-lg border">
            {files.map((file, index) => {
              const cost = processingEstimate(models, choice, file.size, local);
              return <li key={`${file.name}-${index}`} className="flex items-center gap-2 px-2 py-1 text-sm">
                <span className="min-w-0 flex-1 truncate" title={file.name}>{file.name}</span>
                <span className="text-muted-foreground text-xs">{filesize(file.size, language)}</span>
                {displayLens && <span className="max-w-24 truncate text-muted-foreground text-xs" title={lensName(displayLens)}>{lensName(displayLens)}</span>}
                {prepare && <span className="text-muted-foreground text-xs" title={t('data.estimatedCost')}>
                  {cost === null ? '—' : usd(cost, language)}
                </span>}
                <Button variant="ghost" size="icon" className="size-6" aria-label={t('data.removeFile')} title={t('data.removeFile')} disabled={Boolean(progress)} onClick={() => setFiles((prior) => prior.filter((_, i) => i !== index))}><X /></Button>
              </li>;
            })}
          </ul>
        )}
        {mode === 'text' && <div className="flex items-center gap-2"><Checkbox id={`${id}-split`} checked={split} onCheckedChange={(value) => setSplit(value === true)} /><Label htmlFor={`${id}-split`}>{t('data.split')}</Label></div>}
        <div className="flex flex-wrap gap-4">
          <div className="flex items-center gap-2"><Checkbox id={`${id}-prepare`} checked={prepare} onCheckedChange={(value) => setPrepare(value === true)} /><Label htmlFor={`${id}-prepare`}>{t('data.prepare')}</Label></div>
          <div className="flex items-center gap-2"><Checkbox id={`${id}-review`} checked={review || mode === 'synthetic'} disabled={!prepare || mode === 'synthetic'} onCheckedChange={(value) => setReview(value === true)} /><Label htmlFor={`${id}-review`}>{t('data.reviewDefault')}</Label></div>
        </div>
        {(prepare || mode === 'synthetic') && <ProcessingControls choice={{ ...choice, lensId: activeLens }} change={setChoice} textLength={fileMode ? Math.max(0, ...files.map((file) => file.size)) : text.length} requireAI={mode === 'synthetic'} disabled={Boolean(progress)} />}
        {progress && <div role="status" className="space-y-1"><p className="text-muted-foreground text-xs">{t('data.uploading', { n: progress.index + 1 })}</p><Progress value={progress.fraction * 100} aria-label={t('local.progress')} /></div>}
        {rows.length > 0 && <ul className="space-y-1 text-sm">{rows.map((row, index) => (
          <li key={index} className="flex min-w-0 flex-wrap justify-between gap-1">
            <span className="max-w-72 truncate" title={row.name}>{row.name}</span>
            {Boolean(row.error) && <span role="alert" className="text-destructive">{errorMessage(row.error)}</span>}
            {row.input?.cut && <span role="alert" className="order-last w-full text-warning text-xs">{t('data.cut')}</span>}
            {row.input && <Button variant="ghost" size="sm" onClick={() => { close(); onReview(row.input!.id); }}>{t('data.viewInput')}</Button>}
          </li>
        ))}</ul>}
        {without > 0 && <p role="status" className="text-sm">{t('data.withoutModel', { n: without })}</p>}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={() => progress ? upload.current?.abort() : close()}>{t(progress ? 'app.cancel' : 'app.close')}</Button>
        {selectedRows.length > 0 && !progress
          ? <Button onClick={() => { close(); onReview(selectedRows[0]!.input!.id); }}>{t('data.reviewItems')}</Button>
          : <Button disabled={Boolean(progress) || !collectionId || (fileMode ? !files.length : !text.trim() && mode !== 'synthetic') || (mode === 'synthetic' && (!choice.model || choice.provider === 'sample'))} onClick={() => void send()}>
            <Plus aria-hidden="true" />{t('data.add')}
          </Button>}
      </DialogFooter>
    </>
  );
}
