import { isArchived, LIMIT, withPlan } from './habit-plan.ts';

export const presets = {
  water: { kind: 'count', step: 250, goal: 2000 },
  meals: { kind: 'count', step: 1, goal: 1 },
  pushups: { kind: 'count', step: 5, goal: 10 },
  focus: { kind: 'time', step: 5, goal: 25 },
  sleep: { kind: 'time', step: 30, goal: 420 },
  mood: { kind: 'rating', step: 1, goal: 1 },
} as const;

export type Preset = keyof typeof presets;
export type Kind = 'check' | 'count' | 'time' | 'rating';
export type Plan = {
  goal: number;
  /** Weekdays off, 0 is Sunday. */
  rest?: number[];
  /** Days to reach in a week. */
  weekly?: number;
};
/**
 * Everything optional came later. The file keeps it apart, see habit-file.ts.
 */
export type Habit = Plan & {
  id: string;
  name?: string;
  kind: Kind;
  step: number;
  /** Earlier plans, the oldest first, each with its last day. */
  was?: (Plan & { until: string })[];
  /** Days on which it was archived. Without `to` it still is. */
  pauses?: { from: string; to?: string }[];
  /** What the file held when its values are impossible. Such a habit earns nothing. */
  damaged?: { kept: unknown; plan: unknown };
};
export type Entry = {
  id: string;
  habit: string;
  day: string;
  occurred_at: string;
  value: number;
  operation: 'set' | 'add';
};
export type Book = {
  layout?: import('./habit-home.ts').Layout;
  completed?: number;
  rewardsOff?: boolean;
  xp?: number;
  streaks?: Record<string, number>;
  /** How the days that Home shows stand, for each of its habits. */
  marks?: Record<string, Record<string, import('./habit-plan.ts').DayMark>>;
  habits: Habit[];
  entries: Entry[];
  started: number | null;
};
export type Snapshot = {
  book: Book;
  revision: string;
  /** Nobody is signed in. */
  guest?: boolean;
  /** These are the habits of this Mac, not those of an account. */
  local?: boolean;
  /** The same person has another list: in the account, or on this Mac. */
  other?: boolean;
};
export type Action =
  | { type: 'rewards'; enabled: boolean }
  | {
      type: 'create';
      kind: Exclude<Kind, 'rating'>;
      name: string;
      goal: number;
      step?: number;
      rest?: number[];
      weekly?: number;
    }
  /** From today on. Earlier days keep the plan they had. */
  | {
      type: 'edit';
      habit: string;
      name?: string;
      goal: number;
      /** The usual amount to add. Entries that are there keep theirs. */
      step?: number;
      rest?: number[];
      weekly?: number;
    }
  | { type: 'archive' | 'restore'; habit: string }
  | { type: 'start' | 'cancel' }
  /** The timer's own minutes, or an entry that replaces them. */
  | { type: 'stop'; day?: undefined; value?: undefined }
  | { type: 'stop'; day: string; value: number }
  | { type: 'undo'; habit: string; day: string }
  /** Without a value it adds the habit's own step. */
  | { type: 'add'; habit: string; day: string; value?: number }
  | { type: 'set'; habit: string; day: string; value: number };

export function emptyBook(): Book {
  return {
    habits: Object.entries(presets).map(([id, spec]) => ({ id, ...spec })),
    entries: [],
    started: null,
  };
}

