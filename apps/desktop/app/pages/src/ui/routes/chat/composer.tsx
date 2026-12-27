import { ArrowUp, Square } from '@tuturuuu/icons/lucide';
import { type KeyboardEvent, type RefObject, useLayoutEffect } from 'react';
import { useI18n } from '../../i18n';

/** The engine takes no more in one question. */
export const MOST = 2_000;
/** The app keeps no longer text. */
const LONGEST = 100_000;

export function Composer({
  text,
  onText,
  onSend,
  onStop,
  field,
  isOff,
  describedBy,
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
}) {
  const { t } = useI18n();
  const isOver = text.trim().length > MOST;
  const isReady = Boolean(text.trim()) && !isOver && !onStop;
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
      className="chat-field flex items-end gap-1"
      onSubmit={(event) => {
        event.preventDefault();
        if (isReady) onSend();
      }}
    >
      <textarea
        ref={field}
        rows={1}
        maxLength={LONGEST}
        value={text}
        aria-label={t('chat.app.ask')}
        placeholder={t('chat.app.ask')}
        aria-invalid={isOver || undefined}
        aria-describedby={describedBy}
        onChange={(event) => onText(event.target.value)}
        onKeyDown={key}
      />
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
    </form>
  );
}
