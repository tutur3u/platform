import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestContext } from 'node:test';
import { habitsTable } from '../src/main/habits/table.ts';
import type { PhaseEvent, Watch } from '../src/main/habits/tracker-commands.ts';
import { type Book, localDay } from '../src/shared/habits.ts';
import { minute, standard } from '../src/shared/pomodoro.ts';
import type { TrackerView } from '../src/shared/time-tracker.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
export const clocks = await import('../src/main/habits/tracker-clock.ts');
export const { trackerClock, windowOr } = clocks;
export const { openChosen } = await import('../src/main/chosen-place.ts');
export const { setLocked } = await import('../src/main/lock/state.ts');

export const start = new Date(2026, 11, 29, 9, 0);
export const day = localDay(start);
export type Shown = { book: Book; revision: string };
/** Long enough for all that a look of the alarm waits for. */
export const settle = async () => {
  for (let i = 0; i < 20; i++)
    await new Promise((resolve) => setImmediate(resolve));
};

/** Track, Habits and Home on one made-up folder, as the app wires them. */
export function open(
  t: TestContext,
  apis: ('Date' | 'setTimeout')[] = ['Date']
) {
  const folder = mkdtempSync(join(tmpdir(), 'track-habits-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  t.mock.timers.enable({ apis, now: start });
  const at = (minutes: number) =>
    t.mock.timers.setTime(start.getTime() + minutes * minute);
  const state = {
    person: null as string | null,
    place: 'account' as 'mac' | 'account' | null,
    keys: 0,
    /** How often the alarm of the open and the other place has been set. */
    looks: [0, 0] as [number, number],
    /** The clock, if a test has one. */
    relay: (() => {}) as Watch,
    /** Which use of the key to read, counted down from here, fails. */
    fails: 0,
    /** Refuses to lock a text that this accepts. */
    refuses: (_text: string) => false,
    /** Runs while a text is being locked. */
    during: (_text: string) => {},
  };
  const events: PhaseEvent[] = [];
  const table = habitsTable(
    folder,
    {
      async encryptStringAsync(text) {
        state.keys++;
        if (state.refuses(text)) throw new Error('No key');
        state.during(text);
        return Buffer.from(text);
      },
      async decryptStringAsync(sealed) {
        state.keys++;
        if (state.fails && --state.fails === 0) throw new Error('No key');
        return { result: sealed.toString(), shouldReEncrypt: false };
      },
    },
    { person: () => state.person, actor: () => 'view' },
    () => true,
    async () => () => [
      { id: 'focus', wide: false },
      { id: 'water', wide: false },
    ],
    () => ({ place: () => state.place }),
    (plan, event, isElsewhere) => {
      state.looks[isElsewhere ? 1 : 0]++;
      if (event) events.push(event);
      state.relay(plan, event, isElsewhere);
    }
  );
  const run = async (name: string, value: object = {}) =>
    table.run(name, value, () => true, {} as never);
  const read = async <T>(name: string) => {
    const answer = await run(name);
    assert.ok(answer.ok, name);
    return answer.value as T;
  };
  const track = () => read<TrackerView>('timer.read');
  const habits = () => read<Shown>('habits.read');
  /** A change with the revision that the page has just read. */
  const change = async (name: string, action: object) => {
    const reads: Record<string, string> = {
      'timer.change': 'timer.read',
      'habits.change': 'habits.read',
      'home.log': 'home.cards',
    };
    const { revision } = await read<{ revision: string }>(reads[name] ?? '');
    return run(name, { revision, action });
  };
  const manual = async (from: number, to: number) => {
    const [start_, end] = [from, to].map((m) => start.getTime() + m * minute);
    const action = { type: 'manual', id: null, note: '', start: start_, end };
    return (await change('timer.change', action)).ok;
  };
  const files = () =>
    readdirSync(folder).filter((name) => name.startsWith('pomodoro-'));
  return {
    ...{ folder, table, at, state, events, run, track, habits, change },
    ...{ manual, files },
  };
}
export const begin = { type: 'begin', linked: true, settings: standard };
export const ok = async (answer: ReturnType<ReturnType<typeof open>['run']>) =>
  assert.equal((await answer).ok, true);
