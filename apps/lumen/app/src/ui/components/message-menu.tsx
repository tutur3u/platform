import { Copy, Eye, MessageSquarePlus, Reply, TextQuote } from '@tuturuuu/icons/lucide';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ChatTurn } from '../../chat/types';
import { useI18n } from '../i18n';
import { copyText } from '../lib/clipboard';
import { partOf } from './answer-bubbles';
import type { TurnActions } from './chat-answer';
import { selectedIn } from './chat-quote';
import { excerpt, splitQuestion } from './conversation-text';
import './message-menu.css';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './single-line-menu';

interface Target {
  /** The message, or its files where it has no words. */
  bubble: HTMLElement;
  /** What shows its files. A file that is gone has none. */
  files: HTMLElement[];
  /** The words selected in it. */
  selected: string;
  /** For an answer still being written: those stored by then. Tried again, an answer keeps its id and gets another time. */
  before?: ReadonlySet<string>;
  /** Opened with the keyboard, which goes back to the message. */
  keys: boolean;
  left: number;
  top: number;
}

/** Anything in a message that has a menu of the browser's own. */
const OWN_MENU = 'a[href], input, textarea, img, video, audio, iframe';
const MINE = 'chat-bubble-mine';
/** Longer than a tap, and shorter than it takes a phone to select the word. */
const LONG = 400;
/** A message with its buttons: one's own, or an answer. */
const SIDE = '.chat-mine, .chat-theirs';
/** Beside the bubble, with one button for each file that can be shown. */
const FILES = '.chat-files-sent';

/**
 * One menu for all messages of a thread, by right-click or keyboard. The up arrow leads from the empty question box to
 * the last message in sight, as Tab does from above. The arrow keys go on from there, down from the last message back
 * to the box, and Enter opens the menu. It stands in the box that also holds the scrolling thread.
 */
