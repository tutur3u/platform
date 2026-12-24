import { LumenError } from '../errors';
import { redactStoredText } from './redact';

/**
 * Looks at a value before it is saved. A text keeps what stands there: the words "[redacted]" are only written at a place
 * where the stored text has them. Nothing is guessed or merged.
 */
const MARK = /\\?\[\s*redacted\s*\\?\]/gi;
/** The letters and digits on each side that tell one place from another. */
const BESIDE = 12;

const letters = (text: string) => text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
type Place = [before: string, after: string];
const places = (text: string) => [...text.matchAll(MARK)].map(({ index, 0: mark }): Place => {
  const end = index + mark.length;
  return [letters(text.slice(Math.max(0, index - 200), index)).slice(-BESIDE), letters(text.slice(end, end + 200)).slice(0, BESIDE)];
});
/** The places of keys in a stored text. */
const covered = (text: string) => {
  // Two quotes: no shape of a key begins or goes on with them.
  const own = text.replace(MARK, '""');
  const read = redactStoredText(own);
  return read === own ? null : places(read);
};
/** Fewer letters mean that the text began or ended there. Something may be added or cut there without making it another place. */
const near = (a: string, b: string, ends: boolean) => {
  const [few, more] = a.length < b.length ? [a, b] : [b, a];
  return few === more || (few.length < BESIDE && (ends ? more.endsWith(few) : more.startsWith(few)));
};
const same = (a: Place, b: Place) => near(a[0], b[0], true) && near(a[1], b[1], false);

export const hasHidden = (text: string) => text.search(MARK) >= 0;

/**
 * Whether the words stand somewhere in the new text where the text before did not have them. Each place counts once.
 * In a text that also has a key, only a place that is exactly the same counts. `part` when the new text is only a piece of the one before.
 */
export function hiddenAnew(next: string, before = '', part = false) {
  if (next === before) return false;
  const now = places(next);
  if (!now.length) return false;
  const held = places(before);
  if (now.length > held.length) return true;
  const hidden = covered(before);
  // A value that is nothing but the words is not a piece of a longer one.
  if (!part && !hidden && !letters(next.replace(MARK, '')) && letters(before.replace(MARK, ''))) return true;
  const taken = (found: (place: Place) => boolean) => { const at = held.findIndex(found); if (at >= 0) held.splice(at, 1); return at >= 0; };
  // Places that are exactly the same go first, so that a looser one does not take theirs.
  const other = now.filter(([a, b]) => !taken((place) => place[0] === a && place[1] === b));
  if (hidden) return other.length > 0 || now.some((place) => hidden.some((key) => same(place, key)));
  return other.some((place) => !taken((stored) => same(place, stored)));
}

type Values = Record<string, unknown>;
const text = (value: unknown) => typeof value === 'string' ? value : '';

/** Whether a draft holds the words where the text it was made from does not. */
export const hiddenDraft = (data: Values, from: string) => Object.values(data).some((value) => hiddenAnew(text(value), from, true));

/** For an entry that a model wrote. It may only have the words when an example that the model was given has them. */
export function checkMade<T extends Values>(data: T, examples: readonly Values[] = []): T {
  if (hiddenDraft(data, '') && !examples.some((each) => hiddenDraft(each, ''))) throw new LumenError('text_hidden', 409);
  return data;
}

/** Above 0 while a write goes on that may hold the words. Writes are never waited for, so nothing else comes in between. */
let free = 0;

/**
 * For what is written as it is: what a person typed, a file, or a copy of what is stored.
 * `work` must not be async.
 */
export function asWritten<T>(work: () => T): T {
  free += 1;
  try { return work(); } finally { free -= 1; }
}

/** Every record goes past here before it is saved. */
export function checkHidden(next: Values, before: Values = {}) {
  if (!free && Object.entries(next).some(([key, value]) => hiddenAnew(text(value), text(before[key])))) throw new LumenError('text_hidden', 409);
}

const real = (value: unknown) => value !== undefined && value !== null && value !== '' && value !== false;
/** The fields that have a value today and the words in the new one. */
export const replaced = (next: Values, today: Values) => Object.keys(next).filter((key) => real(today[key]) && hiddenAnew(text(next[key]), text(today[key])));

/** Going back asks first when an older version holds the words and today's has a value there. It then goes back as it was. */
export function checkReturn(older: Values, today: Values) {
  if (!free && replaced(older, today).length) throw new LumenError('restore_hidden', 409);
}

/** An Undo that the person was asked about. The address says so, as the body of each one has a form of its own. */
export const returning = <T>(query: URLSearchParams, work: () => T): T => query.get('hidden') === 'yes' ? asWritten(work) : work();
