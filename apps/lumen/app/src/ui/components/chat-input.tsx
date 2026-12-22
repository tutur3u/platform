import { Textarea } from '@tuturuuu/ui/textarea';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { useI18n } from '../i18n';

function resize(input: HTMLTextAreaElement) {
  input.style.height = 'auto';
  input.style.height = input.scrollHeight + 'px';
}

export function ChatInput({ ref, formId, value, room, followUp, onChange, onSend, onEscape }: {
  ref: RefObject<HTMLTextAreaElement | null>;
  formId: string;
  value: string;
  /** Letters left once a quoted reply is counted. */
  room: number;
  followUp: boolean;
  onChange: (value: string) => void;
  onSend: () => void;
  /** Leaves a reply or an edit; absent when there is neither. */
  onEscape?: () => void;
}) {
  const { t } = useI18n();
  const composing = useRef(false);
  useLayoutEffect(() => {
    if (ref.current) resize(ref.current);
  }, [ref, value]);

  useLayoutEffect(() => {
    const input = ref.current;
    if (!input) return;
    let width = 0;
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width !== width) {
        width = entry.contentRect.width;
        resize(input);
      }
    });
    observer.observe(input);
    return () => observer.disconnect();
  }, [ref]);

  return (
    <form id={formId} noValidate onSubmit={(event) => {
      event.preventDefault();
      onSend();
    }}>
      <Textarea ref={ref} value={value} rows={1} maxLength={room} aria-label={t('chat.question')}
        className="max-h-[25dvh] min-h-10 resize-none overflow-y-auto border-0 bg-transparent px-3 py-2 text-base leading-6 shadow-none focus-visible:ring-0 md:text-base dark:bg-transparent"
        placeholder={t(followUp ? 'chat.followUp' : 'chat.question')}
        onChange={(event) => onChange(event.target.value)}
        onBlur={() => { composing.current = false; }}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && onEscape && !composing.current && !event.nativeEvent.isComposing) {
            event.preventDefault();
            onEscape();
            return;
          }
          // WebKit can end composition before dispatching the confirming Enter.
          if (event.key !== 'Enter' || event.shiftKey || event.altKey || composing.current ||
              event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          event.preventDefault();
          if (!event.repeat) event.currentTarget.form?.requestSubmit();
        }} />
    </form>
  );
}
