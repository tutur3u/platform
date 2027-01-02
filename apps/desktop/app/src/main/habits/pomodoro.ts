import { randomUUID } from 'node:crypto';
import { change, type Book } from '../../shared/habits.ts';
import {
  begin,
  finish,
  initial,
  minute,
  pause,
  resume,
  skip,
  validSettings,
  validTime,
} from '../../shared/pomodoro.ts';
import type {
  Command,
  Session,
  TrackerView,
} from '../../shared/time-tracker.ts';
import {
  append,
  byDay,
  credit,
  credited,
  historyOf,
  linkedIds,
  ordinary,
  undoLinked,
} from './time-history.ts';
import {
  emptyTracker,
  type Loaded,
  type Interval,
  type Tracker,
} from './tracker-file.ts';

export type TrackerHost = {
  signedIn?: boolean;
  local?: boolean;
  book: Book;
  loaded: Loaded;
  valid: () => boolean;
  canLink: (book: Book) => boolean;
  reloadBook?: () => Promise<Book>;
  saveBook: (book: Book) => Promise<void>;
  save: (before: Loaded, state: Tracker, replace?: boolean) => Promise<Loaded>;
};
function requireState(condition: unknown): asserts condition {
  if (!condition) throw new Error('Unavailable timer operation');
}
// Never use the interval cache to reconstruct entries or decide their totals.
// Callers must have successfully opened the current owner's book.
export function prune(state: Tracker, book: Book, limit = 1000): Tracker {
  if (!state.intervals.length) return state;
  const ids = linkedIds(book);
  const intervals = state.intervals
    .filter((i) => ids.has(i.id))
    .slice(0, limit);
  return intervals.length === state.intervals.length
    ? state
    : { ...state, intervals };
}
function remember(
  state: Tracker,
  session: Interval,
  book: Book,
  pending?: Tracker['pending']
): Tracker {
  // Each whole minute belongs to its start day, including its tail past midnight.
  const entries = book.entries.filter(
    (e) => e.habit === 'focus' && e.id === session.id + '-' + e.day
  );
  let offset = 0;
  let start = session.start;
  for (const entry of entries) {
    offset += entry.value;
    const index = pending?.days.findIndex((d) => d.day === entry.day) ?? -1;
    if (pending && index < 0) continue;
    if (pending) start = pending.first[index]!;
    const end = pending
      ? (pending.first[index + 1] ?? session.end)
      : entry === entries.at(-1)
        ? session.end
        : session.start + offset * minute;
    if (start < end) state = rememberPart(state, { id: entry.id, start, end });
    start = end;
  }
  return state;
}
function rememberPart(state: Tracker, { id, start, end }: Interval): Tracker {
  const intervals = state.intervals.filter((i) => i.id !== id);
  intervals.push({ id, start, end });
  intervals.sort((a, b) => b.end - a.end);
  return { ...state, intervals };
}
async function write(
  host: TrackerHost,
  state: Tracker,
  replace = false,
  book = host.book
) {
  requireState(host.valid());
  // A stopwatch can touch three calendar days across a daylight saving change.
  // Keep all existing guards until we know the Habits write committed.
  const loaded = await host.save(
    host.loaded,
    prune(state, book, book === host.book ? 1000 : 1003),
    replace
  );
  requireState(host.valid());
  host.loaded = loaded;
}
async function log(host: TrackerHost, book: Book) {
  requireState(host.valid());
  await host.saveBook(book);
  requireState(host.valid());
  host.book = book;
}

