import { useQuery } from '@tanstack/react-query';
import { Download } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@tuturuuu/ui/dialog';
import { toast } from '@tuturuuu/ui/sonner';
import { type ReactNode, useRef } from 'react';
import type { Original } from '../../../chat-files/types';
import { apiBlob } from '../../api';
import { bytesOf, type ChatFile, originalQuery, pictureQuery, pictureUrl } from '../../chat-files';
import { rawQuery } from '../../data-api';
import { isWord, tableKind } from '../../../previews/kinds';
import { useI18n } from '../../i18n';
import { useTakesFocus } from '../../lib/take-focus';
import { filesize } from '../local-job-progress';
import { RecordLink } from '../record-link';
import { SavedTable, TextTable } from './file-table';
import { MediaView } from './media-view';
import { OfficeView } from './office-view';
import { PdfView } from './pdf-view';
import { PictureView } from './picture-view';
import { useWordsView } from './words-view';
import './files.css';

/** Text from before it is sent. A longer file is shown from its start. */
const MOST = 400_000;

/** Whether pressing it shows something. */
export const canShow = ({ record, kind }: ChatFile) => Boolean(record || kind);

/** A dialog hears Escape before its search field does. The first one empties the search, the next one closes the dialog. */
export const searchFirst = (event: KeyboardEvent) => { if (event.target instanceof HTMLInputElement && event.target.type === 'search' && event.target.value) event.preventDefault(); };

/** One file in front of the page. Everything in it is drawn here, as a picture or as plain text, and nothing in it runs. */
export function FilePreview({ file, close }: { file?: ChatFile; close: () => void }) {
  const { t, language, errorMessage } = useI18n();
  // It stays while the dialog fades away.
  const last = useRef<ChatFile>(undefined);
  if (file) last.current = file;
  const shown = last.current;
  const original = useQuery({ ...originalQuery(shown?.record ?? ''), enabled: Boolean(file?.record) });
  const saved = !original.error && original.data ? original.data : undefined;
  const opener = useRef<HTMLElement | null>(null);
  return (
    <Dialog open={Boolean(file)} onOpenChange={(open) => !open && close()}>
      <DialogContent className="flex max-h-[94dvh] flex-col gap-3 sm:max-w-4xl"
        onEscapeKeyDown={searchFirst}
        onOpenAutoFocus={(event) => {
          opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          // The file takes it from here once it is drawn.
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus();
        }}
        onCloseAutoFocus={(event) => { event.preventDefault(); opener.current?.focus({ preventScroll: true }); }}>
        <DialogTitle className="truncate pr-6 text-base" title={saved?.name ?? shown?.name}>{saved?.name ?? shown?.name}</DialogTitle>
        <DialogDescription className="sr-only">{t('files.previewHint')}</DialogDescription>
        {shown && (saved ? <SavedFile key={saved.id} original={saved} /> : shown.file ? <Waiting key={shown.id} file={shown} />
          : <FileNote text={original.error ? errorMessage(original.error) : original.isPending ? '' : t('files.noShow')} />)}
        <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-sm">
          {(saved?.bytes ?? shown?.bytes) !== undefined && <span>{filesize((saved?.bytes ?? shown?.bytes)!, language)}</span>}
          {saved && <RecordLink record={{ id: saved.record, collectionId: saved.collectionId, title: saved.title }} className="font-normal" />}
          {saved && <Button type="button" size="sm" variant="ghost" className="ml-auto" onClick={() => void saveCopy(saved).catch((error) => toast.error(errorMessage(error)))}><Download aria-hidden="true" />{t('files.download')}</Button>}
        </div>
      </DialogContent>
    </Dialog>
  );
}

async function saveCopy({ id, name }: Original) {
  const url = URL.createObjectURL(await apiBlob(`/api/data/raw/${id}/download`));
  const link = document.createElement('a');
  link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}

export const FileNote = ({ text }: { text: string }) => <div className="file-stage"><p role={text ? 'status' : undefined}>{text}</p></div>;
/** Said whenever a preview ends before its file does. */
function Shown({ all }: { all: number }) {
  const { t, language } = useI18n();
  return all > MOST && <p role="note" className="text-muted-foreground text-xs">{t('files.shows', { n: MOST.toLocaleString(language), all: all.toLocaleString(language) })}</p>;
}
export function FileText({ text, label }: { text: string; label: string }) {
  const box = useRef<HTMLPreElement>(null);
  useTakesFocus(box);
  return <div className="file-stage"><pre ref={box} className="file-text" tabIndex={0} aria-label={label}>{text}</pre></div>;
}

