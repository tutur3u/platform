import { ArrowUp, ArrowUpRight, Maximize2, MessagesSquare, Minimize2, Minus, PanelRight, PanelRightClose, Paperclip, Plus, RotateCcw, Sparkles, Square, X } from '@tuturuuu/icons/lucide';
import { useNavigate } from '@tanstack/react-router';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { cn } from '@tuturuuu/utils/format';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { asSent, writtenIn } from '../../chat-asks/words';
import { addToDraft, closeBubble, endAdding, openAdding, openSmall, setBubbleDraft, setBubbleFiles, setBubbleTags, useBubble, useQuestionBox } from '../bubble';
import { showModel } from '../chat-actions';
import { hasPointer, useKeyboardAfterLayers, writeHere } from '../chat-keyboard';
import { type AddProblem, type ChatFile, isReading, takesFiles, useReading } from '../chat-files';
import { useGraphFull } from '../graph-ask';
import { useI18n } from '../i18n';
import { enlarge, keepInside, useLargeChat, usePlace, useSmallAfterMove } from '../large-chat';
import { type BoxTag, tagsEnded, toldTags, usedTags, withoutTag } from '../lib/box-tags';
import { newChatKeys } from '../lib/new-chat';
import { type Dropped, droppedItems } from '../lib/dropped-items';
import { toldBy, useGoes } from '../lib/files-go';
import { useWindowModel } from '../lib/window-model';
import { useWindowSize } from '../lib/window-size';
import { useSettingsNavigation } from '../settings-navigation';
import { useClosed } from '../web-state';
import { giveBack, setQuote, showChat, useAddingScope, useKeptModel, useWindowChat, WINDOW, type WindowItem } from '../window-chat';
import { AddingIntro } from './adding-chat';
import { usePickSource, useTakeDropped } from './source-intake';
import { ChatLimits, EarlierChats } from './chat-earlier';
import { ChatInput } from './chat-input';
import { ChatModel } from './chat-model';
import { lift, useSmoothHeight } from './chat-motion';
import { WindowHandles } from './chat-window-handles';
import { AboutIntro, TagRow, tagProblem, tagsReady, useShownTags } from './chat-tags';
import { ChatWindowLog } from './chat-window-log';
import { EmptyConversation } from './conversation-empty';
import { TypingDots } from './conversation-pending';
import { useConversationPreferences } from './conversation-preferences';
import { ComposerContext } from './conversation-quote';
import { excerpt, QUESTION_LIMIT, questionRoom, splitQuestion, tooMany, TURN_LIMIT } from './conversation-text';
import { preloadMarkdown } from './markdown';
import { FilesRow } from './files/chat-file';
import { FolderQuestion } from './folder-question';
import { ModelChoices } from './model-choices';
import { WebKept, WebSwitch } from './web-switch';
import { PageChip, usePageInUse } from './page-chip';
import { ReadingBar } from './reading-bar';
import { shortcutText } from './shortcuts-section';
import './chat.css';
import './conversation.css';
import './chat-window.css';
import './chat-large.css';
import './chat-spot.css';

/** The most a note takes; a question has a shorter limit of its own. */
const MOST = 20_000;
/** From here on the earlier chats stand beside the large one. */
const SIDE = 1024;