export function busy(state: Tracker) {
  return !!(state.plan.run || state.ordinary);
}
/** Called inside the Habits writer queue, before reads, edits and undo. */
export async function reconcile(
  host: TrackerHost,
  now: Date,
  staged?: () => void
) {
  requireState(host.valid());
  if (host.loaded.unreadable) return false;
  const state = host.loaded.state;
  const { started } = host.book;
  let next = state;
  let due = state.pending;
  const run = state.plan.run;
  const cutoff =
    started === null ? now.getTime() : Math.min(started, now.getTime());
  const ended = finish(state.plan, cutoff);
  if (ended || (started !== null && busy(state))) {
    next = {
      ...state,
      plan: ended?.next ?? initial(state.plan.settings),
      ordinary: null,
    };
    if (started !== null && !ended) next.overlap = true;
    const timer = state.ordinary;
    if (timer) {
      next.overlap = true;
      if (cutoff - timer.start >= minute)
        next = {
          ...next,
          ...append(next, ordinary(timer.id, timer.start, cutoff)),
        };
    }
    if (run && state.plan.phase === 'focus') {
      const block =
        ended?.credit ??
        (run.since === null ? run : pause(state.plan, cutoff).run!);
      // Keep only minutes completed before the competing stopwatch began.
      // Use the same rule before and after the scheduled focus deadline.
      const kept = block.starts.flatMap((from, i) => {
        const to = block.ends[i];
        const counts = to !== undefined && (started === null || to <= cutoff);
        return counts ? [{ from, to }] : [];
      });
      // A clock set back during a pause leaves later minutes first, and some of
      // them may not have come again yet. They were worked all the same.
      const starts = kept.map(({ from }) => from).sort((a, b) => a - b);
      const interrupted = !ended || starts.length !== state.plan.settings.focus;
      if (interrupted) {
        next.overlap = true;
        next.plan = initial(state.plan.settings);
      }
      if (starts.length) {
        const end = Math.max(
          Math.min(ended?.credit?.ended ?? cutoff, cutoff),
          ...kept.map(({ to }) => to)
        );
        const session: Session = {
          id: block.id,
          kind: 'focus',
          start: starts[0]!,
          end,
          days: byDay(starts),
        };
        if (block.linked && !interrupted) {
          let offset = 0;
          const first = session.days.map(({ minutes }) => {
            const at = starts[offset]!;
            offset += minutes;
            return at;
          });
          due = { ...session, first };
        } else next = { ...next, ...append(next, session) };
      }
    }
  }
  if (due) {
    // Freeze day boundaries before a fallible book write. A later retry may
    // run in a different time zone. No timestamps survive in a settled session.
    if (!state.pending) {
      next = { ...next, pending: due };
      await write(host, next);
      requireState(host.valid());
      staged?.();
    }
    const saved = credited(host.book, due.id);
    let book = saved
      ? host.book
      : host.canLink(host.book)
        ? credit(host.book, due, now)
        : null;
    if (book && book !== host.book) {
      try {
        await log(host, book);
      } catch (error) {
        // A failed reply can follow a committed rename. Only a fresh, valid
        // read may expose Keep separately or allow another Habits operation.
        if (!host.valid() || !host.reloadBook) throw error;
        const fresh = await host.reloadBook();
        requireState(host.valid());
        host.book = fresh;
        book = credited(fresh, due.id) ? fresh : null;
      }
    }
    if (book) next = remember(next, due, book, due);
    const pending = book ? null : due;
    if (pending !== next.pending) next = { ...next, pending };
  }
  next = prune(next, host.book);
  if (next === state) return false;
  if (!state.pending && next.pending) return true;
  await write(host, next);
  return true;
}
/** Saves a stopped Habits stopwatch, wherever it was stopped. */
export async function stopLinked(
  host: TrackerHost,
  stopped: Book,
  id: string,
  end: number
) {
  const { state, unreadable } = host.loaded;
  const start = host.book.started;
  requireState(start !== null);
  // Stage guards first. Until the matching entries exist they have no effect.
  // If the book write fails, opening the unchanged book prunes them.
  if (!unreadable)
    await write(
      host,
      remember(state, { id, start, end }, stopped),
      false,
      stopped
    );
  await log(host, stopped);
  if (host.loaded.state.intervals.length > 1000)
    await write(host, host.loaded.state);
}
export function command(value: unknown): Command {
  requireState(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      'type' in value
  );
  const action = value as Command;
  const fields = Object.keys(value).length;
  switch (action.type) {
    case 'start':
      requireState(fields === 2 && typeof action.linked === 'boolean');
      break;
    case 'begin':
      requireState(
        fields === 3 &&
          typeof action.linked === 'boolean' &&
          validSettings(action.settings)
      );
      break;
    case 'correct':
      requireState(
        fields === 3 &&
          typeof action.day === 'string' &&
          /^\d{4}-\d{2}-\d{2}$/.test(action.day) &&
          Number.isInteger(action.minutes) &&
          action.minutes >= 1 &&
          action.minutes <= 1440
      );
      break;
    case 'manual':
      requireState(
        fields === 5 &&
          (action.id === null ||
            (typeof action.id === 'string' && action.id.length === 36)) &&
          validTime(action.start) &&
          validTime(action.end) &&
          action.end - action.start >= minute &&
          action.end - action.start <= 1440 * minute &&
          typeof action.note === 'string' &&
          action.note.length <= 500
      );
      break;
    case 'undo':
      requireState(
        fields === 3 &&
          typeof action.linked === 'boolean' &&
          typeof action.id === 'string' &&
          action.id.length > 0 &&
          action.id.length <= 128
      );
      break;
    case 'stop':
    case 'cancel':
    case 'pause':
    case 'resume':
    case 'skip':
    case 'reset':
    case 'replace':
    case 'keep':
      requireState(fields === 1);
      break;
    default:
      throw new Error('Unknown command');
  }
  return action;
}
export async function act(host: TrackerHost, input: unknown, now: Date) {
  requireState(host.valid());
  const action = command(input);
  const state = host.loaded.state;
  const { book } = host;
  const { plan, ordinary: timer, pending } = state;
  const at = now.getTime();
  if (action.type === 'replace') {
    requireState(host.loaded.unreadable);
    return write(host, emptyTracker(), true);
  }
  if (action.type === 'undo' && action.linked) {
    await log(host, undoLinked(book, action.id, now));
    if (prune(state, host.book) !== state) await write(host, state);
    return;
  }
  if (action.type === 'correct') {
    requireState(
      book.started !== null &&
        action.minutes <= Math.floor((at - book.started) / minute)
    );
    return log(
      host,
      change(
        book,
        { type: 'stop', day: action.day, value: action.minutes },
        now,
        randomUUID()
      )
    );
  }
  if (book.started !== null && action.type === 'stop') {
    const id = randomUUID();
    return stopLinked(host, change(book, { type: 'stop' }, now, id), id, at);
  }
  if (book.started !== null && action.type === 'cancel')
    return log(host, change(book, { type: 'cancel' }, now, randomUUID()));
  requireState(!host.loaded.unreadable);
  if (action.type === 'manual') {
    requireState(action.end <= at);
    const start = state.plan.run?.starts[0] ?? state.plan.run?.since;
    const active = book.started ?? timer?.start ?? start;
    requireState(active == null || action.end <= active);
    // Folded totals and imported Habit entries have no reliable time interval.
    requireState(
      !prune(state, book).intervals.some(
        (i) => i.start < action.end && action.start < i.end
      )
    );
    if (pending)
      requireState(action.end <= pending.start || action.start >= pending.end);
    requireState(
      !state.sessions.some(
        (s) =>
          s.id !== action.id && s.start < action.end && action.start < s.end
      )
    );
    const item: Session = {
      ...ordinary(action.id ?? randomUUID(), action.start, action.end),
      kind: 'manual',
      note: action.note.trim(),
    };
    if (action.id === null)
      return write(host, { ...state, ...append(state, item) });
    requireState(
      state.sessions.some((s) => s.id === action.id && s.kind === 'manual')
    );
    return write(host, {
      ...state,
      sessions: state.sessions.map((s) => (s.id === action.id ? item : s)),
    });
  }
  if (action.type === 'undo') {
    const sessions = state.sessions.filter((s) => s.id !== action.id);
    requireState(sessions.length < state.sessions.length);
    return write(host, { ...state, sessions });
  }
  if (action.type === 'keep') {
    requireState(pending && !credited(book, pending.id));
    const { id, start, end, kind, days } = pending;
    return write(host, {
      ...state,
      ...append(state, { id, start, end, kind, days }),
      pending: null,
    });
  }
  requireState(book.started === null && !pending);
  if (action.type === 'begin' || action.type === 'start') {
    requireState(!busy(state) && (!action.linked || host.canLink(book)));
    if (action.type === 'begin')
      return write(host, {
        ...state,
        overlap: false,
        plan: begin(plan, at, randomUUID(), action.linked, action.settings),
      });
    // From here on Habits and Home guard its time too, wherever it is stopped.
    if (action.linked && host.loaded.revision === 'new')
      await write(host, state);
    if (action.linked)
      return log(host, change(book, { type: 'start' }, now, randomUUID()));
    return write(host, {
      ...state,
      overlap: false,
      ordinary: { id: randomUUID(), start: at },
    });
  }
  if (action.type === 'stop' || action.type === 'cancel') {
    requireState(timer);
    const history =
      action.type === 'stop'
        ? append(state, ordinary(timer.id, timer.start, at))
        : state;
    return write(host, { ...state, ...history, ordinary: null });
  }
  requireState(!timer);
  switch (action.type) {
    case 'pause':
      return write(host, { ...state, plan: pause(plan, at) });
    case 'resume':
      return write(host, { ...state, plan: resume(plan, at) });
    case 'skip':
      requireState(plan.run || plan.phase !== 'focus');
      return write(host, { ...state, plan: skip(plan) });
    case 'reset':
      return write(host, {
        ...state,
        plan: initial(plan.settings),
        overlap: false,
      });
  }
}
export function viewOf(host: TrackerHost, revision: string): TrackerView {
  const { state, unreadable } = host.loaded;
  return {
    revision,
    signedIn: host.signedIn === true,
    local: host.local === true,
    plan: state.plan,
    started: host.book.started ?? state.ordinary?.start ?? null,
    linked: host.book.started !== null || !!state.plan.run?.linked,
    canLink: host.canLink(host.book),
    unreadable,
    pending: !!state.pending,
    overlap: state.overlap,
    history: historyOf(host.book, state),
  };
}
