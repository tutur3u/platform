import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  act,
  busy,
  command,
  reconcile,
  viewOf,
  type TrackerHost,
} from '../src/main/habits/pomodoro.ts';
import {
  append,
  historyOf,
  ordinary,
  type History,
} from '../src/main/habits/time-history.ts';
import { emptyTracker, trackerFile } from '../src/main/habits/tracker-file.ts';
import { change, emptyBook, localDay, totals } from '../src/shared/habits.ts';
import { minute, standard } from '../src/shared/pomodoro.ts';

const start = new Date(2026, 11, 29, 23, 50);
const after = (min: number) => new Date(start.getTime() + min * minute);
const begin = { type: 'begin', linked: true, settings: standard };
function fixture(): TrackerHost {
  return {
    book: emptyBook(),
    loaded: { state: emptyTracker(), revision: 'new', unreadable: false },
    valid: () => true,
    canLink: () => true,
    saveBook: async () => {},
    save: async (_, state) => ({
      state: structuredClone(state),
      revision: randomUUID(),
      unreadable: false,
    }),
  };
}

test('crash after the single book write recovers exactly once, even across midnight and after undo', async () => {
  const host = fixture();
  let writes = 0;
  host.saveBook = async () => {
    writes++;
  };
  await act(host, begin, start);
  const id = host.loaded.state.plan.run!.id;
  const save = host.save;
  host.save = async (before, state) => {
    if (state.pending) return save(before, state);
    throw new Error('interrupted');
  };
  await assert.rejects(reconcile(host, after(200)), /interrupted/);
  assert.equal(writes, 1);
  assert.deepEqual([...totals(host.book, 'focus').values()], [10, 15]);
  host.save = save;
  await reconcile(host, after(300));
  assert.equal(writes, 1);
  assert.equal(host.book.entries.length, 2);
  assert.equal(viewOf(host, 'read').history.length, 1);
  await act(host, { type: 'undo', linked: true, id }, after(300));
  assert.equal(host.book.entries.length, 0);
  assert.equal(await reconcile(host, after(400)), false);
  assert.deepEqual(viewOf(host, 'read').history, []);
});

test('only the precise log that Habits would undo can be removed', async () => {
  const host = fixture();
  await act(host, begin, start);
  await reconcile(host, after(26));
  const first = viewOf(host, 'a').history[0]!;
  host.book = change(
    host.book,
    { type: 'add', habit: 'focus', day: localDay(after(26)), value: 10 },
    after(27),
    'another'
  );
  assert.equal(
    viewOf(host, 'b').history.find((e) => e.id === first.id)?.undo,
    false
  );
  await assert.rejects(
    act(host, { type: 'undo', id: first.id, linked: true }, after(28))
  );
  assert.equal(host.book.entries.length, 3);
  assert.equal(host.book.entries.at(-1)?.id, 'another');
});

test('a full day leaves no partial credit and can be kept locally instead', async () => {
  const host = fixture();
  host.book = change(
    host.book,
    { type: 'add', habit: 'focus', day: localDay(start), value: 1440 },
    start,
    'full'
  );
  await act(host, begin, start);
  await reconcile(host, after(25));
  assert.equal(host.book.entries.length, 1);
  assert.equal(viewOf(host, 'read').pending, true);
  const manual = {
    type: 'manual',
    id: null,
    start: start.getTime(),
    end: after(25).getTime(),
    note: '',
  };
  await assert.rejects(act(host, manual, after(26)));
  await act(
    host,
    { ...manual, start: after(25).getTime(), end: after(26).getTime() },
    after(26)
  );
  const adjacent = host.loaded.state.sessions[0]!;
  await assert.rejects(act(host, { ...manual, id: adjacent.id }, after(26)));
  await act(host, { type: 'keep' }, after(26));
  assert.equal(host.loaded.state.sessions.length, 2);
  assert.equal(
    host.loaded.state.sessions.filter((s) => s.kind === 'focus').length,
    1
  );
  await assert.rejects(act(host, { type: 'keep' }, after(26)));
  assert.equal(host.loaded.state.pending, null);
  await act(host, { type: 'start', linked: false }, after(27));
  assert.ok(busy(host.loaded.state));
});