/** One box on every page: questions are answered from everything Lumen knows, the rest is saved where it belongs. */
export function CaptureBubble() {
  const { t } = useI18n();
  const { open, draft, files: added, tags: chosen, forChat, large, adding, asked: times } = useBubble();
  const [over, setOver] = useState(false);
  /** Folders and zips that wait for a yes. */
  const [held, setHeld] = useState<Dropped>();
  const [unseen, setUnseen] = useState(false);
  const [focused, setFocused] = useState(false);
  const [listed, setListed] = useState(false);
  const box = useQuestionBox();
  const input = useRef<HTMLTextAreaElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const section = useRef<HTMLElement>(null);
  const lister = useRef<HTMLButtonElement>(null);
  const id = useId();
  const settings = useSettingsNavigation();
  const navigate = useNavigate();
  const { pick: pickSource, busy: choosing, typing } = usePickSource();
  const take = useTakeDropped();
  // Without a chooser on this computer, Sources takes the path of a folder instead.
  useEffect(() => { if (typing) void navigate({ to: '/explorer/sources' }); }, [typing, navigate]);
  const target = useWindowModel(useKeptModel());
  const closed = useClosed();
  const { current } = target;
  const needsModel = current.state === 'none' || current.state === 'unavailable';
  const answers = current.state === 'ready' ? { provider: current.provider, model: current.model } : { model: '' };
  const page = usePageInUse();
  // What is added goes where the chat says, whatever page is behind it.
  // The same with a chat about something. A name in the text only adds to the page.
  const tags = usedTags(draft, chosen);
  const about = tags.some(({ label }) => label === undefined);
  const behind = adding || about ? undefined : page;
  const chat = useWindowChat(current);
  const { busy, items, detail, earlier, quote, session } = chat;
  // A new title for this chat, asked for in any list, goes to the model that stands above it, or to none.
  const above = target.model ? target.provider?.id : undefined;
  useEffect(() => open && chat.thread && above ? showModel(chat.thread, { provider: above, model: target.model }) : undefined, [open, chat.thread, above, target.model]);
  // An answer that comes while the window is closed is not read yet.
  useEffect(() => { session?.setBehind(!open); return () => session?.setBehind(false); }, [session, open]);
  // Closed before anything was sent, it is the usual window again.
  useEffect(() => { if (!open && adding && !items.length) endAdding(); }, [open, adding, items.length]);
  // It was asked beside the chat that was open then.
  useEffect(() => { setHeld(undefined); }, [chat.visit]);
  const scope = detail?.thread.scope;
  const willRead = useAddingScope(adding);
  // Before its first question a chat for one dataset is about that dataset already.
  const shown = useShownTags(tags, scope ?? willRead, added.length, answers.provider && { provider: answers.provider.id, model: answers.model });
  const planTarget = useMemo(() => current.state === 'ready' && scope ? { provider: current.provider.id, model: current.model, scope } : undefined,
    [current.state === 'ready' ? `${current.provider.id}\n${current.model}` : '', scope]);
  // A map that fills the window keeps the chat in front of it.
  const mapFull = useGraphFull();
  const frame = useWindowSize(mapFull);
  const layer = mapFull ? 'z-[46]' : 'z-40';
  const { docked, phone, canDock, width, height } = frame.size;
  const { animations, textSize } = useConversationPreferences();
  useSmoothHeight(section, open && !large && !docked && !height, busy);
  const beside = Boolean(large) && frame.viewport.width >= SIDE;
  const list = Boolean(large) && listed && !beside;
  const view = useLargeChat(section, large, () => {
    if (!list) return false;
    setListed(false);
    lister.current?.focus();
    return true;
  });
  // On a phone the list lies over the conversation and the box.
  useLayoutEffect(() => {
    if (!list) return;
    const covered = [...section.current?.children ?? []].filter((part) => !part.matches('.chat-window-head, .chat-large-side'));
    for (const part of covered) part.setAttribute('inert', '');
    return () => { for (const part of covered) part.removeAttribute('inert'); };
  }, [list]);
  /** At once, so the box can have the keyboard right after. */
  const closeList = () => flushSync(() => setListed(false));
  useSmallAfterMove(usePlace(), large);

  /** The keyboard goes where the next words are written, behind the ones already there. */
  const toInput = () => writeHere(input.current);
  // What was opened beside the small window leaves the keyboard on the page.
  useKeyboardAfterLayers(input, (now) => Boolean(large) || Boolean(section.current?.contains(now)));
  useLayoutEffect(() => {
    if (!open) return;
    // On a touch screen only a press on the question box of Home brings the keyboard up.
    if (large !== 'box' && !hasPointer() && document.activeElement !== input.current) section.current?.focus();
    else toInput();
    setListed(false);
  }, [open, large, times]);
  useEffect(() => {
    if (!open) return;
    setUnseen(false);
    setFocused(false);
    void preloadMarkdown();
  }, [open]);
  // An open record makes room for a window that is docked beside it.
  const dock = open && docked && !phone && !large ? width : 0;
  useLayoutEffect(() => {
    if (!dock) return;
    document.documentElement.style.setProperty('--chat-dock', `${dock}px`);
    return () => { document.documentElement.style.removeProperty('--chat-dock'); };
  }, [dock]);
  const working = useRef(busy);
  useEffect(() => {
    if (working.current && !busy && !open) setUnseen(true);
    working.current = busy;
  }, [busy, open]);

  /** The page's own question box leads to the same chat, with its draft, so the round button only stands beside it when it has news. */
  const spare = Boolean(box) && !busy && !unseen;
  const minimize = () => { closeBubble(); requestAnimationFrame(() => (spare ? box : button.current)?.focus({ preventScroll: true })); };
  const write = (text: string) => { setBubbleDraft(text); input.current?.focus(); };
  /** Typed words keep their place; a long draft shortens the quote. */
  const reply = (words: string) => { setQuote(excerpt(words, Math.max(1, QUESTION_LIMIT - 4 - draft.length))); input.current?.focus(); };
  const cancelReply = () => { setQuote(); input.current?.focus(); };
  /** A question goes back into the box with what it replied to and its files. */
  const again = (question: string, sent?: ChatFile[], about?: BoxTag[]) => {
    const { quote: replied, text } = splitQuestion(question);
    if (replied) setQuote(replied);
    setBubbleDraft([draft.trimEnd(), text].filter(Boolean).join('\n'));
    if (text) addToDraft(text, true);
    if (sent || about) giveBack({ text: '', files: sent, tags: about });
  };
  /** The question goes back into the box, so after choosing only sending is left. It is never sent by itself. */
  const chooseModel = (item: WindowItem) => {
    chat.discard(item);
    again(writtenIn(asSent({ question: item.text, answers: item.answers })), item.files, item.tags);
    settings.open('models', 'ask');
  };
  /** An earlier chat has to be in sight before anything is sent to it. */
  const full = (chat.turns?.length ?? 0) >= TURN_LIMIT && !busy;
  const ready = !busy && !full && !(earlier && !detail);
  /** Without words files are only saved, which no limit of this chat stops. */
  const blocked = Boolean(draft.trim()) && !takesFiles(earlier ? detail?.thread.scope : undefined);
  const reading = useReading(WINDOW);
  const goes = useGoes(added, answers.provider?.id, answers.model || undefined);
  /** Words with files or a tag are always a question, and so is a reply. */
  const room = quote || added.length || tags.length ? questionRoom(quote) : MOST;
  /** Files without words are only saved, which the tags wait for. */
  const tagged = !draft.trim() || tagsReady(shown);
  const writeWith = (text: string, next: ChatFile[]) => { setBubbleDraft(text); setBubbleFiles(next); };
  const sendable = ready && !tooMany(draft, room) && Boolean(draft.trim() || added.length) && !(added.length && blocked) && !reading && goes.ready && tagged;
  const tell = ({ key, name }: AddProblem) => { toast.error(t(key, { name })); };
  const hold = (more: Dropped) => setHeld((now) => now ? { paths: [...now.paths, ...more.paths], groups: [...now.groups, ...more.groups] } : more);
  const attach = (list: File[] | Promise<File[]>) => {
    void chat.attach(list, tell, hold);
    if (hasPointer()) input.current?.focus();
  };
  const pick = (next: string) => { showChat(next); closeList(); if (hasPointer()) input.current?.focus(); else section.current?.focus(); };
  const start = () => { chat.clear(); closeList(); if (hasPointer()) toInput(); else section.current?.focus(); };
  /** The model is still reading, so what is written now belongs to the question. */
  const adds = busy && !quote && !added.length && !reading && tagsReady(shown) && chat.takes(draft, tags, { provider: answers.provider?.id, model: answers.model });
  const told = () => toldTags(tags, shown, scope ?? willRead);
  const submit = () => {
    const text = draft.trim();
    if (adds) {
      if (chat.add(text, told())) { setBubbleDraft(''); setBubbleTags([]); }
      if (hasPointer()) input.current?.focus();
      return;
    }
    if (!sendable || isReading(WINDOW)) return;
    setBubbleDraft('');
    setBubbleFiles([]);
    if (text) setBubbleTags([]);
    lift();
    chat.submit(text, behind?.removed ? undefined : behind?.page, added, toldBy(goes.goes, added), { tags: text ? told() : [], question: forChat });
    // The pressed button gives way to Stop.
    if (hasPointer()) input.current?.focus();
  };
  /** `/new`: another chat, and with words behind it they are its first question. What waits beside them goes along. */
  const startWith = (words: string) => {
    // The new chat reads everything and can have another model than the header and the line above Send name. Then the person looks first.
    const changed = !target.stays || Boolean(adding?.dataset) || Boolean(earlier && !scope) || Boolean(scope && scope.kind !== 'all');
    const goesNow = Boolean(words) && !changed && !tooMany(words, questionRoom()) && !reading && goes.ready && (!tags.length || tagged);
    setBubbleDraft('');
    if (goesNow) { setBubbleFiles([]); setBubbleTags([]); }
    start();
    if (goesNow) { lift(); chat.submit(words, behind?.removed ? undefined : behind?.page, added, toldBy(goes.goes, added), { tags: told(), question: true }); }
    else if (words) {
      addToDraft(words, forChat);
      if (changed) toast.info(t('command.check'));
    }
  };
  const connect = (paths: string[]) => void take(Promise.resolve({ paths, groups: [] }), (_, sources) => chat.connected(sources));
  const drop = {
    onDragOver: (event: React.DragEvent) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setOver(true); } },
    onDragLeave: () => setOver(false),
    onDrop: (event: React.DragEvent) => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      event.stopPropagation();
      setOver(false);
      void chat.drop(droppedItems(event.dataTransfer), connect, tell, hold);
      if (hasPointer()) input.current?.focus();
    },
  };

  if (!open) {
    const label = [t('bubble.open'), busy ? t('chat.answering') : unseen ? t('conversation.replyReady') : ''].filter(Boolean).join(' · ');
    // Never from under somebody's focus or a file on its way to it.
    const hidden = spare && !focused && !over;
    return (
      <button ref={button} type="button" data-stays="" {...drop} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onClick={() => openSmall()} aria-label={label} title={label} aria-expanded={false} data-floating={mapFull || undefined}
        className={`chat-button fixed right-4 bottom-4 ${layer} grid size-12 place-content-center rounded-full bg-primary text-primary-foreground shadow-lg transition-[scale,opacity,visibility] hover:scale-105 motion-reduce:transition-none ${over ? 'scale-110' : ''} ${hidden ? 'invisible opacity-0' : ''}`}>
        <span className="chat-button-row">{busy ? <TypingDots /> : <Sparkles aria-hidden="true" className="size-5 shrink-0" />}<span aria-hidden="true" className="chat-button-label">{t('bubble.open')}</span></span>
        {unseen && <span aria-hidden="true" className="absolute top-0 right-0 size-3 rounded-full border-2 border-background bg-info" />}
      </button>
    );
  }
  const stop = t('bubble.stop');
  const formId = `${id}-send`;
  const choose = earlier ? chat.choose : target.choose;
  const tool = { type: 'button', size: 'icon', variant: 'ghost', className: 'size-8' } as const;
  const toPage = () => { closeBubble(); chat.openFull(); };
  const asked = Boolean(chat.thread) && items.some((item) => item.asked);
  return (<>
    {large && <div className="chat-large-behind" aria-hidden="true" onClick={view.leave} />}
    <section ref={section} aria-label={t('bubble.open')} {...drop} data-over={over || undefined} data-working={busy || undefined} data-chat-motion={animations ? 'on' : 'off'}
      tabIndex={-1} {...(large ? { role: 'dialog', 'aria-modal': true, 'data-chat-text': textSize, 'data-side': beside || undefined } : {})}
      onKeyDown={(event) => {
        // Menus report here too, although they sit elsewhere on the page, and Escape also ends the composing of a letter.
        if (event.defaultPrevented || event.nativeEvent.isComposing || !event.currentTarget.contains(event.target as Node)) return;
        if (large) keepInside(event, event.currentTarget);
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        if (large) view.escape();
        else minimize();
      }}
      data-stays="" data-docked={(docked && !large) || undefined} style={phone || large ? undefined : { width, height }}
      className={large ? 'chat-large chat-surface data-over:border-ring' : cn('chat-window chat-surface flex flex-col bg-popover text-popover-foreground text-sm data-over:border-ring',
        docked ? 'relative z-10 h-full shrink-0 border-l' : ['fixed right-4 bottom-4 rounded-2xl border shadow-xl', layer],
        phone ? 'inset-x-2 bottom-2 max-h-[min(38rem,calc(100dvh-4rem))]' : !docked && !height && 'max-h-[min(38rem,calc(100dvh-4rem))]')}>
      {!phone && !large && <WindowHandles {...frame} />}
      <header className="chat-window-head">
        {large && !beside && <Button ref={lister} {...tool} aria-expanded={list} aria-controls={list ? `${id}-earlier` : undefined} aria-label={t('large.earlier')} title={t('large.earlier')} onClick={() => setListed(!list)}><MessagesSquare aria-hidden="true" /></Button>}
        <h2 className={beside ? 'chat-large-title' : 'sr-only'} title={detail?.thread.title || undefined}>{large ? detail?.thread.title || t('bubble.new') : t('bubble.title')}</h2>
        {target.provider && target.providers.includes(target.provider) ? <><ChatModel id={`${id}-model`} provider={target.provider} model={target.model} disabled={busy} onChoose={choose} /><WebSwitch provider={target.provider} model={target.model} scope={scope ?? willRead} disabled={busy} /></>
          : <p className="mr-auto min-w-0 truncate pl-2 text-muted-foreground">{needsModel && t('bubble.noModel')}</p>}
        {(items.length > 0 || earlier) && !beside && <Button {...tool} disabled={busy && !large} aria-label={t('bubble.new')} title={`${t('bubble.new')} (${shortcutText(newChatKeys().keys)})`} aria-keyshortcuts={newChatKeys().aria} onClick={start}><Plus aria-hidden="true" /></Button>}
        {large && asked && !phone && <Button {...tool} aria-label={t('bubble.full')} title={t('bubble.full')} onClick={toPage}><ArrowUpRight aria-hidden="true" /></Button>}
        {canDock && !large && <Button {...tool} aria-pressed={docked} aria-label={t('conversation.window.dock')} title={t(docked ? 'conversation.window.undock' : 'conversation.window.dock')}
          onClick={() => frame.resize({ docked: !docked })}>{docked ? <PanelRightClose aria-hidden="true" /> : <PanelRight aria-hidden="true" />}</Button>}
        <Button key="size" {...tool} aria-label={t(large ? 'large.small' : 'large.open')} title={t(large ? 'large.small' : 'large.open')} onClick={large ? view.shrink : enlarge}>{large ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}</Button>
        <Button key="close" {...tool} aria-label={t(large ? 'large.close' : 'bubble.close')} title={t(large ? 'large.close' : 'bubble.close')} onClick={large ? view.close : minimize}>{large ? <X aria-hidden="true" /> : <Minus aria-hidden="true" />}</Button>
      </header>
      {(beside || list) && <EarlierChats id={`${id}-earlier`} thread={chat.thread} onNew={start} onFull={phone && asked ? toPage : undefined} onPick={pick} />}
      {needsModel && <ModelChoices providers={target.providers} gone={current.state === 'unavailable' ? current.name : undefined} onSetup={() => settings.open('models', 'ask')}
        onChoose={(provider, model) => { void choose(provider, model); input.current?.focus(); }} />}
      <ChatWindowLog key={chat.visit ?? 0} chat={chat} scope={scope ?? willRead} to={{ provider: answers.provider?.id, model: answers.model }} large={Boolean(large)} needsModel={needsModel} onSetup={chooseModel}
        onEdit={(text, files, about) => { again(text, files, about); input.current?.focus(); }} onReply={reply} onPick={pick} onDraft={(text) => { setBubbleTags(tags); write([draft.trimEnd(), text].filter(Boolean).join('\n')); }} planTarget={planTarget}
        dropping={over && <p className="text-center font-medium">{t('bubble.drop')}</p>}
        empty={earlier && !detail ? <div className="justify-self-center" role={chat.error ? 'alert' : 'status'}>
          {chat.error ? <><p>{chat.error}</p><Button type="button" size="sm" variant="outline" className="mt-2" onClick={chat.reload}><RotateCcw aria-hidden="true" />{t('conversation.retry')}</Button></>
            : <><TypingDots /><span className="sr-only">{t('app.loading')}</span></>}
        </div> : adding ? <AddingIntro dataset={adding.dataset} choosing={choosing} onFiles={() => files.current?.click()} onFolder={() => pickSource('folder', (_, sources) => chat.connected(sources))}
          onEverything={() => openAdding()} /> : about ? <AboutIntro shown={shown} blocked={Boolean(tagProblem(shown))} />
          : <EmptyConversation scope={detail?.thread.scope ?? { kind: 'all' }} linked={detail?.thread.linked} answers={answers} oneLine={!large} onChoose={write} onAdd={() => files.current?.click()} />} />
      {full && <div role="alert" className="chat-limits"><p><span>{t('conversation.full')}</span></p><Button type="button" size="sm" variant="outline" onClick={start}>{t('bubble.new')}</Button></div>}
      <ChatLimits detail={earlier ? detail : undefined} answers={answers} />
      {held && <FolderQuestion sources={held} onYes={() => { setHeld(undefined); void chat.takeIn(held, connect, tell); toInput(); }} onNo={() => { setHeld(undefined); toInput(); }} />}
      <ReadingBar compact />
      <TagRow shown={shown} ended={tagsEnded(detail?.turns ?? [], shown)} onNew={start} onRemove={(tag) => { const left = withoutTag(draft, chosen, tag); setBubbleDraft(left.text); setBubbleTags(left.tags); input.current?.focus(); }} />
      {added.length || reading ? <FilesRow files={added} reading={reading} provider={answers.provider} model={answers.model || undefined} blocked={blocked} onRemove={(file) => { setBubbleFiles(added.filter((item) => item !== file)); input.current?.focus(); }}
        back={{ draft, room: added.length > 1 || quote ? questionRoom(quote) : MOST, write: (text, next) => { writeWith(text, next); input.current?.focus(); } }} />
        : <PageChip shown={behind} />}
      <WebKept provider={answers.provider?.id} />
      <div className="chat-window-write">
        {quote && <ComposerContext label={t('conversation.replyingTo')} text={quote} clearLabel={t('conversation.cancelReply')} onClear={cancelReply} />}
        <Button type="button" size="icon" variant="ghost" className="size-9 shrink-0" aria-label={t('bubble.attach')} title={t('bubble.attach')} onClick={() => files.current?.click()}><Paperclip aria-hidden="true" /></Button>
        <input ref={files} type="file" multiple hidden onChange={(event) => { attach([...event.target.files ?? []]); event.target.value = ''; }} />
        <ChatInput ref={input} formId={formId} value={draft} room={room} files={added} tags={chosen} onTags={setBubbleTags} scope={scope ?? willRead} chat={chat.thread} onWrite={writeWith} followUp={false} label={t('bubble.placeholder')} onChange={setBubbleDraft} onFiles={attach} onSend={submit} onNew={startWith} onEscape={quote ? cancelReply : undefined} />
        {adds && <Button key="add" type="submit" form={formId} size="icon" variant="secondary" className="size-9 shrink-0" aria-label={t('conversation.addMore')} title={t('conversation.addMore')}><ArrowUp aria-hidden="true" /></Button>}
        {chat.stoppable ? <Button key="stop" type="button" size="icon" className="chat-submit size-9 shrink-0" aria-label={stop} title={stop} onClick={() => { input.current?.focus(); chat.stop(); }}><Square aria-hidden="true" className="fill-current" /></Button>
          : <Button key="send" type="submit" form={formId} size="icon" className="chat-submit size-9 shrink-0" disabled={!sendable || closed(answers.provider?.id)} aria-label={t('bubble.send')} title={t('bubble.send')}><ArrowUp aria-hidden="true" /></Button>}
      </div>
    </section>
  </>);
}
