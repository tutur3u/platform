import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { AudioLines, FileSpreadsheet, FileText, FileType, ImageIcon, Mail, Presentation, RotateCcw, TextQuote, Video, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useState } from 'react';
import { type ChatFile, isGone, originalQuery, readerQuery, thumbQuery } from '../../chat-files';
import { useI18n } from '../../i18n';
import { LIMITS } from '../../../domain/fields';
import { goesDetails, goesWords, useGoes } from '../../lib/files-go';
import { fitsBack, withText } from '../../lib/long-paste';
import { LIBRARY } from '../../../mind/types';
import type { ProviderInfo } from '../../types';
import { filesize } from '../local-job-progress';
import { canShow, FilePreview } from './file-preview';
import './files.css';

const MARKS = { picture: ImageIcon, pdf: FileType, word: FileText, sheet: FileSpreadsheet, slides: Presentation, mail: Mail, text: FileText, audio: AudioLines, video: Video };

/** What is known about a file, whether it waits here or was saved long ago. */
function useFile(file: ChatFile) {
  const { data, error } = useQuery({ ...originalQuery(file.record ?? ''), enabled: Boolean(file.record) });
  const original = error ? undefined : data;
  const kind = original?.kind ?? file.kind;
  const thumb = useQuery({ ...thumbQuery(original?.id ?? ''), enabled: kind === 'picture' && !file.thumb && Boolean(original) });
  const gone = isGone(error);
  return { kind, gone, name: original?.name ?? file.name, bytes: original?.bytes ?? file.bytes, thumb: gone ? undefined : file.thumb ?? (thumb.error ? undefined : thumb.data) };
}

function FileChip({ file, onOpen, onText, onRemove }: { file: ChatFile; onOpen: () => void; /** Puts a pasted text back into the box. */ onText?: () => void; onRemove?: () => void }) {
  const { t, language } = useI18n();
  const { kind, gone, name, bytes, thumb } = useFile(file);
  const Mark = MARKS[kind ?? 'text'];
  const inside = <>
    <span className="chat-file-mark">{thumb ? <img src={thumb} alt="" /> : <Mark aria-hidden="true" />}</span>
    <span className="chat-file-words"><span>{name}</span>{gone ? <span>{t('files.gone')}</span> : bytes !== undefined && <span>{filesize(bytes, language)}</span>}</span>
  </>;
  return (
    <div className="chat-file" title={name}>
      {canShow(file) && !gone ? <button type="button" className="chat-file-open" aria-label={t('files.open', { name })} onClick={onOpen}>{inside}</button> : <span className="chat-file-open">{inside}</span>}
      {onText && <button type="button" className="chat-file-remove" aria-label={t('files.asText', { name })} title={t('files.asText', { name })} onClick={onText}><TextQuote aria-hidden="true" /></button>}
      {onRemove && <button type="button" className="chat-file-remove" aria-label={t('files.remove', { name })} title={t('files.remove', { name })} onClick={onRemove}><X aria-hidden="true" /></button>}
    </div>
  );
}