export function localDay(date: Date): string {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

export function shiftDay(day: string, offset: number): string {
  const date = new Date(day + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

const added = new WeakMap<Entry[], Map<string, Map<string, number>>>();

/** The total of each day with an entry. Added up once, because entries never change in place. */
export function totals(book: Book, id: string): ReadonlyMap<string, number> {
  let all = added.get(book.entries);
  if (!all) {
    all = new Map();
    for (const entry of book.entries) {
      const days = all.get(entry.habit) ?? new Map<string, number>();
      const before = entry.operation === 'set' ? 0 : (days.get(entry.day) ?? 0);
      days.set(entry.day, before + entry.value);
      all.set(entry.habit, days);
    }
    added.set(book.entries, all);
  }
  return all.get(id) ?? new Map();
}

function requireValid(valid: unknown): asserts valid {
  if (!valid) throw new Error('Invalid habit change');
}

const limit = (kind: Kind) =>
  kind === 'check'
    ? 1
    : kind === 'rating'
      ? 5
      : kind === 'time'
        ? 1440
        : 999999;

/**
 * A timer that ran past midnight is saved once per day. Undoing it on its last
 * day takes back all of it. On an earlier day only that day changes.
 */
function timerParts(book: Book, last: Entry): Set<Entry> {
  const suffix = `-${last.day}`;
  if (!last.id.endsWith(suffix)) return new Set([last]);
  const run = last.id.slice(0, -suffix.length);
  const parts = book.entries.filter((e) => e.id === `${run}-${e.day}`);
  return new Set(parts.some((e) => e.day > last.day) ? [last] : parts);
}

function rearrange(
  habit: Habit,
  action: Extract<Action, { type: 'edit' | 'archive' | 'restore' }>,
  now: Date
): Habit {
  const today = localDay(now);
  // Nothing is written over values that nobody can read.
  requireValid(!habit.damaged);
  const pauses = habit.pauses ?? [];
  if (action.type !== 'edit') {
    if (action.type === 'archive') {
      requireValid(!isArchived(habit));
      return { ...habit, pauses: [...pauses, { from: today }] };
    }
    const last = pauses.at(-1);
    requireValid(last && isArchived(habit));
    const before = pauses.slice(0, -1);
    // Archived and restored on one day leaves nothing behind.
    return {
      ...habit,
      pauses: last.from >= today ? before : [...before, { ...last, to: today }],
    };
  }
  const name = nameFrom(action.name);
  requireValid(name || Object.hasOwn(presets, habit.id));
  const next = withPlan(habit, planFrom(habit.kind, action), now);
  return {
    ...next,
    name,
    step: stepFrom(habit.kind, action.step ?? habit.step),
  };
}

/** A checked name, or none for the usual one. */
export function nameFrom(name: unknown): string | undefined {
  if (name === undefined) return undefined;
  requireValid(typeof name === 'string');
  const trimmed = name.trim();
  requireValid(trimmed.length && trimmed.length <= 60);
  return trimmed;
}

/** What one press adds. */
export function stepFrom(kind: Kind, step: unknown): number {
  requireValid(typeof step === 'number' && Number.isInteger(step));
  requireValid(step >= 1 && step <= limit(kind));
  if (kind === 'check' || kind === 'rating') requireValid(step === 1);
  return step;
}

export function planFrom(kind: Kind, { goal, rest, weekly }: Plan): Plan {
  requireValid(Number.isInteger(goal) && goal >= 1 && goal <= limit(kind));
  if (kind === 'check' || kind === 'rating') requireValid(goal === 1);
  requireValid(
    weekly === undefined ||
      (Number.isInteger(weekly) && weekly >= 1 && weekly <= 7)
  );
  if (rest === undefined) return { goal, weekly };
  requireValid(Array.isArray(rest) && rest.length < 7);
  requireValid(
    rest.every((day) => Number.isInteger(day) && day >= 0 && day < 7)
  );
  const days = [...new Set(rest)].sort();
  return { goal, weekly, rest: days.length ? days : undefined };
}

/** Whether every entry that was added or taken away belongs to this day. */
export function changesOnly(before: Book, after: Book, day: string): boolean {
  const had = new Set(before.entries);
  const has = new Set(after.entries);
  return (
    before.entries.every((entry) => entry.day === day || has.has(entry)) &&
    after.entries.every((entry) => entry.day === day || had.has(entry))
  );
}

/** The host supplies the time and operation ID. A correction retains its predecessor. */
export function change(
  book: Book,
  action: Action,
  now: Date,
  id: string
): Book {
  const today = localDay(now);
  const occurred_at = now.toISOString();
  if (action.type === 'rewards') {
    requireValid(typeof action.enabled === 'boolean');
    return { ...book, rewardsOff: !action.enabled };
  }
  if (action.type === 'create') {
    const name = nameFrom(action.name);
    const { kind } = action;
    requireValid(kind === 'check' || kind === 'count' || kind === 'time');
    requireValid(name && book.habits.length < 100);
    const step = stepFrom(kind, action.step ?? 1);
    const habit = { id, name, kind, step, ...planFrom(kind, action) };
    return { ...book, habits: [...book.habits, habit] };
  }
  if (
    action.type === 'edit' ||
    action.type === 'archive' ||
    action.type === 'restore'
  ) {
    const habit = book.habits.find((item) => item.id === action.habit);
    requireValid(habit);
    const next = rearrange(habit, action, now);
    // A running timer needs its habit.
    requireValid(
      !isArchived(next) || habit.id !== 'focus' || book.started === null
    );
    requireValid((next.was?.length ?? 0) <= LIMIT);
    requireValid((next.pauses?.length ?? 0) <= LIMIT);
    return {
      ...book,
      habits: book.habits.map((item) => (item === habit ? next : item)),
    };
  }
  if (action.type === 'start') {
    requireValid(book.started === null);
    const focus = book.habits.find((item) => item.id === 'focus');
    requireValid(focus && !focus.damaged && !isArchived(focus));
    return { ...book, started: now.getTime() };
  }
  if (action.type === 'cancel') return { ...book, started: null };
  if (action.type === 'stop' && action.day !== undefined) {
    requireValid(book.started !== null && Number.isInteger(action.value));
    const { day, value } = action;
    // An older app can start the timer of an archived or damaged habit. Its time is kept.
    const habits = book.habits.map((habit) =>
      habit.id === 'focus'
        ? { ...habit, pauses: undefined, damaged: undefined }
        : habit
    );
    const { entries } = change(
      { ...book, habits },
      { type: 'add', habit: 'focus', day, value },
      now,
      id
    );
    return { ...book, entries, started: null };
  }
  if (action.type === 'stop') {
    requireValid(book.started !== null);
    const elapsed = Math.floor((now.getTime() - book.started) / 60000);
    requireValid(elapsed >= 1 && elapsed <= 1440);
    const entries = [...book.entries];
    // Attribute each complete minute to the local day on which it began.
    const minutes = new Map<string, number>();
    for (let i = 0; i < elapsed; i++) {
      const day = localDay(new Date(book.started + i * 60000));
      minutes.set(day, (minutes.get(day) ?? 0) + 1);
    }
    const days = totals(book, 'focus');
    for (const [day, value] of minutes) {
      requireValid((days.get(day) ?? 0) + value <= 1440);
      entries.push({
        id: id + '-' + day,
        habit: 'focus',
        day,
        occurred_at,
        value,
        operation: 'add',
      });
    }
    return { ...book, entries, started: null };
  }
  requireValid(
    action.type === 'undo' || action.type === 'add' || action.type === 'set'
  );
  const { habit, day } = action;
  const spec = book.habits.find((item) => item.id === habit);
  requireValid(
    spec && typeof day === 'string' && /^\d{4}-\d\d-\d\d$/.test(day)
  );
  requireValid(!spec.damaged && !isArchived(spec));
  requireValid(day >= '1900-01-01' && day <= today && shiftDay(day, 0) === day);
  if (action.type === 'undo') {
    const last = book.entries.findLast(
      (e) => e.day === day && e.habit === habit
    );
    requireValid(last);
    const parts = timerParts(book, last);
    return { ...book, entries: book.entries.filter((e) => !parts.has(e)) };
  }
  const operation =
    action.type === 'set' || spec.kind === 'check' ? 'set' : 'add';
  const value: number | undefined =
    spec.kind === 'check' && action.type === 'add'
      ? 1
      : action.type === 'add' && action.value === undefined
        ? spec.step
        : action.value;
  requireValid(action.type === 'set' || spec.kind !== 'rating');
  requireValid(typeof value === 'number');
  const before = totals(book, habit).get(day) ?? 0;
  const next = operation === 'set' ? value : before + value;
  requireValid(
    Number.isInteger(value) && value >= 0 && next <= limit(spec.kind)
  );
  requireValid(next !== before);
  return {
    ...book,
    entries: [
      ...book.entries,
      { id, habit, day, occurred_at, value, operation },
    ],
  };
}
