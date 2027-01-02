import type {
  Page,
  Previous,
  Read,
  Row,
  Snapshot,
} from '../../shared/places/contract.ts';
import { isLocked, lockTurn } from '../lock/state.ts';

/** Older than this, nothing is shown any more, also in an app that stays open. */
export const LAST_MS = 7 * 24 * 3600_000;

type Scope = { app: string; word: string; person: string };
type Visit = Scope & {
  question: Previous;
  key: string;
  turn: number;
  left: AbortSignal;
  replaced?: boolean;
};
type Entry = Visit & { snapshot: Snapshot; bytes: number };
/** One answer, for the copy that outlives a restart. */
export type LastRead = {
  app: string;
  word: string;
  question: Previous;
  snapshot: Snapshot;
};
/** Only lists go into it, and of an entry only what a list shows. */
const COPIED: Record<string, readonly string[]> = {
  tasks: ['boards', 'lists', 'some'],
  calendar: ['events'],
};

function keyOf(scope: Scope, question: Previous): string {
  const { person, word, app } = scope;
  const parts =
    'list' in question
      ? [
          'list',
          question.list,
          Object.entries(question.given).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0
          ),
        ]
      : ['read', question.kind, question.id];
  return JSON.stringify([person, word, app, ...parts]);
}

/** Destination choices, drafts and other apps never enter this store. */
export function remembers(app: string, question: Previous): boolean {
  if (app === 'calendar')
    return 'list' in question
      ? question.list === 'events'
      : question.kind === 'event';
  if (app !== 'tasks') return false;
  return 'list' in question
    ? ['boards', 'lists', 'tasks', 'some'].includes(question.list)
    : question.kind === 'task';
}

/** Of a longer period that was read, only what lies in the shorter one. */
function within(
  entries: readonly Entry[],
  { app, word, person }: Scope,
  question: Previous
): Snapshot | null {
  if (app !== 'calendar' || !('list' in question) || question.list !== 'events')
    return null;
  const time = (value: unknown) => Date.parse(String(value));
  const from = time(question.given.from);
  const to = time(question.given.to);
  if (!(to > from)) return null;
  let newest: Snapshot | null = null;
  for (const { question: other, snapshot, ...scope } of entries) {
    if (scope.app !== app || scope.word !== word || scope.person !== person)
      continue;
    if (!('list' in other) || other.list !== 'events') continue;
    const { value, at } = snapshot;
    const covers = time(other.given.from) <= from && time(other.given.to) >= to;
    if (!covers || !('rows' in value) || value.next !== null) continue;
    if (!newest || at > newest.at) newest = snapshot;
  }
  if (!newest || !('rows' in newest.value)) return null;
  const rows = newest.value.rows.filter(({ fields }) => {
    const [start, end] = [Number(fields.start), Number(fields.end)];
    return start < to && (end > from || (start === end && start >= from));
  });
  return structuredClone({ at: newest.at, value: { rows, next: null } });
}

/** Without the long text, and without what a change would need. */
function shortOf({ at, value }: Snapshot): Snapshot | null {
  if (!('rows' in value)) return null;
  const rows = value.rows.map(({ fields, ...row }): Row => {
    // A saved task may show its code. Ask again for owner and triage data.
    const {
      description: _long,
      fleetOwner: _owner,
      fleetBlocked: _blocked,
      fleetNeeds: _needs,
      fleetState: _state,
      fleetUpdated: _updated,
      ...short
    } = fields;
    return { ...row, fields: short, seen: '' };
  });
  return { at, value: { rows, next: value.next } };
}

/** Insertion order is the time of the last successful read, never of a hit. */
export class LastReads {
  readonly #entries = new Map<string, Entry>();
  readonly #pending = new Set<Visit>();
  #bytes = 0;
  readonly limit = 128;
  readonly maxBytes = 8 * 1024 * 1024;
  readonly #changed: (person: string, isLess: boolean) => void;

  /** Hears whose answers are others now. `isLess`: some may not stay. */
  constructor(changed: (person: string, isLess: boolean) => void = () => {}) {
    this.#changed = changed;
  }

