import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  act,
  reconcile,
  viewOf,
  type TrackerHost,
} from '../src/main/habits/pomodoro.ts';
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

test('linked intervals only guard overlap and a missing Habit immediately wins', async () => {
  const host = fixture();
  await act(host, { type: 'start', linked: true }, start);
  await act(host, { type: 'stop' }, after(5));
  const [i] = host.loaded.state.intervals;
  assert.deepEqual(Object.keys(i!).sort(), ['end', 'id', 'start']);
  assert.equal(viewOf(host, 'a').history.length, 1);
  assert.equal(viewOf(host, 'a').history[0]?.id, i!.id.slice(0, 36));
  const input = {
    type: 'manual',
    start: start.getTime(),
    end: after(5).getTime(),
    id: null,
    note: 'local',
  };
  await assert.rejects(act(host, input, after(6)));
  host.book = change(
    host.book,
    { type: 'undo', habit: 'focus', day: localDay(start) },
    after(7),
    'undo'
  );
  assert.equal(viewOf(host, 'b').history.length, 0);
  await act(host, input, after(8));
  assert.deepEqual(host.loaded.state.intervals, []);
  assert.deepEqual(host.book.entries, []);
});

test('linked Pomodoro keeps only the newest 1000 intervals, prunes on open and never fabricates time', async () => {
  const host = fixture();
  const day = localDay(start);
  for (let n = 0; n < 1000; n++) {
    const id = randomUUID() + '-' + day;
    host.loaded.state.intervals.push({
      id,
      start: after(-n - 2).getTime(),
      end: after(-n - 1).getTime(),
    });
    host.book.entries.push({
      id,
      day,
      habit: 'focus',
      operation: 'add',
      value: 1,
      occurred_at: start.toISOString(),
    });
  }
  const oldest = host.loaded.state.intervals.at(-1)!.id;
  const full = {
    ...fixture(),
    book: structuredClone(host.book),
    loaded: structuredClone(host.loaded),
  };
  await act(full, { type: 'start', linked: true }, start);
  full.saveBook = async () => {
    throw new Error('interrupted');
  };
  await assert.rejects(act(full, { type: 'stop' }, after(20)), /interrupted/);
  await reconcile(full, after(21));
  assert.deepEqual(full.loaded.state.intervals, host.loaded.state.intervals);
  full.saveBook = async () => {};
  const { trackerCommands } =
    await import('../src/main/habits/tracker-commands.ts');
  const send = (revision: string, action: object) =>
    trackerCommands(
      full,
      { name: 'timer.change', value: { revision, action } },
      () => 'book',
      after(22),
      () => {}
    );
  const stopped = await send('book/' + full.loaded.revision, { type: 'stop' });
  assert.ok(stopped?.ok);
  const snapshot = stopped.value as ReturnType<typeof viewOf>;
  assert.equal(full.loaded.state.intervals.length, 1000);
  const undo = await send(snapshot.revision, {
    type: 'undo',
    linked: true,
    id: snapshot.history[0]!.id,
  });
  assert.ok(undo?.ok);
  assert.equal(full.book.entries.length, 1000);
  await act(host, begin, start);
  await reconcile(host, after(26));
  assert.equal(host.loaded.state.intervals.length, 1000);
  assert.ok(!host.loaded.state.intervals.some((i) => i.id === oldest));
  assert.equal(viewOf(host, 'before').history.length, 1001);
  assert.equal(host.book.entries.length, 1002);
  await assert.rejects(
    act(
      host,
      {
        type: 'manual',
        id: null,
        note: '',
        start: start.getTime(),
        end: after(5).getTime(),
      },
      after(30)
    )
  );
  const before = host.loaded;
  const unreadable = {
    ...host,
    get book(): typeof host.book {
      throw new Error('Book unavailable');
    },
  };
  await assert.rejects(reconcile(unreadable, after(30)));
  assert.equal(host.loaded, before);
  host.book = emptyBook();
  await reconcile(host, after(30));
  assert.deepEqual(host.loaded.state.intervals, []);
  assert.deepEqual(viewOf(host, 'after').history, []);
});

test('interrupting a paused break does not send a completion notification', async () => {
  const host = fixture();
  const { trackerCommands } =
    await import('../src/main/habits/tracker-commands.ts');
  await act(host, begin, start);
  await reconcile(host, after(25));
  await act(host, begin, after(26));
  await act(host, { type: 'pause' }, after(27));
  host.book = change(host.book, { type: 'start' }, after(28), 'legacy');
  const events: string[] = [];
  await trackerCommands(
    host,
    { name: 'timer.read', value: {} },
    () => 'a',
    after(30),
    (_, event) => {
      if (event) events.push(event);
    }
  );
  assert.deepEqual(events, []);
});

