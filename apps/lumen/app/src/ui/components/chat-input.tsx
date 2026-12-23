import { FileText } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { type ChatFile, pastedFiles } from '../chat-files';
import { useI18n } from '../i18n';
import { becomesFile, filesFromText, PasteSteps } from '../lib/long-paste';
import { followTyping } from '../lib/typed-text';
import { tooMany } from './conversation-text';

function resize(input: HTMLTextAreaElement) {
  input.style.height = 'auto';
  input.style.height = input.scrollHeight + 'px';
}

export function ChatInput({ ref, formId, value, room, files, followUp, label, onChange, onWrite, onFiles, onSend, onEscape }: {
  ref: RefObject<HTMLTextAreaElement | null>;
  formId: string;
  value: string;
  /** Letters left once a quoted reply is counted. More can be written, and then this says so. */
  room: number;
  /** Those that wait above the field. */
  files: readonly ChatFile[];
  followUp: boolean;
  /** What the field is for, where it takes more than questions. */
  label?: string;
  onChange: (value: string) => void;
  /** The words and the files together, when a long text becomes a file or goes back. */
  onWrite: (value: string, files: ChatFile[]) => void;
  /** Files in the clipboard, when they are meant and not its text. */
  onFiles?: (files: File[]) => void;
  onSend: () => void;
  /** Leaves a reply or an edit; absent when there is neither. */
  onEscape?: () => void;
}) {
  const { t, language } = useI18n();
  const composing = useRef(false);
  const steps = useRef(new PasteSteps());
  /** Words of this field on their way to another place in it. */
  const moving = useRef(false);
  const over = tooMany(value, room);
  /** The words in the box stay as they are, and a text is taken whole or not at all. */
  const toFile = (text: string, after = value) => {
    const made = filesFromText(text, files, t('files.pasted'));
    if (!made) return void toast.error(t('files.pasteMost'), { position: 'top-center' });
    steps.current.add({ files: made, before: value, after });
    onWrite(after, [...files, ...made]);
    toast(t(made.length > 1 ? 'files.pastedSplit' : 'files.pastedAs', { name: made[0]!.name, n: made.length }), { position: 'top-center' });
  };
  /** Whether a text that comes in was taken as a file. */
  const takes = (text: string, field: HTMLTextAreaElement, replaces: boolean) => {
    const lines = text.replace(/\r\n?/g, '\n');
    if (!becomesFile(lines, room - value.length + (replaces ? field.selectionEnd - field.selectionStart : 0))) return false;
    toFile(text);
    return true;
  };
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
      <Textarea ref={ref} value={value} rows={1} aria-invalid={over > 0 || undefined} aria-describedby={over ? `${formId}-over` : undefined} data-own-escape={onEscape ? '' : undefined} aria-label={label ?? t('chat.question')}
        className="max-h-[25dvh] min-h-10 resize-none overflow-y-auto border-0 bg-transparent px-3 py-2 text-base leading-6 shadow-none focus-visible:ring-0 md:text-base dark:bg-transparent"
        placeholder={label ?? t(followUp ? 'chat.followUp' : 'chat.question')}
        onChange={(event) => {
          followTyping(value, event.target.value, (event.nativeEvent as InputEvent).inputType);
          onChange(event.target.value);
        }}
        onPaste={(event) => {
          const files = onFiles ? pastedFiles(event.clipboardData) : [];
          if (files.length) { event.preventDefault(); onFiles!(files); return; }
          if (takes(event.clipboardData.getData('text'), event.currentTarget, true)) event.preventDefault();
        }}
        onDragStart={() => { moving.current = true; }}
        onDragEnd={() => { moving.current = false; }}
        onDrop={(event) => {
          if (moving.current || event.dataTransfer.types.includes('Files')) return;
          if (takes(event.dataTransfer.getData('text'), event.currentTarget, false)) event.preventDefault();
        }}
        onBlur={() => { composing.current = false; }}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && onEscape && !composing.current && !event.nativeEvent.isComposing) {
            event.preventDefault();
            onEscape();
            return;
          }
          if ((event.metaKey || event.ctrlKey) && !event.altKey && !composing.current && ['z', 'y'].includes(event.key.toLowerCase())) {
            const again = event.shiftKey || event.key.toLowerCase() === 'y';
            const step = again ? steps.current.redo(value, files) : steps.current.undo(value, files);
            if (step) { event.preventDefault(); onWrite(step.value, step.files); }
            return;
          }
          // WebKit can end composition before dispatching the confirming Enter.
          if (event.key !== 'Enter' || event.shiftKey || event.altKey || composing.current ||
              event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          event.preventDefault();
          if (!event.repeat) event.currentTarget.form?.requestSubmit();
        }} />
      {over > 0 && <div id={`${formId}-over`} role="status" className="flex flex-wrap items-center gap-x-2 px-3 pb-1 text-destructive text-xs">
        <span>{t(over === 1 ? 'files.overOne' : 'files.over', { n: over.toLocaleString(language) })}</span>
        <Button type="button" size="sm" variant="outline" className="h-7 text-foreground" onClick={() => { toFile(value.trim(), ''); ref.current?.focus(); }}><FileText aria-hidden="true" />{t('files.fromBox')}</Button>
      </div>}
    </form>
  );
}