test('the same timer excludes competing starts, and skipped or reset blocks never log', async () => {
  const host = fixture();
  await act(host, { type: 'start', linked: true }, start);
  await assert.rejects(act(host, begin, start));
  await act(host, { type: 'cancel' }, start);
  await act(host, begin, start);
  await assert.rejects(act(host, { type: 'start', linked: false }, start));
  await act(host, { type: 'pause' }, after(1));
  await act(host, { type: 'skip' }, after(10));
  await act(host, begin, after(11));
  await reconcile(host, after(20));
  await act(host, begin, after(21));
  await act(host, { type: 'reset' }, after(22));
  await reconcile(host, after(500));
  assert.deepEqual(viewOf(host, 'read').history, []);
});

test('unlinked timer and focus sessions survive reload, never write Habits and support exact undo', async () => {
  const host = fixture();
  host.canLink = () => false;
  await act(host, { type: 'start', linked: false }, start);
  const reload = fixture();
  reload.loaded = structuredClone(host.loaded);
  await act(reload, { type: 'stop' }, after(17));
  await act(reload, { ...begin, linked: false }, after(18));
  await reconcile(reload, after(77));
  const { history } = viewOf(reload, 'read');
  assert.deepEqual(
    history.map((e) => e.minutes),
    [25, 17]
  );
  await act(
    reload,
    { type: 'undo', linked: false, id: history[1]!.id },
    after(78)
  );
  assert.equal(reload.loaded.state.sessions[0]?.id, history[0]?.id);
  assert.deepEqual(reload.book.entries, []);
});

test('the 1001st unlinked session rolls older detail into local day totals without losing minutes', () => {
  let history: History = { sessions: [], folded: [] };
  for (let i = 0; i < 1002; i++)
    history = append(
      history,
      ordinary(randomUUID(), start.getTime(), after(25).getTime())
    );
  assert.equal(history.sessions.length, 1000);
  assert.deepEqual(
    history.folded.map((d) => d.minutes),
    [20, 30]
  );
  assert.equal(
    historyOf(emptyBook(), history).reduce((n, e) => n + e.minutes, 0),
    25050
  );
});

test('unreadable tracker is left alone until explicit replacement, Habits still works', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'timer-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  let current = true;
  const files = trackerFile(
    folder,
    'guest',
    {
      encryptStringAsync: async (text) => Buffer.from(text),
      decryptStringAsync: async (bytes) => ({ result: bytes.toString() }),
    },
    () => current
  );
  assert.equal((await files.load()).unreadable, false);
  const path = join(folder, 'pomodoro-guest');
  writeFileSync(path, 'bad');
  const host = fixture();
  host.loaded = await files.load();
  host.save = files.save;
  assert.equal(viewOf(host, 'read').unreadable, true);
  assert.deepEqual(host.loaded.state, emptyTracker());
  await assert.rejects(act(host, begin, start));
  host.book = change(host.book, { type: 'start' }, start, 'normal');
  await act(host, { type: 'stop' }, after(3));
  assert.equal(host.book.entries[0]?.value, 3);
  assert.equal(readFileSync(path, 'utf8'), 'bad');
  await act(host, { type: 'replace' }, after(4));
  await act(host, begin, after(5));
  assert.deepEqual(await files.load(), host.loaded);
  current = false;
  await assert.rejects(files.load());
});

test('no renderer clock, forged run id or unvalidated minutes can enter storage', () => {
  for (const input of [
    null,
    {},
    [],
    { ...begin, id: 'fake' },
    { ...begin, linked: 1 },
    { ...begin, settings: { ...standard, cycles: 0 } },
    { type: 'stop', end: 50 },
    { type: 'skip', minutes: 20 },
  ])
    assert.throws(() => command(input));
});

