import {
  AudioLines,
  FileSpreadsheet,
  FileText,
  FileType,
  ImageIcon,
  LoaderCircle,
  Mail,
  Paperclip,
  Presentation,
  Video,
  X,
} from '@tuturuuu/icons/lucide';
import { type FilesGo, readsOf } from '../../../../../src/shared/chat-files';
import type { ChatFile } from '../../chat-files';
import { filesize } from '../../components/local-job-progress';
import { useI18n } from '../../i18n';
import '../../components/files/files.css';

const MARKS = {
  picture: ImageIcon,
  pdf: FileType,
  word: FileText,
  sheet: FileSpreadsheet,
  slides: Presentation,
  mail: Mail,
  text: FileText,
  audio: AudioLines,
  video: Video,
};

/** Why a model gets nothing of a file, in words for its row. */
const NOT = {
  picture: 'chat.app.fileNot.picture',
  audio: 'chat.app.fileNot.audio',
  video: 'chat.app.fileNot.video',
} as const;
const notOf = ({ kind }: ChatFile) =>
  kind === 'picture' || kind === 'audio' || kind === 'video'
    ? NOT[kind]
    : 'chat.app.fileNot';
/** The line under the files. The field points to it while it is why nothing can be sent. */
export const FILES_NOTE = 'chat-files-note';

/** The files in the message box, what the model can do with each, and who gets them. */
export function FileRow({
  files,
  isReading,
  isSending,
  goes,
  isUnknown,
  isVal,
  onRemove,
}: {
  files: readonly ChatFile[];
  /** More are being read. */
  isReading: boolean;
  /** They are on their way, so none of them can be taken away. */
  isSending: boolean;
  goes: FilesGo | undefined;
  /** Nobody can say who would get them. */
  isUnknown: boolean;
  isVal: boolean;
  onRemove: (file: ChatFile) => void;
}) {
  const { t, language } = useI18n();
  if (!files.length && !isReading) return null;
  const who = goes?.receivers.map(({ label, place }) => {
      if (place === 'linked') return t('chat.app.filesLinked', { who: label });
      return place === 'network' ? t('chat.app.filesNear', { who: label }) : label;
    }) ?? [];
  const names = new Intl.ListFormat(language).format(who);
  const left = goes && !isVal
    ? files.filter((_, at) => readsOf(goes, at) === 'not')
    : [];
  const isOff = isVal || isUnknown || left.length > 0;
  const line = isVal
    ? t('chat.app.filesNoVal')
    : left.length
      ? t(goes?.other ? 'chat.app.filesNotOther' : 'chat.app.filesNot', {
          files: new Intl.ListFormat(language).format(
            left.map(({ name }) => name)
          ),
          other: goes?.other ?? '',
        })
    : isUnknown
      ? t('chat.app.filesUnknown')
      : !goes
        ? ''
        : who.length
          ? t('chat.app.filesGo', { who: names })
          : t('chat.app.filesStay');
  return (
    <div className="chat-box-files" role="group" aria-label={t('chat.app.files')}>
      <ul className="chat-files-list">
        {files.map((file, at) => {
          const Mark = MARKS[file.kind ?? 'text'];
          const reads = goes && !isVal ? readsOf(goes, at) : undefined;
          const isNot = isVal || reads === 'not';
          const size = file.bytes === undefined ? '' : filesize(file.bytes, language);
          const state = isSending
            ? t('chat.app.fileSaving')
            : isNot
              ? t(isVal ? 'chat.app.fileNot.val' : notOf(file))
              : reads === 'words'
                ? t('chat.app.fileWords')
                : size;
          return (
            <li key={file.id}>
              <div className="chat-file" title={file.name}>
                <span className="chat-file-open">
                  <span className="chat-file-mark">
                    {isSending ? (
                      <LoaderCircle className="animate-spin" aria-hidden="true" />
                    ) : file.thumb ? (
                      <img src={file.thumb} alt="" />
                    ) : (
                      <Mark aria-hidden="true" />
                    )}
                  </span>
                  <span className="chat-file-words">
                    <span>{file.name}</span>
                    <span data-not={isNot || undefined}>{state}</span>
                  </span>
                </span>
                {!isSending && (
                  <button
                    type="button"
                    className="chat-file-remove"
                    aria-label={t('chat.app.fileRemove', { name: file.name })}
                    title={t('chat.app.fileRemove', { name: file.name })}
                    onClick={() => onRemove(file)}
                  >
                    <X aria-hidden="true" />
                  </button>
                )}
              </div>
            </li>
          );
        })}
        {isReading && (
          <li>
            <div className="chat-file" role="status">
              <span className="chat-file-open">
                <span className="chat-file-mark">
                  <LoaderCircle className="animate-spin" aria-hidden="true" />
                </span>
                <span className="chat-file-words">
                  <span>{t('chat.app.fileReading')}</span>
                </span>
              </span>
            </div>
          </li>
        )}
      </ul>
      <p
        id={FILES_NOTE}
        role={isOff ? 'alert' : 'status'}
        data-off={isOff || undefined}
        className="chat-files-note"
      >
        {line}
      </p>
    </div>
  );
}

/** The files that went with a question, above its words. */
export function SentFiles({
  files,
  onOpen,
}: {
  files: readonly { id?: string; title: string }[];
  /** Missing where a record can't be opened. */
  onOpen?: (id: string) => void;
}) {
  const { t } = useI18n();
  if (!files.length) return null;
  return (
    <ul className="chat-sent-files" aria-label={t('chat.app.filesSent')}>
      {files.map(({ id, title }, at) => {
        const inside = (
          <>
            <Paperclip aria-hidden="true" />
            <span>{title || t('records.untitled')}</span>
          </>
        );
        return (
          <li key={id ?? at} title={title}>
            {id && onOpen ? (
              <button type="button" onClick={() => onOpen(id)}>
                {inside}
              </button>
            ) : (
              <span>{inside}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