  #drop(key: string) {
    const old = this.#entries.get(key);
    if (old) this.#bytes -= old.bytes;
    this.#entries.delete(key);
  }

  forget(matches: (scope: Scope) => boolean = () => true) {
    for (const one of this.#entries.values())
      if (matches(one)) this.#drop(one.key);
    for (const one of this.#pending)
      if (matches(one)) this.#pending.delete(one);
  }

  /** For display it is gone. What is on its way still comes. */
  clear(person: string, word?: string): void {
    for (const one of this.#entries.values())
      if (one.person === person && (word === undefined || one.word === word))
        this.#drop(one.key);
  }

  /** What the copy on the disk may have of this person. */
  copied(person: string): LastRead[] {
    return [...this.#entries.values()].flatMap((entry) => {
      const { app, word, question } = entry;
      if (entry.person !== person || !('list' in question)) return [];
      if (!COPIED[app]?.includes(question.list)) return [];
      const snapshot = shortOf(entry.snapshot);
      return snapshot ? [{ app, word, question, snapshot }] : [];
    });
  }
  /** Puts back what was copied. Whatever was read since then is newer. */
  fill(person: string, left: AbortSignal, reads: readonly LastRead[]): void {
    if (isLocked() || left.aborted) return;
    const now = [...this.#entries.values()];
    this.#entries.clear();
    this.#bytes = 0;
    for (const { app, word, question, snapshot } of reads) {
      const scope = { app, word, person };
      const key = keyOf(scope, question);
      if (!remembers(app, question) || now.some((one) => one.key === key))
        continue;
      this.#put({ ...scope, question, key, turn: lockTurn(), left }, snapshot);
    }
    for (const { snapshot, bytes: _bytes, ...visit } of now)
      this.#put(visit, snapshot);
  }
  #put(visit: Visit, snapshot: Snapshot): void {
    const { key } = visit;
    const bytes =
      Buffer.byteLength(key) + Buffer.byteLength(JSON.stringify(snapshot));
    this.#drop(key);
    if (bytes > this.maxBytes) return;
    this.#entries.set(key, {
      ...visit,
      snapshot: structuredClone(snapshot),
      bytes,
    });
    this.#bytes += bytes;
    while (this.#entries.size > this.limit || this.#bytes > this.maxBytes) {
      const first = this.#entries.keys().next();
      if (first.done) break;
      this.#drop(first.value);
    }
  }

  /** A change invalidates display copies without ending the session. */
  invalidate({ app, word }: Pick<Scope, 'app' | 'word'>) {
    for (const entry of this.#entries.values())
      if (entry.app === app && entry.word === word) this.#drop(entry.key);
    for (const visit of this.#pending)
      if (visit.app === app && visit.word === word) visit.replaced = true;
  }

  before(scope: Scope, question: Previous): Snapshot | null {
    const isHere = (entry: Entry | undefined): entry is Entry =>
      !!entry &&
      !isLocked() &&
      entry.turn === lockTurn() &&
      Date.now() - entry.snapshot.at < LAST_MS &&
      !entry.left.aborted;
    const exact = this.#entries.get(keyOf(scope, question));
    const snapshot = isHere(exact)
      ? structuredClone(exact.snapshot)
      : within([...this.#entries.values()].filter(isHere), scope, question);
    if (!snapshot) return null;
    const { value } = snapshot;
    // A display copy has no usable revision for a change or removal.
    for (const row of 'rows' in value ? value.rows : [value]) row.seen = '';
    return snapshot;
  }

  async read<T extends Page | Row>(
    scope: Scope,
    left: AbortSignal,
    question: Previous,
    run: () => Promise<Read<T>>
  ): Promise<Read<T>> {
    const closed = { is: 'closed', why: 'sign-in' } as const;
    if (isLocked() || left.aborted) return closed;
    const key = keyOf(scope, question);
    for (const older of this.#pending)
      if (older.key === key) older.replaced = true;
    const visit: Visit = { ...scope, question, key, turn: lockTurn(), left };
    this.#pending.add(visit);
    try {
      const answer = await run();
      if (left.aborted || isLocked() || visit.turn !== lockTurn())
        return closed;
      if (!this.#pending.has(visit)) return closed;
      if (
        answer.is === 'gone' ||
        (answer.is === 'closed' &&
          (answer.why === 'no-access' || answer.why === 'sign-in'))
      ) {
        this.invalidate(scope);
        // A sign-in that can't be used right now says nothing about the place.
        if (answer.is === 'closed' && answer.why === 'no-access')
          this.clear(scope.person, scope.word);
        if (answer.is === 'gone' || answer.why === 'no-access')
          this.#changed(scope.person, true);
      } else if (
        answer.is === 'here' &&
        !visit.replaced &&
        remembers(scope.app, question)
      ) {
        this.#put(visit, { at: Date.now(), value: answer.value });
        this.#changed(scope.person, false);
      }
      return answer;
    } finally {
      this.#pending.delete(visit);
    }
  }
}