test('a legacy ordinary timer wins overlapping minutes exactly once', async () => {
  const host = fixture();
  await act(host, begin, start);
  host.book = change(host.book, { type: 'start' }, after(8), 'legacy');
  await reconcile(host, after(30));
  assert.equal(host.loaded.state.overlap, true);
  assert.equal(busy(host.loaded.state), false);
  await act(host, { type: 'stop' }, after(30));
  assert.equal(
    viewOf(host, 'read').history.reduce((n, e) => n + e.minutes, 0),
    30
  );
});

test('manual entries retain identity through edits, validate intervals and delete independently', async () => {
  const host = fixture();
  const entry = {
    type: 'manual',
    id: null,
    start: start.getTime(),
    end: after(16).getTime(),
    note: '  Planning  ',
  };
  await act(host, entry, after(18));
  const first = viewOf(host, 'one').history[0]!;
  assert.equal(first.manual?.note, 'Planning');
  assert.equal(first.minutes, 16);
  assert.equal(first.linked, false);
  await act(
    host,
    { ...entry, id: first.id, end: after(18).getTime(), note: 'Revised' },
    after(20)
  );
  const edited = viewOf(host, 'two').history;
  assert.equal(edited.length, 1);
  assert.equal(edited[0]?.id, first.id);
  assert.equal(edited[0]?.manual?.note, 'Revised');
  assert.equal(edited[0]?.minutes, 18);
  for (const invalid of [
    { start: entry.end },
    { end: after(25).getTime() },
    { note: 'a'.repeat(501) },
    { id: randomUUID() },
    { linked: true },
  ])
    await assert.rejects(act(host, { ...entry, ...invalid }, after(21)));
  await act(host, { type: 'undo', linked: false, id: first.id }, after(22));
  assert.deepEqual(viewOf(host, 'three').history, []);
  assert.deepEqual(host.book.entries, []);
});

test('a paused partial minute is never double credited when an older app started a stopwatch', async () => {
  for (const wake of [10.25, 12]) {
    const host = fixture();
    await act(host, { ...begin, settings: { ...standard, focus: 1 } }, start);
    await act(host, { type: 'pause' }, after(0.5));
    await act(host, { type: 'resume' }, after(10));
    host.book = change(
      host.book,
      { type: 'start' },
      after(10 + 5 / 60),
      'legacy'
    );
    await reconcile(host, after(wake));
    assert.deepEqual(viewOf(host, 'after').history, []);
    assert.equal(host.loaded.state.overlap, true);
    assert.equal(host.book.started, after(10 + 5 / 60).getTime());
  }
});

test('manual intervals cannot overlap on add or edit. Adjacent sessions are allowed', async () => {
  const host = fixture();
  const manual = {
    type: 'manual',
    id: null,
    start: start.getTime(),
    end: after(10).getTime(),
    note: '',
  };
  await act(host, manual, after(11));
  await assert.rejects(act(host, manual, after(11)));
  await act(
    host,
    { ...manual, start: after(10).getTime(), end: after(20).getTime() },
    after(21)
  );
  await assert.rejects(
    act(host, { ...manual, id: host.loaded.state.sessions[1]!.id }, after(21))
  );
  await act(
    host,
    { ...manual, id: host.loaded.state.sessions[0]!.id, note: 'updated' },
    after(21)
  );
  await act(host, { type: 'start', linked: true }, after(22));
  await assert.rejects(
    act(
      host,
      { ...manual, start: after(22).getTime(), end: after(24).getTime() },
      after(25)
    )
  );
});

test('correct a linked stopwatch after long sleep or a day at capacity', async () => {
  for (const full of [true, false]) {
    const host = fixture();
    if (full)
      host.book = change(
        host.book,
        { type: 'add', habit: 'focus', day: localDay(start), value: 1440 },
        start,
        'full'
      );
    await act(host, { type: 'start', linked: true }, start);
    const wake = after(full ? 30 : 1500);
    await assert.rejects(act(host, { type: 'stop' }, wake));
    await act(
      host,
      { type: 'correct', day: localDay(wake), minutes: 10 },
      wake
    );
    assert.equal(host.book.started, null);
    assert.equal(totals(host.book, 'focus').get(localDay(wake)), 10);
  }
});

