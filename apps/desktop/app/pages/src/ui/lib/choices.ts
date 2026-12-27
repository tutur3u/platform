import type { Field } from '../types';

export type ChoiceTone = 'neutral' | 'info' | 'success' | 'warning' | 'error';

/** Statuses and other choices Lumen knows by name. Each has a `choice.*` text in every language. */
const KNOWN = {
  todo: 'neutral', to_do: 'neutral', open: 'info', new: 'info', planned: 'neutral', not_started: 'neutral', draft: 'neutral',
  active: 'success', in_progress: 'info', in_review: 'info', pending: 'warning', waiting: 'warning', on_hold: 'warning', paused: 'warning',
  blocked: 'error', overdue: 'error', confirmed: 'success', unconfirmed: 'warning', approved: 'success', rejected: 'error',
  done: 'success', complete: 'success', completed: 'success', closed: 'neutral', inactive: 'neutral', archived: 'neutral',
  cancelled: 'neutral', canceled: 'neutral', failed: 'error',
  low: 'neutral', medium: 'info', high: 'warning', urgent: 'error', critical: 'error',
  income: 'success', expense: 'warning', transfer: 'neutral',
  member: 'success', client: 'info', partner: 'neutral', supplier: 'neutral', other: 'neutral',
} as const satisfies Record<string, ChoiceTone>;
export type KnownChoice = keyof typeof KNOWN;

/** The known choice behind a stored value, whether it was stored as in_progress, "In progress" or in-progress. */
export function knownChoice(value: string): KnownChoice | undefined {
  const key = value.trim().toLowerCase().replace(/[\s-]+/g, '_');
  return Object.hasOwn(KNOWN, key) ? key as KnownChoice : undefined;
}

export const choiceTone = (value: string): ChoiceTone | undefined => {
  const known = knownChoice(value);
  return known && KNOWN[known];
};

/**
 * What a stored choice is called on screen. Only the display changes: what is stored, searched and
 * filtered stays the value itself. The person's own values keep their spelling with a capital first
 * letter, and names written for programs, such as needs_reply, are shown with spaces.
 */
export function choiceLabel(value: string, name: (choice: KnownChoice) => string) {
  const known = knownChoice(value);
  if (known) return name(known);
  const words = /^[a-z0-9]+(_[a-z0-9]+)+$/.test(value) ? value.replaceAll('_', ' ') : value;
  // A name such as "iOS" already chose its capitals.
  return /^\p{Ll}+(?!\p{Lu})(\P{L}|$)/u.test(words) ? words.charAt(0).toLocaleUpperCase() + words.slice(1) : words;
}

/** A field that holds one choice, or a text field that says how far along something is. */
export const isChoice = (field: Pick<Field, 'key' | 'type'>) =>
  field.type === 'choice' || (field.type === 'text' && /^(status|state|stage|priority)$/.test(field.key));