test('linked stopwatch survives interruption at each save boundary', async () => {
  for (const fault of ['stage', 'book', 'reply']) {
    const host = fixture();
    await act(host, { type: 'start', linked: true }, start);
    let book = host.book;
    if (fault === 'stage')
      host.save = async () => {
        throw new Error('stage');
      };
    host.saveBook = async (next) => {
      if (fault === 'book') throw new Error('book');
      book = next;
      throw new Error('reply');
    };
    await assert.rejects(
      act(host, { type: 'stop' }, after(5)),
      new RegExp(fault)
    );
    const opened = { ...fixture(), book, loaded: structuredClone(host.loaded) };
    await reconcile(opened, after(6));
    const input = {
      type: 'manual',
      id: null,
      start: start.getTime(),
      end: after(5).getTime(),
      note: '',
    };
    if (fault === 'reply') {
      assert.equal(viewOf(opened, 'a').history.length, 1);
      await assert.rejects(act(opened, input, after(6)));
      await act(
        opened,
        { ...input, start: after(5).getTime(), end: after(6).getTime() },
        after(6)
      );
      await assert.rejects(
        act(
          opened,
          { ...input, id: opened.loaded.state.sessions[0]!.id },
          after(7)
        )
      );
    } else {
      assert.equal(opened.book.started, start.getTime());
      assert.deepEqual(opened.loaded.state.intervals, []);
      await act(opened, { type: 'cancel' }, after(6));
      await act(opened, input, after(6));
    }
  }
});

test('partial undo releases only the removed day of a linked timer', async () => {
  const host = fixture();
  await act(host, { type: 'start', linked: true }, start);
  await act(host, { type: 'stop' }, after(20));
  assert.equal(host.loaded.state.intervals.length, 2);
  host.book = change(
    host.book,
    { type: 'undo', habit: 'focus', day: localDay(start) },
    after(21),
    'undo'
  );
  const input = {
    type: 'manual',
    id: null,
    start: start.getTime(),
    end: after(5).getTime(),
    note: '',
  };
  await act(host, input, after(22));
  await reconcile(host, after(23));
  assert.equal(host.loaded.state.intervals.length, 1);
  await assert.rejects(
    act(
      host,
      { ...input, start: after(11).getTime(), end: after(15).getTime() },
      after(24)
    )
  );
});

test('the start of a competing stopwatch decides whether a break finished', async () => {
  const { trackerCommands } =
    await import('../src/main/habits/tracker-commands.ts');
  for (const [competing, read, finished] of [
    [28, 29, false],
    [28, 32, false],
    [32, 33, true],
  ] as const) {
    const host = fixture();
    await act(host, begin, start);
    await reconcile(host, after(25));
    await act(host, begin, after(26));
    host.book = change(
      host.book,
      { type: 'start' },
      after(competing),
      'legacy'
    );
    const events: string[] = [];
    await trackerCommands(
      host,
      { name: 'timer.read', value: {} },
      () => 'a',
      after(read),
      (_, event) => {
        if (event) events.push(event);
      }
    );
    assert.deepEqual(events, finished ? ['finished'] : []);
    assert.equal(host.loaded.state.overlap, !finished);
  }
});

test('a credited minute crossing midnight guards its full tail after reopening', async () => {
  for (const focus of [false, true]) {
    const host = fixture();
    const from = after(9.5);
    const until = after(10.5);
    if (focus) {
      await act(host, { ...begin, settings: { ...standard, focus: 1 } }, from);
      await reconcile(host, until);
    } else {
      await act(host, { type: 'start', linked: true }, from);
      await act(host, { type: 'stop' }, until);
    }
    const opened = {
      ...fixture(),
      book: structuredClone(host.book),
      loaded: structuredClone(host.loaded),
    };
    await reconcile(opened, after(13));
    const input = {
      type: 'manual',
      id: null,
      note: '',
      start: after(10).getTime(),
      end: after(11).getTime(),
    };
    await assert.rejects(act(opened, input, after(13)));
    await act(
      opened,
      { ...input, start: until.getTime(), end: after(11.5).getTime() },
      after(13)
    );
    const id = opened.loaded.state.sessions[0]!.id;
    await assert.rejects(act(opened, { ...input, id }, after(13)));
    const linked = viewOf(opened, 'a').history.find((r) => r.linked)!;
    await act(opened, { type: 'undo', id: linked.id, linked: true }, after(14));
    await act(opened, { ...input, id }, after(15));
    assert.deepEqual(opened.loaded.state.intervals, []);
  }
});