test('a confirmation to replace unreadable history does not apply to a different file', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'unreadable-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const path = join(folder, 'pomodoro-owner');
  const files = trackerFile(
    folder,
    'owner',
    {
      decryptStringAsync: async () => {
        throw new Error('unreadable');
      },
      encryptStringAsync: async (text) => {
        writeFileSync(path, 'new file');
        return Buffer.from(text);
      },
    },
    () => true
  );
  writeFileSync(path, 'old');
  const previous = await files.load();
  assert.equal(previous.unreadable, true);
  await assert.rejects(files.save(previous, emptyTracker(), true));
  assert.equal(readFileSync(path, 'utf8'), 'new file');
});

test('a backdated manual entry folds by date rather than insertion order', () => {
  const sessions = Array.from({ length: 1000 }, () =>
    ordinary(randomUUID(), start.getTime(), after(1).getTime())
  );
  const early = ordinary(
    randomUUID(),
    after(-1440).getTime(),
    after(-1430).getTime()
  );
  const result = append({ sessions, folded: [] }, early);
  assert.deepEqual(result.sessions, sessions);
  assert.deepEqual(result.folded, early.days);
});

test('two accounts and a guest each reopen only their own local history', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'owners-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const keys = {
    encryptStringAsync: async (text: string) => Buffer.from(text),
    decryptStringAsync: async (data: Buffer) => ({ result: data.toString() }),
  };
  for (const owner of ['first', 'second', 'guest']) {
    const file = trackerFile(folder, owner, keys, () => true);
    const opened = await file.load();
    assert.equal(opened.state.sessions.length, 0);
    await file.save(opened, {
      ...opened.state,
      sessions: [
        {
          ...ordinary(randomUUID(), start.getTime(), after(5).getTime()),
          note: owner,
        },
      ],
    });
  }
  for (const owner of ['guest', 'first', 'second']) {
    const opened = await trackerFile(folder, owner, keys, () => true).load();
    assert.deepEqual(
      opened.state.sessions.map((s) => s.note),
      [owner]
    );
  }
});

test('reconciliation notifies once and never later for a pending credit', async () => {
  const { trackerCommands } =
    await import('../src/main/habits/tracker-commands.ts');
  const host = fixture();
  const events: string[] = [];
  const run = (date: Date) =>
    trackerCommands(
      host,
      { name: 'timer.read', value: {} },
      () => 'a',
      date,
      (_, event) => {
        if (event) events.push(event);
      }
    );
  host.book = change(
    host.book,
    { type: 'add', habit: 'focus', day: localDay(start), value: 1440 },
    start,
    'cap'
  );
  await act(host, begin, start);
  await run(after(30));
  await run(after(31));
  assert.ok(host.loaded.state.pending);
  host.book = change(
    host.book,
    { type: 'undo', habit: 'focus', day: localDay(start) },
    after(32),
    'undo'
  );
  await run(after(33));
  assert.equal(host.loaded.state.pending, null);
  assert.deepEqual(events, ['finished']);
});

test('stale reads and invalidation during encryption never change the next owner', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'session-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  let current = true;
  const files = trackerFile(
    folder,
    'one',
    {
      encryptStringAsync: async (text) => {
        current = false;
        return Buffer.from(text);
      },
      decryptStringAsync: async (bytes) => ({ result: bytes.toString() }),
    },
    () => current
  );
  const host = fixture();
  host.valid = () => current;
  host.save = files.save;
  const { trackerCommands } =
    await import('../src/main/habits/tracker-commands.ts');
  const answer = await trackerCommands(
    host,
    { name: 'timer.change', value: { action: begin, revision: 'old/new' } },
    () => 'new',
    start,
    () => {}
  );
  assert.deepEqual(answer, { ok: false, why: 'changed' });
  await assert.rejects(act(host, begin, start));
  current = true;
  assert.equal((await files.load()).revision, 'new');
});