/** Above the field: what goes along with the next question, what of it a model gets, and where it stays. */
export function FilesRow({ files, reading, provider, model, blocked, onRemove, back }: {
  files: readonly ChatFile[];
  /** Some are still being read, and Send waits for them. */
  reading: boolean;
  /** Who answers next. */
  provider?: Pick<ProviderInfo, 'id'>;
  model?: string;
  /** This chat may not read them. */
  blocked: boolean;
  onRemove: (file: ChatFile) => void;
  /** The box below, for a pasted text that goes back into it. */
  back: { draft: string; room: number; write: (text: string, files: ChatFile[]) => void };
}) {
  const { t, language } = useI18n();
  const [open, setOpen] = useState<ChatFile>();
  const toText = (file: ChatFile) => void file.file!.text().then(
    (text) => back.write(withText(back.draft, text.replace(/\r\n?/g, '\n')), files.filter((item) => item !== file)), () => toast.error(t('files.noShow')));
  const long = files.filter(({ file, chars = 0 }) => file && chars > LIMITS.longtext);
  const { goes, most, failed } = useGoes(files, provider?.id, model);
  const reader = useQuery(readerQuery).data;
  const seen = files.some(({ kind }) => kind === 'picture' || kind === 'pdf');
  if (!files.length && !reading) return null;
  const details = !reading && !blocked && !most && goes && goesDetails(goes, t);
  return (
    <div className="chat-files" role="group" aria-label={t('files.here')}>
      {files.length > 0 && <ul className="chat-files-list">
        {files.map((file) => <li key={file.id}><FileChip file={file} onOpen={() => setOpen(file)} onRemove={() => onRemove(file)} onText={fitsBack(back.draft, file, back.room) ? () => toText(file) : undefined} /></li>)}
      </ul>}
      {(blocked || most) && files.length > 0 ? <p role="alert" className="chat-files-note">{t(blocked ? 'files.scope' : 'files.tooMany')}</p>
        : <p role={failed ? 'alert' : undefined} className="chat-files-note">{reading ? t('files.wait') : goes ? goesWords(goes, t, language) : failed ? t('files.goesUnknown') : ''}</p>}
      {seen && reader?.preparing && <p role="status" className="chat-files-note">{t('seeing.preparing')}. {t('seeing.once')}</p>}
      {seen && reader?.failed && <p role="status" className="chat-files-note">{t('error.data_media_unready')}</p>}
      {details && <details className="chat-files-note"><summary>{t('files.goesDetails')}</summary>{details}</details>}
      {!reading && goes && files.map((file, at) => goes.files[at]?.changed && <p key={file.id} className="chat-files-note">{t('files.changed', { name: file.name })}</p>)}
      {long.map((file) => <p key={file.id} className="chat-files-note">{t('files.reads', { name: file.name, n: LIMITS.longtext.toLocaleString(language), all: file.chars!.toLocaleString(language) })}</p>)}
      <FilePreview file={open} close={() => setOpen(undefined)} />
    </div>
  );
}

function SentPicture({ file, onOpen }: { file: ChatFile; onOpen: () => void }) {
  const { t } = useI18n();
  const { name, gone, thumb } = useFile(file);
  if (gone) return <FileChip file={file} onOpen={onOpen} />;
  return <button type="button" className="chat-file-picture" aria-label={t('files.open', { name })} title={name} onClick={onOpen}>{thumb ? <img src={thumb} alt="" /> : <ImageIcon aria-hidden="true" />}</button>;
}
function SentFile({ file, onOpen }: { file: ChatFile; onOpen: () => void }) {
  const { kind } = useFile(file);
  return kind === 'picture' ? <SentPicture file={file} onOpen={onOpen} /> : <FileChip file={file} onOpen={onOpen} />;
}

/** Above the bubble of a question that was sent with files. Each opens in front of the page. */
export function SentFiles({ files }: { files: readonly ChatFile[] }) {
  const { t } = useI18n();
  const [open, setOpen] = useState<ChatFile>();
  if (!files.length) return null;
  const saved = files.flatMap(({ record }) => record ?? []);
  return (
    <>
      <ul className="chat-files-sent" aria-label={t('files.sent')}>
        {files.map((file) => <li key={file.id}><SentFile file={file} onOpen={() => setOpen(file)} /></li>)}
      </ul>
      {saved.length === files.length && <p className="chat-files-saved">
        <Link to="/c/$collectionId" params={{ collectionId: LIBRARY }} search={saved.length === 1 ? { record: saved[0]! } : {}}>{t('files.inLibrary')}</Link>
      </p>}
      <FilePreview file={open} close={() => setOpen(undefined)} />
    </>
  );
}

/** Puts a question and its files back into the box. Above it the person reads who gets the files, and only Send sends them. */
export function SendFilesAgain({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  const { t } = useI18n();
  return <Button type="button" size="sm" variant="secondary" disabled={disabled} onClick={onClick}><RotateCcw aria-hidden="true" />{t('files.again')}</Button>;
}
