import { type RefObject, useEffect, useRef } from 'react';
import { speaking } from './spoken';

type Field = HTMLTextAreaElement;

/** Nobody wants a phone keyboard to open by itself. */
export const hasPointer = () => window.matchMedia('(hover: hover)').matches;

const LAYER = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';
/** A record stands open beside the page and its chat, so it is none of these. */
const OPEN = LAYER.split(', ').map((layer) => `${layer}[data-state="open"]:not([data-record-frame])`).join(', ');
/** Small ones hang on the button that opened them. */
const HANGING = '[data-radix-popper-content-wrapper]';
const FIELD = 'input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"], [type="file"]), textarea, select, iframe, [contenteditable]:not([contenteditable="false"])';
/** These do something of their own with a letter, such as finding an entry that starts with it. */
const TAKES_LETTERS = `${FIELD}, audio, video, [role="combobox"], [role="listbox"], [role="menu"], [role="tree"], [role="grid"], [role="application"], [role="slider"], [role="dialog"][data-state]`;

const selected = () => Boolean(window.getSelection()?.toString());
export const layerOpen = () => Boolean(document.querySelector(OPEN));
const elsewhere = () => selected() || speaking() || layerOpen();

/** Behind the words that are there. The page and the conversation stay where they are. */
export function writeHere(field: Field | null) {
  if (!field || document.activeElement === field) return;
  field.setSelectionRange?.(field.value.length, field.value.length);
  field.focus({ preventScroll: true });
}

/** The same, unless the person is doing something else: writing in another field, reading a dialog, selecting, or speaking. `from` is a field they are done with. */
export function offerKeyboard(field: Field | null, from?: Field | null) {
  const now = document.activeElement;
  if (hasPointer() && (!now?.matches(FIELD) || now === from) && !elsewhere()) writeHere(field);
}

/** A letter typed where nothing takes letters. The field that has the keyboard by the end of this event gets it. */
export function strayLetter(event: KeyboardEvent) {
  return event.key.length === 1 && event.key !== ' ' && !event.metaKey && !event.ctrlKey && !event.altKey && !event.defaultPrevented && !event.isComposing
    && !(event.target as Element | null)?.closest?.(TAKES_LETTERS) && !elsewhere();
}

/** Calls `then` whenever a dialog, menu or picker has gone and has given the keyboard back to the button that opened it. */
export function afterLayers(then: () => void) {
  let pressed = false;
  let waits = false;
  const back = () => {
    // Somebody who presses beside a menu may be about to select words.
    waits = pressed;
    if (!pressed) then();
  };
  const down = () => { pressed = true; };
  const up = () => { pressed = false; if (waits) setTimeout(back); };
  const watch = new MutationObserver((changes) => {
    const gone = changes.flatMap(({ removedNodes }) => [...removedNodes]).filter((node): node is Element => node.nodeType === 1 && Boolean((node as Element).matches(LAYER) || (node as Element).querySelector(LAYER)));
    if (!gone.length) return;
    const small = gone.every((node) => node.matches(HANGING) || node.querySelector(HANGING));
    // The layer itself gives the keyboard back first.
    setTimeout(() => {
      // After reading a record the conversation goes on where it was, with the keyboard on what opened the record.
      if (gone.every((node) => node.matches('[data-record-over]')) && document.activeElement !== document.body) return;
      // From a menu in a message the arrow keys go on in the conversation. A letter goes to the box from there as well.
      if (small && document.activeElement?.closest('[data-chat-viewport]')) return;
      back();
    });
  });
  watch.observe(document.body, { childList: true });
  window.addEventListener('pointerdown', down, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', up, true);
  return () => {
    watch.disconnect();
    window.removeEventListener('pointerdown', down, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', up, true);
  };
}

/** In a chat the next thing after a dialog is a question, so the keyboard goes on to the box. `inside` leaves alone what was opened elsewhere on the page. */
export function useKeyboardAfterLayers(field: RefObject<Field | null>, inside: (now: Element | null) => boolean) {
  const latest = useRef(inside);
  latest.current = inside;
  useEffect(() => afterLayers(() => { if (latest.current(document.activeElement)) offerKeyboard(field.current); }), [field]);
}
