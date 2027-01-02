import {
  ArrowUp,
  AudioLines,
  Mic,
  Paperclip,
  Plus,
  Puzzle,
  Square,
} from '@tuturuuu/icons/lucide';
import {
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { pastedFiles } from '../../chat-files';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../components/single-line-menu';
import { useI18n } from '../../i18n';

/** The engine takes no more in one question. */
export const MOST = 2_000;
/** The app keeps no longer text. */
const LONGEST = 100_000;

const hasFiles = ({ dataTransfer }: DragEvent) =>
  dataTransfer.types.includes('Files');

export function Composer({
  text,
  onText,
  onSend,
  onStop,
  field,
  isOff,
  describedBy,
  most = MOST,
  files,
  onFiles,
  onSkill,
  picker,
  onDictate,
  onLive,
}: {
  text: string;
  onText: (text: string) => void;
  /** Also when it can't be sent now. Then the page says why. */
  onSend: () => void;
  /** Present while an answer is written. */
  onStop?: () => void;
  field: RefObject<HTMLTextAreaElement | null>;
  /** Nothing can be sent now, and `describedBy` says why. */
  isOff?: boolean;
  describedBy?: string;
  /** How long a question may be for the model that answers. */
  most?: number;
  /** What stands above the text and goes with it. */
  files?: ReactNode;
  /** Picked, dropped or pasted. */
  onFiles: (files: File[]) => void;
  /** Missing while no skill can be added. */
  onSkill?: () => void;
  /** Which model answers. */
  picker: ReactNode;
  /** Missing where it can't be used, and then there is no button. */
  onDictate?: () => void;
  onLive?: () => void;
}) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  /** What the menu opens next keeps the keyboard. */
  const opens = useRef(false);
  const [isOver, setOver] = useState(false);
  const isLong = text.trim().length > most;
  const isReady = Boolean(text.trim()) && !isLong && !onStop;
  useLayoutEffect(() => {
    const box = field.current;
    if (!box) return;
    box.style.height = 'auto';
    box.style.height = `${box.scrollHeight}px`;
  }, [field, text]);
  const key = (event: KeyboardEvent) => {
    // Enter also ends a word in Vietnamese and other input methods. That is not a send.
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' && onStop) onStop();
    if (event.key !== 'Enter' || event.shiftKey) return;
    event.preventDefault();
    if (isReady) onSend();
  };
  return (
    <form
      data-field-frame=""
      data-over={isOver || undefined}
      className="chat-field"
      onSubmit={(event) => {
        event.preventDefault();
        if (isReady) onSend();
      }}
      onDragOver={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        setOver(true);
      }}
      onDragLeave={({ currentTarget, relatedTarget }) => {
        if (!currentTarget.contains(relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        setOver(false);
        onFiles([...event.dataTransfer.files]);
      }}
    >
      {isOver && <p className="chat-field-drop">{t('chat.app.dropFiles')}</p>}
      {files}
      <textarea
        ref={field}
        rows={1}
        maxLength={LONGEST}
        value={text}
        aria-label={t('chat.app.ask')}
        placeholder={t('chat.app.ask')}
        aria-invalid={isLong || undefined}
        aria-describedby={describedBy}
        onChange={(event) => onText(event.target.value)}
        onKeyDown={key}
        onPaste={(event) => {
          const pasted = pastedFiles(event.clipboardData);
          if (!pasted.length) return;
          event.preventDefault();
          onFiles(pasted);
        }}
      />
      <div className="chat-bar">
        <input
          ref={input}
          type="file"
          multiple
          hidden
          onChange={({ target }) => {
            onFiles([...(target.files ?? [])]);
            target.value = '';
          }}
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="chat-icon"
              aria-label={t('chat.app.add')}
              title={t('chat.app.add')}
            >
              <Plus aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            onCloseAutoFocus={(event) => {
              if (opens.current) event.preventDefault();
              opens.current = false;
            }}
          >
            <DropdownMenuItem onSelect={() => input.current?.click()}>
              <Paperclip aria-hidden="true" />
              {t('chat.app.addFiles')}
            </DropdownMenuItem>
            {onSkill && (
              <DropdownMenuItem
                onSelect={() => {
                  opens.current = true;
                  onSkill();
                }}
              >
                <Puzzle aria-hidden="true" />
                {t('chat.app.useSkill')}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        {picker}
        <span className="flex-1" />
        {onDictate && (
          <button
            type="button"
            className="chat-icon"
            aria-label={t('chat.app.dictate')}
            title={t('chat.app.dictate')}
            onClick={onDictate}
          >
            <Mic aria-hidden="true" />
          </button>
        )}
        {onLive && (
          <button
            type="button"
            className="chat-icon"
            aria-label={t('chat.app.live')}
            title={t('chat.app.live')}
            onClick={onLive}
          >
            <AudioLines aria-hidden="true" />
          </button>
        )}
        {onStop ? (
          <button
            type="button"
            className="chat-go"
            aria-label={t('chat.app.stop')}
            title={t('chat.app.stop')}
            onClick={onStop}
          >
            <Square className="fill-current" aria-hidden="true" />
          </button>
        ) : (
          <button
            type="submit"
            className="chat-go"
            aria-label={t('chat.app.send')}
            title={t('chat.app.send')}
            aria-disabled={!isReady || isOff || undefined}
            aria-describedby={describedBy}
          >
            <ArrowUp aria-hidden="true" />
          </button>
        )}
      </div>
    </form>
  );
}
