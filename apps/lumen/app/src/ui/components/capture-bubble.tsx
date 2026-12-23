import { ArrowUp, Maximize2, Minus, PanelRight, PanelRightClose, Paperclip, Plus, Sparkles, Square } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import { useEffect, useId, useRef, useState } from 'react';
import { closeBubble, openBubble, setBubbleDraft, useBubble, useQuestionBox } from '../bubble';
import { useI18n } from '../i18n';
import { droppedFiles } from '../lib/import-files';
import { useWindowModel } from '../lib/window-model';
import { useWindowSize } from '../lib/window-size';
import { useSettingsNavigation } from '../settings-navigation';
import { useWindowChat, type WindowItem } from '../window-chat';
import { ChatInput } from './chat-input';
import { ChatModel } from './chat-model';
import { WindowHandles } from './chat-window-handles';
import { ChatWindowLog } from './chat-window-log';
import { TypingDots } from './conversation-pending';
import { useConversationPreferences } from './conversation-preferences';
import { preloadMarkdown } from './markdown';
import { ModelChoices } from './model-choices';
import './chat.css';
import './conversation.css';
import './chat-window.css';

/** The most a note takes; a question has a shorter limit of its own. */
const MOST = 20_000;
const TRIES = ['bubble.try1', 'bubble.try2', 'bubble.try3'] as const;

