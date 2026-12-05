import type { ReviewDecision } from '@tuturuuu/research-core';

/** The four answers on a Review card. */
export type ReviewAnswer = 'wrong' | 'unsure' | 'fix' | 'correct';
export type ReviewShortcut = ReviewAnswer | 'back' | 'forward';

export const REVIEW_ANSWERS: readonly ReviewAnswer[] = [
  'wrong',
  'unsure',
  'fix',
  'correct',
];

/** Keys shown on the buttons and announced through `aria-keyshortcuts`. */
export const REVIEW_SHORTCUT_KEYS: Record<ReviewShortcut, string> = {
  wrong: '1',
  unsure: '2',
  fix: 'E',
  correct: '3',
  back: 'ArrowLeft',
  forward: 'ArrowRight',
};

/** The decision each one-step answer records; Fix it needs the corrected value. */
export const ANSWER_STATUS: Record<
  Exclude<ReviewAnswer, 'fix'>,
  Exclude<ReviewDecision['status'], 'corrected'>
> = {
  wrong: 'wrong',
  unsure: 'unsure',
  correct: 'correct',
};

interface ElementLike {
  tagName?: unknown;
  isContentEditable?: unknown;
  closest?: (selector: string) => unknown;
}

const TEXT_ENTRY_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
/**
 * Widgets that own the keyboard themselves: text entry, overlays, and
 * composite widgets that move with arrow keys (WAI-ARIA keyboard patterns).
 */
const KEYBOARD_OWNER_ROLES = [
  'textbox',
  'searchbox',
  'combobox',
  'dialog',
  'alertdialog',
  'menu',
  'menubar',
  'listbox',
  'slider',
  'spinbutton',
  'radiogroup',
  'tablist',
  'grid',
  'treegrid',
  'tree',
] as const;
const TEXT_ENTRY_ANCESTOR = [
  '[contenteditable=""]',
  '[contenteditable="true"]',
  '[contenteditable="plaintext-only"]',
  ...KEYBOARD_OWNER_ROLES.map((role) => `[role="${role}"]`),
].join(',');

/**
 * True when a key press belongs to something the person is typing in, a
 * dialog or menu they are using, or a widget that moves with arrow keys, so
 * card shortcuts must stay quiet.
 */
export function isTypingTarget(target: unknown): boolean {
  if (!target || typeof target !== 'object') return false;
  const element = target as ElementLike;
  if (
    typeof element.tagName === 'string' &&
    TEXT_ENTRY_TAGS.has(element.tagName.toUpperCase())
  )
    return true;
  if (element.isContentEditable === true) return true;
  return typeof element.closest === 'function'
    ? Boolean(element.closest(TEXT_ENTRY_ANCESTOR))
    : false;
}

export interface ShortcutKeyEvent {
  key: string;
  target: unknown;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  repeat: boolean;
  defaultPrevented: boolean;
  isComposing?: boolean;
}

/** Maps a key press to a Review shortcut, or null when it must not act. */
export function reviewShortcutFor(
  event: ShortcutKeyEvent
): ReviewShortcut | null {
  if (
    event.defaultPrevented ||
    event.repeat ||
    event.isComposing ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    isTypingTarget(event.target)
  )
    return null;
  switch (event.key) {
    case '1':
      return 'wrong';
    case '2':
      return 'unsure';
    case '3':
      return 'correct';
    case 'e':
    case 'E':
      return 'fix';
    case 'ArrowLeft':
      return 'back';
    case 'ArrowRight':
      return 'forward';
    default:
      return null;
  }
}
