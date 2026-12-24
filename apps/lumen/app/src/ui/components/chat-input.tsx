import { FileText } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { type ChatFile, pastedFiles } from '../chat-files';
import type { ChatScope } from '../../chat/types';
import { useI18n } from '../i18n';
import { type BoxTag, copiedTags, copyTags, joinTags, usedTags } from '../lib/box-tags';
import { becomesFile, filesFromText, PasteSteps } from '../lib/long-paste';
import { newCommand } from '../lib/new-chat';
import { followTyping } from '../lib/typed-text';
import { CommandMenu, commandsFor } from './chat-commands';
import { useMentions } from './chat-mentions';
import { tooMany } from './conversation-text';

function resize(input: HTMLTextAreaElement) {
  input.style.height = 'auto';
  input.style.height = input.scrollHeight + 'px';
}

export function ChatInput({ ref, formId, value, room, files, tags, scope, chat, followUp, label, onChange, onTags, onWrite, onFiles, onSend, onNew, onEscape }: {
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
  /** What was chosen with @ for these words, and what this chat is about. */
  tags: readonly BoxTag[];
  onTags: (tags: BoxTag[]) => void;
  scope?: ChatScope;
  chat?: string;
  onChange: (value: string) => void;
  /** The words and the files together, when a long text becomes a file or goes back. */
  onWrite: (value: string, files: ChatFile[]) => void;
  /** Files in the clipboard, when they are meant and not its text. */
  onFiles?: (files: File[]) => void;
  onSend: () => void;
  /** `/new`: a new chat, with these words as its first question when there are some. */
  onNew: (words: string) => void;
  /** Leaves a reply or an edit; absent when there is neither. */
  onEscape?: () => void;
}) {
  const { t, language } = useI18n();
  const composing = useRef(false);
  const steps = useRef(new PasteSteps());
  /** Words of this field on their way to another place in it. */
  const moving = useRef(false);
  /** Escape puts the menu away until the box is empty again. */
  const [away, setAway] = useState(false);
  const [chosen, setChosen] = useState(0);
  const commands = away ? [] : commandsFor(value);
  const marked = Math.min(chosen, commands.length - 1);
  const run = () => { onNew(''); ref.current?.focus(); };
  /** Words that Lumen puts there. The name of a record is not something the person typed. */
  const filling = useRef(false);
  const caret = useRef<number>(undefined);
  const insert = (from: number, to: number, words: string) => {
    const field = ref.current;
    if (!field) return;
    const after = value.slice(0, from) + words + value.slice(to);
    field.focus();
    field.setSelectionRange(from, to);
    filling.current = true;
    // The browser does it, so its own undo takes it back.
    try { document.execCommand('insertText', false, words); } catch { /* Done below. */ }
    filling.current = false;
    if (field.value === after) return;
    followTyping(value, after, undefined);
    caret.current = from + words.length;
    onChange(after);
  };
  const mentions = useMentions({ id: `${formId}-mentions`, input: ref, value, tags, scope, chat, insert, onTags });
  /** Words from elsewhere never bring back a tag whose own words were deleted. */
  const settle = () => { const used = usedTags(value, tags); if (used.length !== tags.length) onTags(used); };
  const menu = commands.length ? { id: `${formId}-commands`, marked: `${formId}-commands-${marked}` } : mentions.open ? { id: `${formId}-mentions`, marked: mentions.marked } : undefined;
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
    if (caret.current !== undefined) ref.current?.setSelectionRange(caret.current, caret.current);
    caret.current = undefined;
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
      const words = newCommand(value);
      if (words === undefined) onSend();
      else onNew(words);
    }}>
      {commands.length > 0 && <CommandMenu id={`${formId}-commands`} commands={commands} marked={marked} onChoose={run} />}
      {mentions.menu}
      <Textarea ref={ref} value={value} rows={1} aria-invalid={over > 0 || undefined} aria-describedby={over ? `${formId}-over` : undefined} data-own-escape={onEscape || menu ? '' : undefined}
        aria-autocomplete="list" aria-controls={menu?.id} aria-activedescendant={menu?.marked} aria-label={label ?? t('chat.question')}
        className="max-h-[25dvh] min-h-10 resize-none overflow-y-auto border-0 bg-transparent px-3 py-2 text-base leading-6 shadow-none focus-visible:ring-0 md:text-base dark:bg-transparent"
        placeholder={label ?? t(followUp ? 'chat.followUp' : 'chat.question')}
        onChange={(event) => {
          followTyping(value, event.target.value, filling.current ? undefined : (event.nativeEvent as InputEvent).inputType);
          mentions.follow(event.currentTarget);
          if (!event.target.value) { setAway(false); setChosen(0); }
          onChange(event.target.value);
        }}
        onSelect={(event) => mentions.follow(event.currentTarget)}
        onCopy={({ currentTarget: { selectionStart, selectionEnd } }) => copyTags(value, selectionStart, selectionEnd, tags)}
        onCut={({ currentTarget: { selectionStart, selectionEnd } }) => copyTags(value, selectionStart, selectionEnd, tags)}
        onPaste={(event) => {
          const files = onFiles ? pastedFiles(event.clipboardData) : [];
          if (files.length) { event.preventDefault(); onFiles!(files); return; }
          if (takes(event.clipboardData.getData('text'), event.currentTarget, true)) { event.preventDefault(); return; }
          const own = copiedTags(event.clipboardData.getData('text'));
          if (own) onTags(joinTags(tags, own));
          else settle();
        }}
        onDragStart={() => { moving.current = true; }}
        onDragEnd={() => { moving.current = false; }}
        onDrop={(event) => {
          if (moving.current || event.dataTransfer.types.includes('Files')) return;
          if (takes(event.dataTransfer.getData('text'), event.currentTarget, false)) event.preventDefault();
          else settle();
        }}
        onBlur={() => { composing.current = false; mentions.leave(); }}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={(event) => {
          if (!commands.length && !composing.current && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229 && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey && mentions.keys(event)) {
            event.preventDefault();
            return;
          }
          if (commands.length && !composing.current && !event.nativeEvent.isComposing && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
            const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
            if (step || ['Escape', 'Tab', 'Enter'].includes(event.key)) {
              event.preventDefault();
              if (step) setChosen((marked + step + commands.length) % commands.length);
              else if (event.key === 'Escape') setAway(true);
              else if (event.key === 'Tab') onChange(`${commands[marked]!.name} `);
              else if (!event.repeat) run();
              return;
            }
          }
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
