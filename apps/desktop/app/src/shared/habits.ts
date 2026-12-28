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
export type Habit = {
  id: string;
  name?: string;
  kind: Kind;
  step: number;
  goal: number;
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
  habits: Habit[];
  entries: Entry[];
  started: number | null;
};
export type Snapshot = { book: Book; revision: string };
export type Action =
  | { type: 'rewards'; enabled: boolean }
  | {
      type: 'create';
      kind: Exclude<Kind, 'rating'>;
      name: string;
      goal: number;
    }
  | { type: 'start' | 'stop' | 'cancel' }
  | { type: 'undo' | 'add'; habit: string; day: string }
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

export function totals(book: Book, id: string): Map<string, number> {
  const days = new Map<string, number>();
  for (const entry of book.entries) {
    if (entry.habit !== id) continue;
    const before = entry.operation === 'set' ? 0 : (days.get(entry.day) ?? 0);
    days.set(entry.day, before + entry.value);
  }
  return days;
}

export function streak(days: Map<string, number>, goal: number, today: string) {
  const done = (day: string) => (days.get(day) ?? 0) >= goal;
  let day = done(today) ? today : shiftDay(today, -1);
  let length = 0;
  while (done(day)) {
    length++;
    day = shiftDay(day, -1);
  }
  return length;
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
    requireValid(typeof action.name === 'string');
    const name = action.name.trim();
    const { kind, goal } = action;
    requireValid(kind === 'check' || kind === 'count' || kind === 'time');
    requireValid(Number.isInteger(goal) && goal >= 1 && goal <= limit(kind));
    requireValid(name.length && name.length <= 60 && book.habits.length < 100);
    const habit = { id, name, kind, goal, step: 1 };
    return { ...book, habits: [...book.habits, habit] };
  }
  if (action.type === 'start') {
    requireValid(book.started === null);
    return { ...book, started: now.getTime() };
  }
  if (action.type === 'cancel') return { ...book, started: null };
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
  requireValid(day >= '1900-01-01' && day <= today && shiftDay(day, 0) === day);
  if (action.type === 'undo') {
    const index = book.entries.findLastIndex(
      (e) => e.day === day && e.habit === habit
    );
    requireValid(index >= 0);
    return { ...book, entries: book.entries.filter((_, i) => i !== index) };
  }
  const value = action.type === 'set' ? action.value : spec.step;
  const operation =
    action.type === 'set' || spec.kind === 'check' ? 'set' : 'add';
  requireValid(action.type === 'set' || spec.kind !== 'rating');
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