/** A picture from Lumen's own store of originals. Explorer shows it in the same way. */
export function SavedPicture({ id, title }: { id: string; title: string }) {
  const { t } = useI18n();
  const picture = useQuery(pictureQuery(id));
  return picture.data && !picture.error ? <PictureView src={picture.data} alt={title} /> : <FileNote text={picture.error ? t('files.noShow') : ''} />;
}

/** The pages of a PDF from the same store. */
export const SavedPdf = ({ id, title, words }: { id: string; title: string; words?: ReactNode }) => <PdfView load={async () => (await bytesOf(id)).buffer} name={title} words={words} />;

/** The original behind a record, as far as its kind can be drawn. */
export function SavedFile({ original, alone }: { original: Original; /** Its words stand somewhere near already. */ alone?: boolean }) {
  if (original.kind === 'picture') return <SavedPicture id={original.id} title={original.title} />;
  if (original.kind === 'pdf') return <SavedPdf id={original.id} title={original.name} words={original.text && <Words original={original} />} />;
  if (original.kind && tableKind(original.name, original.mime)) return <SavedTable address={`/api/data/raw/${original.id}/table`} name={original.name} words={<Words original={original} />} />;
  if (original.kind === 'audio' || original.kind === 'video') return <>
    <MediaView load={() => bytesOf(original.id)} name={original.name} video={original.kind === 'video'} />
    {!alone && original.text && <Words original={original} />}
  </>;
  if (original.kind === 'word' && isWord(original.name, original.mime)) return <OfficeView from={{ id: original.id, name: original.name }} words={original.text && <Words original={original} />} />;
  return <Words original={original} />;
}

/** The text that was read out of a file. */
function Words({ original }: { original: Original }) {
  const { t } = useI18n();
  const raw = useQuery(rawQuery(original.id));
  const text = raw.error ? undefined : raw.data?.text;
  const view = useWordsView({ text: text ?? '', name: original.name, mime: original.mime, cut: (original.chars ?? 0) > (text?.length ?? 0) });
  if (!text?.trim()) return <FileNote text={raw.isPending ? '' : t(raw.error ? 'files.noShow' : 'files.noText')} />;
  if (view) return view;
  return <><FileText text={text} label={original.name} /><Shown all={original.chars ?? text.length} />{['pdf', 'word', 'sheet', 'slides'].includes(original.kind ?? '') && <p className="text-muted-foreground text-xs">{t('files.textOnly')}</p>}</>;
}

/** The same before it was sent: from the file itself. */
function Waiting({ file }: { file: ChatFile }) {
  if (file.kind === 'pdf') return <PdfView load={() => file.file!.arrayBuffer()} name={file.name} />;
  if (file.kind === 'audio' || file.kind === 'video') return <MediaView load={async () => new Uint8Array(await file.file!.arrayBuffer())} name={file.name} video={file.kind === 'video'} />;
  if (file.kind && ['word', 'sheet', 'slides', 'mail'].includes(file.kind)) return <OfficeView from={{ id: file.id, name: file.name, file: file.file }} />;
  return <WaitingContent file={file} />;
}
function WaitingContent({ file }: { file: ChatFile }) {
  const { t } = useI18n();
  const content = useQuery({
    // Kept only while it is open.
    queryKey: ['chat-file', 'waiting', file.id], staleTime: Infinity, gcTime: 0, retry: false,
    queryFn: async () => file.kind === 'picture' ? pictureUrl(new Uint8Array(await file.file!.arrayBuffer())) : (await file.file!.text()),
  });
  const view = useWordsView({ text: file.kind === 'text' ? content.data ?? '' : '', name: file.name, cut: false });
  if (!content.data || content.error) return <FileNote text={content.isPending ? '' : t('files.noShow')} />;
  if (file.kind === 'text' && tableKind(file.name)) return <TextTable text={content.data.slice(0, MOST)} name={file.name} cut={content.data.length > MOST} />;
  if (view) return view;
  return file.kind === 'picture' ? <PictureView src={content.data} alt={file.name} /> : <><FileText text={content.data.slice(0, MOST)} label={file.name} /><Shown all={content.data.length} /></>;
}