export function MessageMenu({ turns, shown, actions }: { turns: readonly ChatTurn[]; /** There is a message to go to. */ shown: boolean; actions: TurnActions }) {
  const { t } = useI18n();
  const mark = useRef<HTMLSpanElement>(null);
  const next = useRef<() => void>(undefined);
  const [target, setTarget] = useState<Target>();
  const [open, setOpen] = useState(false);
  /** The message the arrow keys go on from. */
  const here = useRef<HTMLElement>(undefined);
  /** The same while it has the keyboard. */
  const held = useRef<HTMLElement>(undefined);

  /** The stored turn is looked up when it is needed: it can be gone by then. */
  const turnOf = (bubble: Element) => {
    const id = bubble.isConnected && bubble.closest('[data-chat-turn]')?.getAttribute('data-chat-turn');
    return id ? turns.find((turn) => turn.id === id) : undefined;
  };
  const textOf = (bubble: HTMLElement) => {
    if (bubble.matches(FILES)) return '';
    const turn = turnOf(bubble);
    if (turn) return said(turn, bubble);
    return bubble.isConnected ? wordsIn(bubble) : '';
  };
  const storedBy = (bubble: Element) => bubble.closest('.chat-turn-pending') ? new Set(turns.map(versionOf)) : undefined;
  /** An answer that was finished while the menu was open is the first new one stored. Any other message that is gone stays gone. */
  const nowOf = ({ bubble, before }: Target) => {
    if (bubble.isConnected || !before) return textOf(bubble);
    const turn = turns.find((turn) => !before.has(versionOf(turn)));
    return turn ? said(turn, bubble) : '';
  };
  const told = (copied: boolean) => copied
    ? toast.success(t('markdown.copied'), { position: 'top-center' })
    : toast.error(t('error.clipboard'), { position: 'top-center' });
  const copy = (text: string) => { if (text) void copyText(text).then((copied) => told(copied)); };

  const take = (bubble: HTMLElement) => {
    here.current = held.current = bubble;
    focusMessage(bubble, t(bubble.classList.contains(MINE) ? 'message.mine' : 'message.theirs'), () => { if (held.current === bubble) held.current = undefined; });
  };
  // A finished answer takes the place of the one that was being written, and the keyboard goes along.
  useLayoutEffect(() => {
    const lost = held.current;
    if (!lost || lost.isConnected) return;
    held.current = undefined;
    const to = instead(mark.current, lost);
    if (to && (!document.activeElement || document.activeElement === document.body)) take(to);
  });

  const latest = useRef({ take, textOf, storedBy, told, hold: actions.hold });
  latest.current = { take, textOf, storedBy, told, hold: actions.hold };

  useEffect(() => {
    const stage = mark.current?.parentElement;
    const view = stage?.querySelector<HTMLElement>('[data-chat-viewport]');
    if (!stage || !view || !shown) return;
    /** What was selected when the pointer went down. Absent for the keyboard. */
    let pressed: { selected: string; touch: boolean } | undefined;

    const show = (bubble: HTMLElement, selected: string, files: HTMLElement[], at?: { x: number; y: number }) => {
      const box = stage.getBoundingClientRect();
      const own = bubble.getBoundingClientRect();
      const { bottom } = view.getBoundingClientRect();
      const { x, y } = at ?? { x: own.left + 12, y: Math.min(own.bottom, bottom - 12) };
      here.current = bubble;
      setTarget({ bubble, selected, files, before: latest.current.storedBy(bubble), keys: !at, left: x - box.left, top: y - box.top });
      setOpen(true);
    };
    const go = (bubble: HTMLElement) => {
      const before = view.scrollTop;
      latest.current.take(bubble);
      bubble.scrollIntoView({ block: 'nearest' });
      if (view.scrollTop < before) latest.current.hold();
    };

    /** The question box stands below the thread, and a card in a message can have a field of its own. */
    const field = () => [...stage.parentElement?.querySelectorAll<HTMLTextAreaElement>('form textarea') ?? []].at(-1);

    const listening = new AbortController();
    const { signal } = listening;
    view.addEventListener('pointerdown', (event) => {
      pressed = { selected: selectedIn(bubbleAt(event.target)), touch: event.pointerType === 'touch' };
    }, { signal, capture: true });
    // Without a pointer to rest on a message, a tap or a long touch shows its buttons, until another one is touched.
    let long: ReturnType<typeof setTimeout> | undefined;
    const touch = (target: EventTarget | null) => {
      const side = target instanceof Element ? target.closest(SIDE) : null;
      for (const other of view.querySelectorAll('[data-touched]')) if (other !== side) other.removeAttribute('data-touched');
      side?.setAttribute('data-touched', '');
    };
    const lift = () => clearTimeout(long);
    view.addEventListener('pointerdown', (event) => {
      lift();
      if (event.pointerType === 'touch') long = setTimeout(touch, LONG, event.target);
      else touch(null);
    }, { signal });
    for (const name of ['pointerup', 'pointercancel']) view.addEventListener(name, lift, { signal });
    view.addEventListener('click', (event) => { if (pressed?.touch) touch(event.target); }, { signal });
    signal.addEventListener('abort', lift);
    view.addEventListener('contextmenu', (event) => {
      const element = event.target as Element;
      const list = element.closest<HTMLElement>(FILES);
      const bubble = list ? list.parentElement?.querySelector<HTMLElement>('.chat-bubble') ?? list : bubbleAt(element);
      // Touching a message for long selects its words, and shows its buttons.
      if (!bubble || pressed?.touch || (!list && element.closest(OWN_MENU))) return;
      const file = list && element.closest<HTMLElement>('button');
      const files = list ? file ? [file] : [] : filesOf(bubble);
      if (!files.length && !latest.current.textOf(bubble)) return;
      event.preventDefault();
      let selected = list ? '' : selectedIn(bubble);
      // A Mac selects the word under the pointer by itself. Only what somebody selected before counts.
      if (pressed && selected && selected !== pressed.selected) {
        window.getSelection()?.removeAllRanges();
        selected = '';
      }
      show(bubble, selected, files, pressed && { x: event.clientX, y: event.clientY });
    }, { signal });
    view.addEventListener('keydown', (event) => {
      pressed = undefined;
      const bubble = event.target as HTMLElement;
      if (bubble !== here.current || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        if (latest.current.textOf(bubble)) show(bubble, selectedIn(bubble), filesOf(bubble));
        return;
      }
      const up = event.key === 'ArrowUp';
      if (!up && event.key !== 'ArrowDown') return;
      const all = bubblesOf(view);
      const seen = inSight(view, all);
      if (seen.includes(bubble)) {
        // A message longer than the window is read to its edge first.
        const own = bubble.getBoundingClientRect();
        const box = view.getBoundingClientRect();
        if (up ? own.top < box.top - 1 : own.bottom > box.bottom + 1) return;
      }
      const to = seen.includes(bubble) ? all[all.indexOf(bubble) + (up ? -1 : 1)] : up ? seen.at(-1) : seen[0];
      if (!to && !up) {
        event.preventDefault();
        return field()?.focus();
      }
      // Above the first message the thread scrolls to its very edge.
      if (!to) return;
      event.preventDefault();
      go(to);
    }, { signal, capture: true });
    stage.parentElement?.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowUp' || event.target !== field() || field()?.value || event.isComposing || event.defaultPrevented
        || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const to = inSight(view, bubblesOf(view)).at(-1);
      if (!to) return;
      event.preventDefault();
      go(to);
    }, { signal });
    view.addEventListener('focus', () => {
      if (!view.matches(':focus-visible')) return;
      const seen = inSight(view, bubblesOf(view));
      const to = here.current && seen.includes(here.current) ? here.current : seen.at(-1);
      if (to) go(to);
    }, { signal });
    // From a message, Shift and Tab leave the thread instead of coming back to the same message.
    view.addEventListener('focusin', (event) => { if (event.target !== view) view.tabIndex = -1; }, { signal });
    view.addEventListener('focusout', () => { view.tabIndex = 0; }, { signal });
    document.addEventListener('copy', (event) => {
      if (!here.current || document.activeElement !== here.current || window.getSelection()?.toString()) return;
      const text = latest.current.textOf(here.current);
      if (!text || !event.clipboardData) return;
      event.preventDefault();
      event.clipboardData.setData('text/plain', text);
      latest.current.told(true);
    }, { signal });
    view.tabIndex = 0;
    return () => { listening.abort(); view.removeAttribute('tabindex'); };
  }, [shown]);

  useEffect(() => {
    const view = mark.current?.parentElement?.querySelector('[data-chat-viewport]');
    if (!view || !shown) return;
    const named = { role: 'group', 'aria-label': t('message.all'), 'aria-description': t('message.keys') };
    for (const [name, value] of Object.entries(named)) view.setAttribute(name, value);
    return () => { for (const name of Object.keys(named)) view.removeAttribute(name); };
  }, [shown, t]);

  // Its buttons stay in sight while its menu is open.
  const at = open ? target?.bubble : undefined;
  useLayoutEffect(() => {
    at?.setAttribute('data-menu-open', '');
    return () => at?.removeAttribute('data-menu-open');
  }, [at]);

  const words = target ? nowOf(target) : '';
  const stored = words && turnOf(target!.bubble);
  // A menu for a message that is gone has nothing left to offer.
  useLayoutEffect(() => {
    if (open && target && !nowOf(target) && !target.files.some((file) => file.isConnected)) setOpen(false);
  });
  const reply = (quote: string) => {
    // The box takes the keyboard once the menu has let go of it.
    next.current = () => { if (target && turnOf(target.bubble) && quote) actions.reply?.(quote); };
  };
  return (
    <>
      <span ref={mark} hidden />
      {/* It stays between two uses: only then it knows by the first key that the keyboard is used, and starts at its first entry. */}
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>
          <button type="button" tabIndex={-1} aria-hidden={!open} aria-label={t('message.menu')} className="message-menu-at" style={target && { left: target.left, top: target.top }} />
        </DropdownMenuTrigger>
        {target && (
          <DropdownMenuContent align="start" collisionPadding={12} onCloseAutoFocus={(event) => {
            event.preventDefault();
            const run = next.current;
            next.current = undefined;
            if (run) run();
            else if (target.keys) {
              const to = target.bubble.isConnected ? target.bubble : instead(mark.current, target.bubble);
              if (to) take(to);
            }
            // The selected words do not stay in memory.
            setTarget((now) => now === target ? undefined : now);
          }}>
            {stored && actions.reply && <DropdownMenuItem onSelect={() => reply(excerpt(textOf(target.bubble)))}><Reply aria-hidden="true" />{t('conversation.reply')}</DropdownMenuItem>}
            {stored && actions.reply && target.selected && <DropdownMenuItem onSelect={() => reply(excerpt(target.selected))}><TextQuote aria-hidden="true" />{t('message.quoteSelected')}</DropdownMenuItem>}
            {words && <DropdownMenuItem onSelect={() => copy(nowOf(target))}><Copy aria-hidden="true" />{t('conversation.copy')}</DropdownMenuItem>}
            {target.selected && <DropdownMenuItem onSelect={() => { if (nowOf(target)) copy(target.selected); }}><Copy aria-hidden="true" />{t('message.copySelected')}</DropdownMenuItem>}
            {stored && actions.startFrom && <DropdownMenuItem onSelect={() => { next.current = () => { 
              const turn = turnOf(target.bubble);
              // One bubble of several is what the next question is about.
              if (turn) actions.startFrom!(turn, target.bubble.hasAttribute('data-part') ? excerpt(textOf(target.bubble)) : undefined);
            }; }}><MessageSquarePlus aria-hidden="true" />{t('message.startFrom')}</DropdownMenuItem>}
            {target.files.map((file, index) => file.isConnected && (
              // It opens as if it had been pressed, once the menu has let go of the keyboard, which comes back to it afterwards.
              <DropdownMenuItem key={index} onSelect={() => { next.current = () => { file.focus({ preventScroll: true }); file.click(); }; }}><Eye aria-hidden="true" />{file.getAttribute('aria-label')}</DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        )}
      </DropdownMenu>
    </>
  );
}

/** Only the message the keyboard is at can be reached, so a click in a message changes nothing. */
function focusMessage(bubble: HTMLElement, label: string, left: () => void) {
  const marks = { tabindex: '-1', role: 'group', 'aria-label': label };
  for (const [name, value] of Object.entries(marks)) bubble.setAttribute(name, value);
  bubble.addEventListener('blur', () => {
    for (const name of Object.keys(marks)) bubble.removeAttribute(name);
    // Some browsers say so for a message that is just being taken away as well.
    queueMicrotask(() => { if (bubble.isConnected) left(); });
  }, { once: true });
  bubble.focus({ preventScroll: true });
}

/** What stands in the place of a message that was drawn anew. Only the latest question and answer ever are. */
function instead(mark: Element | null, lost: HTMLElement) {
  const view = mark?.parentElement?.querySelector('[data-chat-viewport]');
  const last = view ? bubblesOf(view).filter((bubble) => bubble.classList.contains(MINE) === lost.classList.contains(MINE)).at(-1) : undefined;
  const part = lost.getAttribute('data-part');
  return (part !== null && last?.closest('.chat-parts')?.querySelector<HTMLElement>(`[data-part="${part}"]`)) || last;
}

const versionOf = ({ id, createdAt }: ChatTurn) => `${id} ${createdAt}`;
const said = (turn: ChatTurn, bubble: Element) => bubble.classList.contains(MINE) ? splitQuestion(turn.question).text : partOf(turn.answer, bubble);
const bubbleAt = (target: EventTarget | null) => target instanceof Element ? target.closest<HTMLElement>('.chat-bubble') : null;
const filesOf = (bubble: Element) => [...bubble.closest('.chat-mine-stack')?.querySelectorAll<HTMLElement>(`${FILES} button`) ?? []];
const bubblesOf = (view: Element) => [...view.querySelectorAll<HTMLElement>('.chat-bubble')].filter((bubble) => wordsIn(bubble));
/** Without the button that unfolds a long message. */
const wordsIn = (bubble: HTMLElement) => (bubble.querySelector<HTMLElement>('.lumen-markdown') ?? bubble).textContent?.trim() ?? '';

function inSight(view: Element, bubbles: HTMLElement[]) {
  const box = view.getBoundingClientRect();
  return bubbles.filter((bubble) => {
    const { top, bottom } = bubble.getBoundingClientRect();
    return bottom > box.top + 8 && top < box.bottom - 8;
  });
}