/** One box on every page: questions are answered from everything Lumen knows, the rest is saved where it belongs. */
export function CaptureBubble() {
  const { t } = useI18n();
  const { open, draft } = useBubble();
  const [over, setOver] = useState(false);
  const [unseen, setUnseen] = useState(false);
  const [focused, setFocused] = useState(false);
  const box = useQuestionBox();
  const input = useRef<HTMLTextAreaElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const settings = useSettingsNavigation();
  const target = useWindowModel();
  const { current } = target;
  const needsModel = current.state === 'none' || current.state === 'unavailable';
  const chat = useWindowChat(current);
  const { busy, items } = chat;
  const frame = useWindowSize();
  const { docked, phone, canDock, width, height } = frame.size;
  const { animations } = useConversationPreferences();

  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    setUnseen(false);
    setFocused(false);
    void preloadMarkdown();
  }, [open]);
  const working = useRef(busy);
  useEffect(() => {
    if (working.current && !busy && !open) setUnseen(true);
    working.current = busy;
  }, [busy, open]);

  /** The page's own question box does the same, so the round button only stands beside it when it has something to say. */
  const spare = Boolean(box) && !busy && !unseen && !draft.trim() && !items.length;
  const minimize = () => { closeBubble(); requestAnimationFrame(() => (spare ? box : button.current)?.focus()); };
  const write = (text: string) => { setBubbleDraft(text); input.current?.focus(); };
  /** The question goes back into the box, so after choosing only sending is left. It is never sent by itself. */
  const chooseModel = (item: WindowItem) => {
    chat.discard(item);
    setBubbleDraft([item.text, draft.trim()].filter(Boolean).join('\n'));
    settings.open('models', 'ask');
  };
  const submit = () => {
    const text = draft.trim();
    if (!text || busy) return;
    setBubbleDraft('');
    chat.submit(text);
    // The pressed button gives way to Stop.
    if (window.matchMedia('(hover: hover)').matches) input.current?.focus();
  };
  const drop = {
    onDragOver: (event: React.DragEvent) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setOver(true); } },
    onDragLeave: () => setOver(false),
    onDrop: (event: React.DragEvent) => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      event.stopPropagation();
      setOver(false);
      void droppedFiles(event.dataTransfer).then(chat.attach);
    },
  };

  if (!open) {
    const label = [t('bubble.open'), busy ? t('chat.answering') : unseen ? t('conversation.replyReady') : ''].filter(Boolean).join(' · ');
    // Never from under somebody's focus or a file on its way to it.
    const hidden = spare && !focused && !over;
    return (
      <button ref={button} type="button" {...drop} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onClick={() => openBubble()} aria-label={label} title={label} aria-expanded={false}
        className={`fixed right-4 bottom-4 z-40 grid size-12 place-content-center rounded-full bg-primary text-primary-foreground shadow-lg transition-[scale,opacity,visibility] hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 motion-reduce:transition-none ${over ? 'scale-110' : ''} ${hidden ? 'invisible opacity-0' : ''}`}>
        {busy ? <TypingDots /> : <Sparkles aria-hidden="true" className="size-5" />}
        {unseen && <span aria-hidden="true" className="absolute top-0 right-0 size-3 rounded-full border-2 border-background bg-info" />}
      </button>
    );
  }
  const stop = t('bubble.stop');
  const formId = `${id}-send`;
  return (
    <section aria-label={t('bubble.open')} {...drop} data-over={over || undefined} data-working={busy || undefined} data-chat-motion={animations ? 'on' : 'off'}
      onKeyDown={(event) => {
        // Menus report here too, although they sit elsewhere on the page, and Escape also ends the composing of a letter.
        if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || !event.currentTarget.contains(event.target as Node)) return;
        event.stopPropagation();
        minimize();
      }}
      data-docked={docked || undefined} style={phone ? undefined : { width, height }}
      className={cn('chat-window chat-surface flex flex-col bg-popover text-popover-foreground text-sm data-over:border-ring',
        docked ? 'relative z-10 h-full shrink-0 border-l' : 'fixed right-4 bottom-4 z-40 rounded-2xl border shadow-xl',
        phone ? 'inset-x-2 bottom-2 max-h-[min(38rem,calc(100dvh-4rem))]' : !docked && !height && 'max-h-[min(38rem,calc(100dvh-4rem))]')}>
      {!phone && <WindowHandles {...frame} />}
      <header className="chat-window-head">
        <h2 className="sr-only">{t('bubble.title')}</h2>
        {target.provider && target.providers.includes(target.provider) ? <ChatModel id={`${id}-model`} provider={target.provider} model={target.model} disabled={busy} onChoose={target.choose} />
          : <p className="mr-auto min-w-0 truncate pl-2 text-muted-foreground">{needsModel && t('bubble.noModel')}</p>}
        {items.length > 0 && <Button size="icon" variant="ghost" className="size-8" disabled={busy} aria-label={t('bubble.new')} title={t('bubble.new')} onClick={() => { chat.clear(); input.current?.focus(); }}><Plus aria-hidden="true" /></Button>}
        {chat.thread && items.some((item) => item.asked) && <Button size="icon" variant="ghost" className="size-8" aria-label={t('bubble.full')} title={t('bubble.full')}
          onClick={() => { closeBubble(); chat.openFull(); }}><Maximize2 aria-hidden="true" /></Button>}
        {canDock && <Button size="icon" variant="ghost" className="size-8" aria-pressed={docked} aria-label={t('conversation.window.dock')} title={t(docked ? 'conversation.window.undock' : 'conversation.window.dock')}
          onClick={() => frame.resize({ docked: !docked })}>{docked ? <PanelRightClose aria-hidden="true" /> : <PanelRight aria-hidden="true" />}</Button>}
        <Button size="icon" variant="ghost" className="size-8" aria-label={t('bubble.close')} title={t('bubble.close')} onClick={minimize}><Minus aria-hidden="true" /></Button>
      </header>
      {needsModel && <ModelChoices providers={target.providers} gone={current.state === 'unavailable' ? current.name : undefined} onSetup={() => settings.open('models', 'ask')}
        onChoose={(provider, model) => { target.choose(provider, model); input.current?.focus(); }} />}
      <ChatWindowLog chat={chat} needsModel={needsModel} onSetup={chooseModel}
        onEdit={(text) => write(draft.trim() ? `${draft.trimEnd()}\n${text}` : text)}
        dropping={over && <p className="text-center font-medium">{t('bubble.drop')}</p>}
        empty={<div className="space-y-3">
          <p className="text-muted-foreground">{t('bubble.intro')}</p>
          <div className="flex flex-col items-start gap-1.5">{TRIES.map((key) => <button key={key} type="button" onClick={() => write(t(key))}
            className="rounded-full border px-3 py-1.5 text-left hover:border-ring focus-visible:ring-2 focus-visible:ring-ring">{t(key)}</button>)}</div>
        </div>} />
      <div className="chat-window-write">
        <Button type="button" size="icon" variant="ghost" className="size-9 shrink-0" aria-label={t('bubble.attach')} title={t('bubble.attach')} onClick={() => files.current?.click()}><Paperclip aria-hidden="true" /></Button>
        <input ref={files} type="file" multiple hidden onChange={(event) => { void chat.attach([...event.target.files ?? []]); event.target.value = ''; }} />
        <ChatInput ref={input} formId={formId} value={draft} room={MOST} followUp={false} label={t('bubble.placeholder')} onChange={setBubbleDraft} onSend={submit} />
        {chat.stoppable ? <Button key="stop" type="button" size="icon" className="chat-submit size-9 shrink-0" aria-label={stop} title={stop} onClick={() => { input.current?.focus(); chat.stop(); }}><Square aria-hidden="true" className="fill-current" /></Button>
          : <Button key="send" type="submit" form={formId} size="icon" className="chat-submit size-9 shrink-0" disabled={!draft.trim() || busy} aria-label={t('bubble.send')} title={t('bubble.send')}><ArrowUp aria-hidden="true" /></Button>}
      </div>
    </section>
  );
}
