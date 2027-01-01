import type { QueryClient } from '@tanstack/react-query';
import type {
  Page,
  Read,
  Row,
  Source,
} from '../../../../../src/shared/places/contract';
import {
  activityKey,
  addPlace,
  type Asker,
  type Counts,
  type List,
  MOST,
  NotDone,
  type Task,
  tasksKey,
  type Trash,
  type Why,
} from './calls';
import { fleetOf } from './fleet';
import { PRIORITIES } from './rows';

/** More than this is not read of one board. Then the page says that it shows only some. */
const MOST_PAGES = 50;
/** After more questions than this, the next reading waits for a click or for a while. */
const MANY = 20;
const REST_MS = 5 * 60_000;
const BOARDS_AT_ONCE = 4;

const WHYS: Partial<Record<string, Why>> = {
  ...({ offline: 'offline', 'sign-in': 'sign-in' } as const),
  ...({ 'no-access': 'no-access', stopped: 'stopped' } as const),
};
function valueOf<Value>(answer: Read<Value>): Value {
  if (answer.is === 'here') return answer.value;
  if (answer.is === 'gone') throw new NotDone('deleted');
  throw new NotDone(WHYS[answer.why] ?? 'failed');
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const moment = (value: unknown) => {
  const at = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isNaN(at) ? null : at;
};

/** A task of the workspace, as the page knows those of this Mac. */
export function taskOf({ id, fields, inTrash }: Row): Task {
  const priority = PRIORITIES.find((one) => one === fields.priority) ?? null;
  return {
    ...{ id, priority },
    fleet: fleetOf(fields),
    name: text(fields.name),
    description: text(fields.description),
    list: text(fields.list),
    start: moment(fields.start),
    end: moment(fields.end),
    // 0: it is done, and nobody knows since when.
    completed: fields.done === true ? (moment(fields.finished) ?? 0) : null,
    deleted_at: inTrash ? 0 : null,
  };
}

const due = ({ end }: Task) => end ?? Number.MAX_SAFE_INTEGER;
const byDue = (a: Task, b: Task) =>
  due(a) - due(b) || a.name.localeCompare(b.name);
const isDone = ({ completed }: Task) => completed !== null;

/** Every page of one list, or as many as this app reads. */
async function every(
  source: Pick<Source, 'list'>,
  name: string,
  given: Record<string, string | null>
): Promise<{ rows: Row[]; isAll: boolean }> {
  const rows: Row[] = [];
  let next: string | null = null;
  for (let turn = 0; turn < MOST_PAGES; turn += 1) {
    const page: Page = valueOf(await source.list(name, { ...given, next }));
    rows.push(...page.rows);
    if (page.next === null) return { rows, isAll: true };
    next = page.next;
  }
  return { rows, isAll: false };
}

/** The same question for each board, a few of them at a time. */
async function ofBoards(
  source: Pick<Source, 'list'>,
  boards: readonly Row[],
  trash: 'only' | 'none'
) {
  const found: Task[][] = [];
  /** The boards that have more than was read. */
  const partly = new Set<string>();
  const left = boards.map(({ id }, at) => ({ id, at }));
  const work = async () => {
    for (let one = left.shift(); one; one = left.shift()) {
      const given = { board: one.id, trash };
      const { rows, isAll } = await every(source, 'tasks', given);
      found[one.at] = rows.map(taskOf);
      if (!isAll) partly.add(one.id);
    }
  };
  await Promise.all(Array.from({ length: BOARDS_AT_ONCE }, work));
  return { tasks: found.flat(), partly };
}

/** Behind a full part, parts for so many tasks are asked for together. */
const AHEAD = 800;
/** More than about this many is not read of one half of the tasks. */
const MOST_OF_HALF = 9_950;
const ASKED_AT_ONCE = 6;
/** What nobody has asked to see leaves room for what they have. */
const ASKED_BEHIND = 3;

type Lister = Pick<Source, 'list'>;
/** In place of what comes next, if many can't be read at once. */
const ONE_BY_ONE = 'one-by-one';
type Half = 'open' | 'completed' | 'closed';
/** Something was added, moved or finished while the parts were read. */
class Moved extends Error {}

/** Runs only so many at once. The others wait for their turn. */
function inTurn(most: number) {
  let free = most;
  const waiting: (() => void)[] = [];
  return async <Value>(run: () => Promise<Value>): Promise<Value> => {
    if (free > 0) free -= 1;
    else await new Promise<void>((go) => void waiting.push(go));
    try {
      return await run();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else free += 1;
    }
  };
}

/**
 * All of it once. Each part has to share exactly one entry with the one before.
 * The website counts them by the time they were made, which never changes. So
 * one that was finished in between leaves no shared one, and one that was opened
 * again leaves two. Within a part the order may be another one. `full`: how many
 * the website gives at once.
 */
export function joined(parts: readonly (readonly Row[])[], full: number): Row[] {
  const all = new Map<string, Row>();
  let before: readonly Row[] = [];
  let count = 0;
  for (const [at, part] of parts.entries()) {
    const known = new Set(before.map(({ id }) => id));
    const shared = part.filter(({ id }) => known.has(id)).length;
    // Behind a part that isn't full there is nothing.
    const isBehindTheEnd = at > 0 && before.length < full;
    if (isBehindTheEnd ? part.length > 0 : at > 0 && shared !== 1)
      throw new Moved();
    for (const row of part) all.set(row.id, row);
    count += part.length - shared;
    before = part;
  }
  if (all.size !== count) throw new Moved();
  return [...all.values()];
}

/**
 * One half of a board, or of all of them at once if `board` is null. `tell`
 * gets what is there so far.
 */
async function halfOf(
  source: Lister,
  turn: ReturnType<typeof inTurn>,
  board: string | null,
  half: Half,
  tell: (rows: readonly Row[]) => void = () => {}
): Promise<{ rows: Row[]; isAll: boolean }> {
  const ask = (from: number) =>
    turn(async () => {
      const given = { board, part: half, from };
      const { rows, next } = valueOf(await source.list('some', given));
      // A guest gets each board alone, and a few tasks at a time.
      if (next === ONE_BY_ONE) throw new Moved();
      return { rows, next };
    });
  try {
    const parts = [await ask(0)];
    // Each part begins with the last one of the one before. How many there are
    // in one is up to the website, and its first answer tells.
    const step = Number(parts[0]?.next ?? 0);
    for (;;) {
      const rows = joined(parts.map((one) => one.rows), step + 1);
      const last = parts.at(-1);
      if (!last || last.next === null) return { rows, isAll: true };
      if (!(step > 0)) throw new Moved();
      const left = Math.ceil((MOST_OF_HALF - parts.length * step) / step);
      if (left <= 0) return { rows, isAll: false };
      tell(rows);
      // One that isn't full is the last one, or tasks were lost on the way.
      const ahead =
        last.rows.length > step
          ? Math.max(1, Math.floor(AHEAD / (step + 1)))
          : 1;
      const more = Array.from({ length: Math.min(ahead, left) }, (_, n) =>
        ask((parts.length + n) * step)
      );
      parts.push(...(await Promise.all(more)));
    }
  } catch (error) {
    if (!(error instanceof Moved)) throw error;
    if (board === null) {
      const { rows: boards } = valueOf(await source.list('boards'));
      const all = await Promise.all(
        boards.map(({ id }) => halfOf(source, turn, id, half))
      );
      return {
        rows: all.flatMap(({ rows }) => rows),
        isAll: all.every(({ isAll }) => isAll),
      };
    }
    // Slower, but each of its parts goes on from an entry and not from a number.
    const given = { board, trash: 'none' };
    const { rows, isAll } = await every(source, 'tasks', given);
    return {
      rows: rows.filter(({ fields }) => (fields.done === true) !== (half === 'open')),
      isAll,
    };
  }
}

type Open = ReturnType<typeof openOf>;
function openOf(
  boards: readonly Row[],
  lists: readonly Row[],
  found: ReadonlyMap<string, readonly Task[]>,
  partly: ReadonlySet<string>,
  isLoading: boolean
) {
  const tasks = boards.flatMap(({ id }) => found.get(id) ?? []).sort(byDue);
  const open = Map.groupBy(
    tasks.filter((task) => !isDone(task)),
    ({ list }) => list
  );
  const names = new Map(boards.map(({ id, fields }) => [id, text(fields.name)]));
  return {
    boards,
    tasks,
    isLoading,
    isPart: partly.size > 0,
    lists: lists.map(({ id, fields }): List => {
      const board = text(fields.board);
      return {
        ...{ id, name: text(fields.name), status: text(fields.status) },
        ...{ colour: text(fields.colour), open: open.get(id)?.length ?? 0 },
        // With one board alone, nobody needs its name.
        ...(names.size > 1 && {
          board: { id: board, name: names.get(board) ?? '' },
        }),
        ...((isLoading || partly.has(board)) && { isPart: true }),
      };
    }),
  };
}

/** What is to be done, on every board at once. `tell` gets it as it comes. */
async function loadOpen(
  source: Lister,
  tell: (soFar: () => Open) => void
): Promise<Open> {
  const turn = inTurn(ASKED_AT_ONCE);
  const early = { rows: null as readonly Row[] | null };
  let hear = (rows: readonly Row[]) => void (early.rows = rows);
  // The tasks don't wait for the names of the boards.
  const reading = halfOf(source, turn, null, 'open', (rows) => hear(rows));
  const [boards, lists] = await Promise.all([
    source.list('boards').then(valueOf),
    source.list('lists', { board: null }).then(valueOf),
    // Only so that its end is heard, also if one of these fails first.
    Promise.race([reading, null]),
  ]);
  const found = new Map<string, Task[]>();
  const partly = new Set<string>();
  const now = (isLoading: boolean) =>
    openOf(boards.rows, lists.rows, found, partly, isLoading);
  const put = (rows: readonly Row[]) => {
    for (const [id, own] of Map.groupBy(rows, ({ fields }) =>
      text(fields.board)
    ))
      found.set(id, own.map(taskOf));
  };
  hear = (rows) => {
    put(rows);
    tell(() => now(true));
  };
  if (early.rows) hear(early.rows);
  const { rows, isAll } = await reading;
  found.clear();
  put(rows);
  if (!isAll) for (const { id } of boards.rows) partly.add(id);
  return now(false);
}

/** What is done. The website keeps two kinds of it. */
async function loadDone(source: Lister) {
  const turn = inTurn(ASKED_BEHIND);
  const halves = ['completed', 'closed'] as const;
  const found = await Promise.all(
    halves.map((half) => halfOf(source, turn, null, half))
  );
  return {
    // Read slowly, both halves bring all that is done.
    tasks: [
      ...new Map(
        found.flatMap(({ rows }) => rows.map((row) => [row.id, taskOf(row)] as const))
      ).values(),
    ].filter(isDone),
    isPart: found.some(({ isAll }) => !isAll),
  };
}

type Done = Awaited<ReturnType<typeof loadDone>>;
type Reading<Value> = {
  asked: number;
  ended: number | null;
  soFar: (() => Value) | null;
};
type Kept<Value> = {
  read(): Promise<Value>;
  renew(isClick: boolean): void;
  stop(): void;
};
/** A failed answer stays this long, so that whoever hears of it can get it. */
const FAILED_MS = 1_000;

/**
 * What was read last, until it is asked for anew. With `parts`, whoever asks
 * during the very first reading gets what is there so far, and `parts` runs
 * whenever that is more. Later on, the older answer stays until all is there.
 */
function kept<Value>(
  source: Source,
  run: (source: Lister, tell: (soFar: () => Value) => void) => Promise<Value>,
  now: () => number,
  parts?: () => void,
  /** Something older is shown already, and that is more than a part. */
  hasOlder = false
): Kept<Value> {
  type Last = {
    reading: Reading<Value>;
    value: Promise<Value>;
    begun: Promise<void>;
  };
  let last: Last | null = null;
  let isOver = false;
  let hasAll = hasOlder;
  const begin = (): Last => {
    const reading: Reading<Value> = { asked: 0, ended: null, soFar: null };
    const begun = Promise.withResolvers<void>();
    const lister: Lister = {
      async list(...given) {
        // Nobody looks at it any more, so the rest is not asked for.
        if (isOver) throw new NotDone('failed');
        reading.asked += 1;
        return source.list(...given);
      },
    };
    const value = run(lister, (soFar) => {
      if (!parts || hasAll || isOver || reading.ended !== null) return;
      reading.soFar = soFar;
      begun.resolve();
      parts();
    });
    const mine = { reading, value, begun: begun.promise };
    const end = () => {
      const wasShown = reading.soFar !== null;
      reading.ended = now();
      reading.soFar = null;
      begun.resolve();
      if (wasShown && !isOver) parts?.();
      return wasShown;
    };
    value.then(
      () => {
        hasAll = true;
        end();
      },
      () => {
        const wasShown = end();
        const forget = () => {
          // It is asked for again, but a long one has to rest as well.
          if (last === mine && reading.asked <= MANY) last = null;
        };
        if (wasShown) setTimeout(forget, FAILED_MS);
        else forget();
      }
    );
    return mine;
  };
  return {
    async read(): Promise<Value> {
      last ??= begin();
      const { reading, value, begun } = last;
      if (!parts || hasAll) return value;
      await begun;
      return reading.soFar ? reading.soFar() : value;
    },
    renew(isClick: boolean) {
      // One that is still under way is new enough.
      if (!last || last.reading.ended === null) return;
      const { asked, ended } = last.reading;
      if (isClick || asked <= MANY || now() - ended >= REST_MS) last = null;
    },
    stop() {
      isOver = true;
    },
  };
}

/**
 * Answers the questions of this page for a workspace. The website is read once
 * for all of them, and again after `renew`. It is only kept in memory, and goes
 * with the page. This version changes nothing. `parts`: there is more to show
 * than a moment ago.
 */
export function tasksIn(
  source: Source,
  now: () => number = Date.now,
  parts?: () => void,
  hasOlder = false
): Asker & { stop(): void } {
  let isOver = false;
  /** What is done, as it was read last. Null: nobody knows yet. */
  let known: Done | null = null;
  const done: Kept<Done> = kept(
    source,
    async (some) => {
      // What is to be done comes first.
      await open.read();
      known = await loadDone(some);
      return known;
    },
    now
  );
  const open: Kept<Open> = kept(
    source,
    async (some, tell: (soFar: () => Open) => void) => {
      const all = await loadOpen(some, tell);
      // Nobody waits for the number of those that are done.
      if (parts && !isOver)
        setTimeout(() => {
          if (!isOver) void done.read().then(parts, () => {});
        }, 0);
      return all;
    },
    now,
    parts,
    hasOlder
  );
  const trash = kept(
    source,
    async (some) => ofBoards(some, (await open.read()).boards, 'only'),
    now
  );
  const answers: Record<string, (value: Record<string, unknown>) => unknown> = {
    lists: async () => (await open.read()).lists,
    async counts(): Promise<Counts> {
      const { tasks, isPart, isLoading } = await open.read();
      const more = tasks.filter(isDone).length;
      return {
        open: tasks.length - more,
        ...(known && { done: known.tasks.length + more }),
        ...((isPart || isLoading || known?.isPart) && { isPart: true }),
        ...(isLoading && { isLoading }),
      };
    },
    async tasks({ show }) {
      const { tasks, lists } = await open.read();
      const status = lists.find(({ id }) => id === show)?.status;
      const isClosed = status === 'done' || status === 'closed';
      const isIn = (task: Task) =>
        show === 'open' || show === 'done' || task.list === show;
      if (show !== 'done' && !isClosed)
        return tasks
          .filter((task) => !isDone(task) && isIn(task))
          .slice(0, MOST);
      const all = [...tasks.filter(isDone), ...(await done.read()).tasks];
      return [...new Map(all.map((task) => [task.id, task])).values()]
        .filter(isIn)
        .sort((a, b) => (b.completed ?? 0) - (a.completed ?? 0))
        .slice(0, MOST);
    },
    async fleetActivity() {
      if (!source.place.isPersonal || isOver) throw new NotDone('not-allowed');
      const page = valueOf(await source.list('fleetActivity', {}));
      if (isOver || page.next !== null) throw new NotDone('failed');
      return page.rows;
    },
    async fleetTask({ task, board, list }) {
      if (!source.place.isPersonal || isOver) throw new NotDone('not-allowed');
      const result = valueOf(await source.list('fleetTask', {
        task: String(task), board: String(board), list: String(list),
      }));
      const [row] = result.rows;
      if (isOver || !row || row.id !== task || row.kind !== 'fleetTask' || row.inTrash)
        throw new NotDone('deleted');
      return row.fields;
    },
    async read({ kind, id }): Promise<Task | null> {
      if (kind !== 'task') throw new NotDone('not-allowed');
      const answer = await source.read('task', String(id));
      return answer.is === 'gone' ? null : taskOf(valueOf(answer));
    },
    async taskTrash(): Promise<Trash> {
      const { tasks, partly } = await trash.read();
      const rows = tasks.slice(0, MOST).map(({ id, name }) => ({
        ...{ kind: 'task' as const, id, name },
        // The website doesn't say when.
        deleted_at: 0,
      }));
      return { rows, isPart: partly.size > 0 };
    },
  };
  return {
    async ask(name, value) {
      const answer = Object.hasOwn(answers, name) ? answers[name] : undefined;
      if (!answer) throw new NotDone('not-allowed');
      return answer(value as Record<string, unknown>);
    },
    renew(isClick) {
      for (const one of [open, done, trash]) one.renew(isClick);
    },
    stop() {
      isOver = true;
      for (const one of [open, done, trash]) one.stop();
    },
  };
}

/** For one opening of the page. The result forgets all that was read for it. */
export function openPlace(
  client: QueryClient,
  key: string,
  source: Source,
  /** An older answer is on the screen. It stays until all of the new one is there. */
  hasPrevious = false
) {
  const queryKey = [...tasksKey, key];
  const parts = () => void client.invalidateQueries({ queryKey });
  const asker = tasksIn(source, Date.now, parts, hasPrevious);
  const remove = addPlace(key, asker);
  return () => {
    remove();
    asker.stop();
    client.removeQueries({ queryKey });
    client.removeQueries({ queryKey: activityKey(key) });
  };
}
