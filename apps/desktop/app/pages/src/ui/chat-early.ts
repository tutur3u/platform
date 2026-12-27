import { type RefObject, useEffect, useRef } from 'react';
import { afterLayers, hasPointer, offerKeyboard, strayLetter, useKeyboardAfterLayers, writeHere } from './chat-keyboard';
import { textNow } from './i18n';
import { followTyping } from './lib/typed-text';

type Field = HTMLTextAreaElement;
/** A chat that shows, with the box its words belong in. */
interface Shown { id: string; box: RefObject<Field | null>; take: (words: string) => void }

/**
 * Whoever opens a chat may write at once, but its box is there only when the chat has loaded. Until then a field nobody
 * sees has the keyboard. A real one, so that words are composed, corrected and pasted as in the box.
 */
let field: Field | undefined;
let waiting = false;
/** A chat was asked for that does not exist yet. */
const asked = new Set<symbol>();
/** The Chat page is on its way to a chat. Which one can still be open. */
let page: { chat?: string } | undefined;
let shown: Shown | undefined;
/** The chat is there, but a word is still being composed. */
let due = false;
let composing = false;
/** What had the keyboard before. */
let before: Element | null = null;
let cleanUp: (() => void) | undefined;
let keep: (words: string) => void = () => {};

const has = (element: Element | undefined) => Boolean(element) && document.activeElement === element;
const back = () => { if (before instanceof HTMLElement && before.isConnected && before !== document.body) before.focus({ preventScroll: true }); };

function make() {
  const made = document.createElement('textarea');
  made.className = 'chat-early';
  let last = '';
  made.addEventListener('input', (event) => {
    followTyping(last, made.value, (event as InputEvent).inputType);
    last = made.value;
  });
  made.addEventListener('focus', () => { last = made.value; });
  made.addEventListener('compositionstart', () => { composing = true; });
  // The key that ends a word can still write a letter of its own.
  made.addEventListener('compositionend', () => { composing = false; setTimeout(() => { if (due && !composing) give(); }); });
  made.addEventListener('keydown', (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    // Nothing is sent to a chat that nobody has seen yet.
    if (event.key === 'Enter' && !event.shiftKey && !event.altKey) event.preventDefault();
    // It goes on from where the person was, not from a field they cannot see.
    if (event.key === 'Tab') back();
  });
  return made;
}

function wait() {
  due = false;
  if (waiting || !hasPointer()) return;
  waiting = true;
  before = document.activeElement;
  const here = field ??= make();
  here.setAttribute('aria-label', textNow('chat.question'));
  document.body.append(here);
  const type = (event: KeyboardEvent) => { if (strayLetter(event)) writeHere(here); };
  window.addEventListener('keydown', type);
  // The box of the chat that is being left can still be there, and is not meant any more.
  const offer = () => offerKeyboard(here, shown?.box.current);
  const layers = afterLayers(offer);
  cleanUp = () => { window.removeEventListener('keydown', type); layers(); };
  offer();
}

function stop() {
  if (!waiting) return;
  waiting = due = composing = false;
  cleanUp?.();
  const mine = has(field);
  field?.remove();
  if (mine) back();
  before = null;
}
const stopUnlessComing = () => { if (!asked.size && !page) stop(); };

/** The words go behind those that wait in the box, and the keyboard goes on there. */
function give() {
  if (!shown) return;
  due = composing && has(field);
  if (due) return;
  asked.clear();
  page = undefined;
  const words = field?.value ?? '';
  if (field) field.value = '';
  if (words.trim()) shown.take(words);
  if (has(field)) writeHere(shown.box.current);
  else offerKeyboard(shown.box.current);
  stop();
}

/** A new chat was asked for and is being made. Returns what to call once it is open, or could not be made. */
export function expectChat() {
  const one = Symbol();
  asked.add(one);
  wait();
  return () => { if (asked.delete(one)) stopUnlessComing(); };
}

/** What the Chat page shows while it has no conversation: it loads one, or there is none to come. */
export function chatLoads(chat: string) { page = { chat }; wait(); }
export function noChat() { page = undefined; stopUnlessComing(); }

interface Place { pathname: string; search: object }
interface Moves { subscribe(type: 'onBeforeLoad' | 'onResolved', run: (event: { toLocation: Place }) => void): unknown }
/** Every way to the Chat page starts here, also an address and a shortcut. `left` gets words whose chat never came. */
export function followChatPage(router: Moves, left: (words: string) => void) {
  keep = left;
  router.subscribe('onBeforeLoad', ({ toLocation: { pathname, search } }) => {
    const { thread, empty, settingsTab } = search as { thread?: string; empty?: boolean; settingsTab?: string };
    if (pathname !== '/chat') {
      noChat();
      if (!waiting && field?.value.trim()) { keep(field.value); field.value = ''; }
      return;
    }
    if (empty || !thread && settingsTab) return noChat();
    const chat = thread?.replace(/^draft-/, '');
    // It is on the page already.
    if (chat && chat === shown?.id) { if (waiting) give(); return; }
    page = { chat };
    wait();
  });
  router.subscribe('onResolved', ({ toLocation: { pathname, search } }) => {
    const { thread } = search as { thread?: string };
    // Chat found nothing to open, or the one that shows already.
    if (pathname !== '/chat' || !thread) noChat();
    else if (waiting && !asked.size && thread.replace(/^draft-/, '') === shown?.id) give();
  });
}

/** The Chat page: whoever opens a chat can write at once, and a letter typed beside the box lands in it. */
export function useChatPageKeyboard(id: string, box: RefObject<Field | null>, take: (words: string) => void) {
  const latest = useRef(take);
  latest.current = take;
  useEffect(() => {
    const here = shown = { id, box, take: (words: string) => latest.current(words) };
    // Another chat may have been asked for while this one loaded.
    if (page?.chat ? page.chat === id : !asked.size || page) give();
    const type = (event: KeyboardEvent) => { if (!waiting && strayLetter(event)) writeHere(box.current); };
    // Shortcuts of the page hear the letter first.
    window.addEventListener('keydown', type);
    return () => {
      window.removeEventListener('keydown', type);
      if (shown === here) shown = undefined;
    };
  }, [id, box]);
  useKeyboardAfterLayers(box, () => !waiting);
}
