import type { OwnAnswer } from '../../shared/own-calls.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import type { Page } from '../pages/bridge.ts';
import { isId } from '../this-mac/fields.ts';
import type { HereHome } from './here.ts';

const FAILED: OwnAnswer = { ok: false, why: 'failed' };
const DONE: OwnAnswer = { ok: true, value: null };

/** What the page of Home may ask of this Mac, and the same call in the planner. */
const READS: Readonly<Record<string, string>> = {
  'home.tasks': 'tasks',
  'home.events': 'events',
  'home.below': 'openBelow',
};
/** What changes a task that is there, and the same call in the planner. */
const CHANGES: Readonly<Record<string, string>> = {
  'home.done': 'done',
  'home.finish': 'finishAll',
  'home.reopen': 'openAgain',
};
const FOUND: readonly unknown[] = ['list', 'task', 'event'];
const WRITES = ['home.add', ...Object.keys(CHANGES)];
const TASK = [
  ...['name', 'description', 'list', 'priority'],
  ...['start', 'end', 'completed'],
];
export const HERE_NAMES = [
  ...Object.keys(READS),
  'home.find',
  ...WRITES,
  'home.note',
];
export const HERE_CLICKS = [...WRITES, 'home.note'];

export type HereWindow = {
  isSignedIn(): boolean;
  hasChat(): boolean;
  /** Tasks or Calendar of this Mac, or one entry there. */
  show(app: 'tasks' | 'calendar', id?: string): void;
  chat(): void;
  signIn(): void;
  habits(): boolean;
  website(): boolean;
};

const objectOf = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const has = (given: object, ...names: string[]) =>
  Object.keys(given).sort().join() === [...names].sort().join();

/** Opens a place or an entry of this Mac. The page never names an address. */
function open(given: Record<string, unknown>, window: HereWindow): boolean {
  if (has(given, 'what', 'key')) {
    const { what, key } = given;
    if (!isId(key)) return false;
    if (what === 'event') window.show('calendar', key);
    else if (what === 'task' || what === 'list') window.show('tasks', key);
    else return false;
    return true;
  }
  if (!has(given, 'see')) return false;
  const { see } = given;
  if (see === 'tasks' || see === 'calendar') window.show(see);
  else if (see === 'mira' && window.hasChat()) window.chat();
  else if (see === 'habits') return window.habits();
  else if (see === 'website') return window.website();
  else return false;
  return true;
}

/**
 * Answers Home while this Mac is chosen or nobody is signed in. A new name or
 * field needs a security review.
 */
export async function askHere(
  home: HereHome,
  window: HereWindow,
  name: string,
  value: unknown,
  isCurrent: () => boolean
): Promise<OwnAnswer> {
  const given = objectOf(value);
  if (!given) return FAILED;
  if (name === 'home.open') return open(given, window) ? DONE : FAILED;
  if (name === 'home.state')
    return has(given)
      ? {
          ok: true,
          value: await home.state(window.isSignedIn(), window.hasChat()),
        }
      : FAILED;
  // Nothing has to be fetched. What is here is read each time.
  if (name === 'home.refresh' || name === 'home.again')
    return has(given) ? DONE : FAILED;
  const { session, ...rest } = given;
  if (session !== home.session) return FAILED;
  if (name === 'home.note') {
    if (!has(rest, 'what')) return FAILED;
    if (rest.what === 'sign-in') window.signIn();
    else if (rest.what === 'close') home.closeNote(window.isSignedIn());
    else return FAILED;
    return DONE;
  }
  const read = READS[name];
  if (read) return home.ask(read, rest, isCurrent);
  // The search knows every app. Home finds what its own screens can open.
  if (name === 'home.find')
    return has(rest, 'typed')
      ? home.ask('search', { ...rest, kinds: FOUND }, isCurrent)
      : FAILED;
  const change = CHANGES[name];
  if (change) return home.ask(change, rest, isCurrent);
  // Home adds tasks and nothing else, and nothing beside their fields.
  const fields = objectOf(rest.fields);
  if (
    name === 'home.add' &&
    has(rest, 'id', 'fields') &&
    fields &&
    has(fields, ...TASK)
  )
    return home.ask('add', { kind: 'task', ...rest }, isCurrent);
  return FAILED;
}

/**
 * One document belongs to one place. It never gets an answer of the other one,
 * not even while the app is turning to it.
 */
export class PlaceOfPage {
  readonly #of = new WeakMap<Page, number>();
  #turn = 0;
  turned(): void {
    this.#turn += 1;
  }
  isRight(page: Page): boolean {
    const turn = this.#of.get(page);
    if (turn === undefined) this.#of.set(page, this.#turn);
    return (turn ?? this.#turn) === this.#turn;
  }
}
