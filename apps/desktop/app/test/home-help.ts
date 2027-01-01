import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import type test from 'node:test';
import type { For, HomeSource } from '../src/main/home/home.ts';
import type { TaskRow } from '../src/main/home/read.ts';
import type { HomeState, Ticked } from '../src/shared/home.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { Home } = await import('../src/main/home/home.ts');
export const { setLocked } = await import('../src/main/lock/state.ts');

export const id = (end: number) =>
  `00000000-0000-4000-8000-${String(end).padStart(12, '0')}`;
export const MINE = { id: id(1), name: 'Mine', personal: true };
export const TEAM = { id: id(2), name: 'Team', personal: false };
export const NOON = new Date(2026, 11, 26, 12).getTime();
export const MINUTE = 60_000;

export const taskOf = (number: number, name = `Task ${number}`): TaskRow => ({
  ...{ id: id(number), name, due: null, own: null },
  board: { id: id(500), name: 'Board' },
  workspace: { id: MINE.id, name: 'Mine' },
});
export const settle = async () => {
  for (let i = 0; i < 20; i += 1)
    await new Promise((resolve) => setImmediate(resolve));
};

/** Home of Anna, in her own workspace, with an account that a test can hold. */
export async function aHome(t: test.TestContext, open = true) {
  const now = { time: NOON, mayAsk: true, isSeen: true, isLarge: false };
  const count = { changes: 0 };
  const asked: string[] = [];
  /** Whether each question may renew the sign-in. */
  const renews: boolean[] = [];
  let tasks = [taskOf(10), taskOf(11)];
  let rest: TaskRow[] = [];
  let total = 9;
  let all: TaskRow[] | null = null;
  let hold: Promise<void> | null = null;
  /** Only these questions wait, or all of them. */
  let holds: RegExp | null = null;
  let fault: Error | null = null;
  let faults: RegExp | null = null;
  let ticked: (task: TaskRow) => Promise<Ticked> = async () => 'done';
  const unread = [{ app: 'mail', count: 3 }];
  const answer = async <Value>(name: string, ask: For, value: () => Value) => {
    asked.push(`${name} ${ask.person} ${ask.library.name}`);
    renews.push(ask.mayRenew);
    if (hold && (holds?.test(name) ?? true)) await hold;
    if (fault && (faults?.test(name) ?? true)) throw fault;
    return value();
  };
  const source: HomeSource = {
    week: (ask) =>
      answer('week', ask, () => {
        const start = new Date(now.time).toISOString();
        const row = { id: id(21), title: 'Trip', start, end: start };
        return { rows: [{ ...row, colour: 'blue' }], total: 3 };
      }),
    finished: (ask) =>
      answer('finished', ask, () => {
        const at = new Date(now.time - MINUTE).toISOString();
        return { rows: [{ at }], total: 1 };
      }),
    events: (ask) =>
      answer('events', ask, () => {
        const title = `${ask.person} in ${ask.library.name}`;
        const start = new Date(now.time).toISOString();
        const row = { id: id(20), title, start, end: start, colour: 'red' };
        return { rows: [row], total: 1 };
      }),
    chats: (ask) =>
      answer('chats', ask, () => {
        const row = { id: id(30), title: 'Trip', at: '2026-12-25T00:00:00Z' };
        return { rows: [row], total: 1 };
      }),
    tasks: {
      list: (ask) =>
        answer('tasks', ask, () => ({
          ...{ rows: tasks, rest, total, isLarge: now.isLarge },
        })),
      all: (ask) =>
        answer('all', ask, () => {
          const rows = all ?? [...tasks, ...rest];
          return { rows, total: Math.max(total, rows.length) };
        }),
      tick: (task) => {
        asked.push(`tick ${task.name}`);
        return ticked(task);
      },
    },
  };
  const home = new Home({
    ...{ source, name: () => 'Anna', unread: () => unread },
    changed: () => (count.changes += 1),
    mayAsk: () => now.mayAsk,
    isSeen: () => now.isSeen,
    clock: () => now.time,
  });
  t.after(() => {
    home.close();
    setLocked(false);
  });
  if (open) {
    home.belongsTo('anna');
    home.opens(MINE);
    await settle();
  }
  const known = (part: keyof HomeState) => {
    const found = home.state?.[part];
    assert.ok(found && typeof found === 'object' && 'status' in found);
    assert.equal(found.status, 'known');
    return found as Extract<HomeState['tasks'], { status: 'known' }>;
  };
  return {
    ...{ home, now, asked, renews, unread },
    agenda: () => {
      const part = home.state?.agenda;
      return part?.status === 'known' ? part.rows[0]?.title : part?.status;
    },
    tasks: () => known('tasks').rows,
    taskPart: () => known('tasks'),
    setTasks: (next: TaskRow[]) => (tasks = next),
    setRest: (next: TaskRow[]) => (rest = next),
    /** What the full list has. Without it, no more than the short one. */
    setAll: (next: TaskRow[]) => (all = next),
    setTotal: (next: number) => (total = next),
    /** Every question fails so, or only these. */
    setFault(next: Error | null, only: RegExp | null = null) {
      fault = next;
      faults = only;
    },
    setTick: (next: typeof ticked) => (ticked = next),
    /** Holds every answer. Returns what lets them go. */
    holdAll(only: RegExp | null = null) {
      holds = only;
      let go = () => {};
      hold = new Promise<void>((resolve) => {
        go = () => {
          hold = null;
          resolve();
        };
      });
      return go;
    },
    async later(ms = MINUTE) {
      now.time += ms;
      void home.look();
      await settle();
    },
  };
}
