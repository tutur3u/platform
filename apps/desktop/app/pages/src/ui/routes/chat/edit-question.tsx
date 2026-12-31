import { Button } from '@tuturuuu/ui/button';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useI18n } from '../../i18n';
import { onSave } from '../../this-mac';
import { MOST } from './composer';

/** A question that is asked anew, in its own place. What stands below it goes with the first word of the new answer. */
export function EditQuestion({
  text,
  before,
  most = MOST,
  onText,
  onCancel,
  onSend,
}: {
  text: string;
  /** The question as it was asked. */
  before: string;
  /** How long a question may be for the model that answers. */
  most?: number;
  onText: (text: string) => void;
  onCancel: () => void;
  onSend: () => void;
}) {
  const { t, language } = useI18n();
  const field = useRef<HTMLTextAreaElement>(null);
  const over = text.trim().length - most;
  const isReady = Boolean(text.trim()) && over <= 0;
  // The app keeps no text of a question that was asked already, so it asks before this one is lost.
  const isTyped = useRef(false);
  isTyped.current = Boolean(text.trim()) && text.trim() !== before.trim();
  useEffect(() => onSave(async () => !isTyped.current), []);
  useEffect(() => {
    const box = field.current;
    box?.focus();
    box?.setSelectionRange(box.value.length, box.value.length);
  }, []);
  useLayoutEffect(() => {
    const box = field.current;
    if (!box) return;
    box.style.height = 'auto';
    box.style.height = `${box.scrollHeight}px`;
  }, [text]);
  return (
    <form
      className="chat-field"
      onSubmit={(event) => {
        event.preventDefault();
        if (isReady) onSend();
      }}
    >
      <textarea
        ref={field}
        rows={1}
        value={text}
        aria-label={t('chat.app.edit')}
        aria-describedby="chat-edit-hint"
        aria-invalid={over > 0 || undefined}
        onChange={(event) => onText(event.target.value)}
        onKeyDown={(event) => {
          // Enter also ends a word in Vietnamese and other input methods. That is not a send.
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape') onCancel();
          else if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            if (isReady) onSend();
          }
        }}
      />
      <div className="flex flex-wrap items-center gap-1 pl-3">
        <span
          id="chat-edit-hint"
          className="min-w-0 flex-1 text-muted-foreground text-sm"
        >
          {over > 0
            ? t('chat.app.tooLong', { n: over.toLocaleString(language) })
            : t('chat.app.removesBelow')}
        </span>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          {t('chat.app.cancel')}
        </Button>
        <Button type="submit" size="sm" disabled={!isReady}>
          {t('chat.app.send')}
        </Button>
      </div>
    </form>
  );
}