test('a pending paused block keeps its dates through two failed writes and travel', async (t) => {
  const old = process.env.TZ;
  t.after(() => {
    if (old === undefined) delete process.env.TZ;
    else process.env.TZ = old;
  });
  process.env.TZ = 'Etc/UTC';
  const from = new Date('2026-12-29T23:58:30Z');
  const at = (m: number) => new Date(from.getTime() + m * minute);
  const folder = mkdtempSync(join(tmpdir(), 'pending-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = trackerFile(
    folder,
    'guest',
    {
      encryptStringAsync: async (text) => Buffer.from(text),
      decryptStringAsync: async (data) => ({ result: data.toString() }),
    },
    () => true
  );
  const host = fixture();
  host.save = file.save;
  await act(host, begin, from);
  await act(host, { type: 'pause' }, at(2));
  await act(host, { type: 'resume' }, at(12));
  host.saveBook = async () => {
    throw new Error('book failed');
  };
  await assert.rejects(reconcile(host, at(36)), /book failed/);
  process.env.TZ = 'Asia/Ho_Chi_Minh';
  const retry = { ...host, loaded: await file.load() };
  assert.deepEqual(retry.loaded.state.pending?.first, [
    from.getTime(),
    at(12).getTime(),
  ]);
  await assert.rejects(reconcile(retry, at(37)), /book failed/);
  const reopened = { ...fixture(), loaded: await file.load(), save: file.save };
  await reconcile(reopened, at(38));
  assert.deepEqual(
    [...totals(reopened.book, 'focus')],
    [
      ['2026-12-29', 2],
      ['2026-12-30', 23],
    ]
  );
  const settled = await file.load();
  assert.equal(settled.state.pending, null);
  assert.deepEqual(
    settled.state.intervals.map((i) => [i.start, i.end]),
    [
      [at(12).getTime(), at(35).getTime()],
      [from.getTime(), at(12).getTime()],
    ]
  );
  assert.equal(await reconcile(reopened, at(39)), false);
});

test('a failed book reply notifies once and permits separate retention only after reread', async () => {
  const { trackerCommands } =
    await import('../src/main/habits/tracker-commands.ts');
  for (const committed of [false, true]) {
    const host = fixture();
    let disk = host.book;
    let reads = 0;
    host.saveBook = async (book) => {
      if (committed) disk = book;
      throw new Error('lost reply');
    };
    host.reloadBook = async () => {
      reads++;
      return disk;
    };
    const events: string[] = [];
    const call = (name: string, value: object) =>
      trackerCommands(
        host,
        { name, value },
        () => 'book',
        after(30),
        (_, event) => {
          if (event) events.push(event);
        }
      );
    await act(host, begin, start);
    const answer = await call('timer.read', {});
    assert.ok(answer?.ok);
    const view = answer.value as ReturnType<typeof viewOf>;
    assert.equal(view.pending, !committed);
    assert.equal(reads, 1);
    if (!committed) {
      const kept = await call('timer.change', {
        revision: view.revision,
        action: { type: 'keep' },
      });
      assert.ok(kept?.ok);
      assert.equal(reads, 2);
      assert.ok(!('first' in host.loaded.state.sessions[0]!));
    }
    await call('timer.read', {});
    assert.equal(viewOf(host, 'now').history.length, 1);
    assert.equal(viewOf(host, 'now').history[0]!.linked, committed);
    assert.deepEqual(events, ['finished']);
  }
});

test('recovering a partial undo after credit preserves only the surviving day', async () => {
  const host = fixture();
  await act(host, begin, start);
  const save = host.save;
  host.save = async (previous, state) => {
    if (!state.pending) throw new Error('lost cleanup');
    return save(previous, state);
  };
  await assert.rejects(reconcile(host, after(30)), /lost cleanup/);
  host.book = change(
    host.book,
    { type: 'undo', habit: 'focus', day: localDay(start) },
    after(31),
    'undo'
  );
  host.save = save;
  await reconcile(host, after(32));
  assert.deepEqual(
    host.loaded.state.intervals.map((i) => [i.start, i.end]),
    [[after(10).getTime(), after(25).getTime()]]
  );
  assert.equal(host.book.entries.length, 1);
});
