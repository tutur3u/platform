import { describe, expect, test } from 'bun:test';
import {
  BLANK,
  Saver,
  type SaverState,
  type Written,
} from '../src/ui/routes/own-notes/saver';

const text = (words: string) =>
  JSON.stringify({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: words }] }],
  });
function setUp() {
  const kept = new Map<string, Written>();
  const calls: string[] = [];
  /** Every ID a note was to be added with. */
  const ids = new Set<string>();
  const states: SaverState[] = [];
  /** When set, the next save waits for `go`, or fails. */
  const next: { fails?: Error; waits?: Promise<void>; losesAnswer?: boolean } =
    {};
  const turn = async () => {
    const { waits, fails } = next;
    next.waits = next.fails = undefined;
    await waits;
    if (fails) throw fails;
  };
  /** It is kept, but nobody hears of it. */
  const lose = () => {
    if (!next.losesAnswer) return;
    next.losesAnswer = false;
    throw new Error('unknown');
  };
  const saver = new Saver(
    {
      add: async (id, fields) => {
        calls.push('add');
        ids.add(id);
        await turn();
        if (!kept.has(id)) kept.set(id, fields);
        lose();
        return kept.get(id)!;
      },
      change: async (id, fields) => {
        calls.push(`change ${Object.keys(fields)}`);
        await turn();
        const whole = { ...kept.get(id)!, ...fields };
        kept.set(id, whole);
        lose();
        return whole;
      },
    },
    (state) => states.push(state)
  );
  return {
    saver,
    kept,
    calls,
    ids,
    states,
    next,
    first: () => [...kept.values()][0],
  };
}

describe('saving a note by itself', () => {
  test('an empty note is never added', async () => {
    const { saver, calls } = setUp();
    saver.write({ title: '  ', read: () => BLANK });
    expect(await saver.flush()).toBe(true);
    expect(calls).toEqual([]);
  });
  test('the first letter adds it, what comes after changes only what is new', async () => {
    const { saver, kept, calls } = setUp();
    saver.write({ title: 'A' });
    await saver.flush();
    saver.write({ read: () => text('hello') });
    await saver.flush();
    saver.write({ title: 'A' });
    await saver.flush();
    expect(calls).toEqual(['add', 'change content']);
    expect([...kept.values()]).toEqual([
      { title: 'A', content: text('hello') },
    ]);
  });
  test('it saves about a second after the last key, without being asked', async () => {
    const { saver, kept, first } = setUp();
    saver.write({ title: 'A' });
    await Bun.sleep(600);
    saver.write({ title: 'AB' });
    await Bun.sleep(600);
    expect(kept.size).toBe(0);
    await Bun.sleep(600);
    expect(first()?.title).toBe('AB');
  });
  test('what is written during a save is saved after it, and never as a second note', async () => {
    const { saver, kept, calls, next } = setUp();
    let go = () => {};
    next.waits = new Promise((done) => {
      go = done;
    });
    saver.write({ title: 'A' });
    const first = saver.flush();
    await Bun.sleep(1);
    saver.write({ title: 'AB' });
    const others = [saver.flush(), saver.flush()];
    go();
    expect(await Promise.all([first, ...others])).toEqual([true, true, true]);
    expect(calls).toEqual(['add', 'change title']);
    expect([...kept.values()].map(({ title }) => title)).toEqual(['AB']);
  });
  test('nobody who waits hears yes before the last save worked', async () => {
    const { saver, first, next } = setUp();
    let go = () => {};
    next.waits = new Promise((done) => {
      go = done;
    });
    saver.write({ title: 'A' });
    const one = saver.flush();
    await Bun.sleep(1);
    saver.write({ title: 'AB' });
    const others = [saver.flush(), saver.flush()];
    // The first save has taken its turn, so this is for the second.
    next.fails = new Error('locked');
    go();
    expect(await Promise.all([one, ...others])).toEqual([false, false, false]);
    expect(first()?.title).toBe('A');
    expect(saver.state).toMatchObject({ waits: true, saving: false });
    expect(await saver.flush(true)).toBe(true);
    expect(first()?.title).toBe('AB');
  });
  test('a new note has its ID before it is added', async () => {
    const { saver, ids } = setUp();
    const { own } = saver;
    saver.write({ title: 'A' });
    await saver.flush();
    expect([...ids]).toEqual([own]);
    expect(saver.own).toBe(own);
    saver.open();
    expect(saver.own).not.toBe(own);
  });
  test('a failed save is told, kept, and only tried again when asked or when more is written', async () => {
    const { saver, first, ids, calls, next, states } = setUp();
    next.fails = new Error('full');
    saver.write({ title: 'A' });
    expect(await saver.flush()).toBe(false);
    expect(states.at(-1)).toMatchObject({
      waits: true,
      saving: false,
      failure: new Error('full'),
    });
    expect(await saver.flush()).toBe(false);
    expect(calls).toEqual(['add']);
    expect(await saver.flush(true)).toBe(true);
    expect(calls).toEqual(['add', 'add']);
    expect(ids.size).toBe(1);
    expect(first()?.title).toBe('A');
    expect(states.at(-1)).toEqual({
      id: [...ids][0],
      waits: false,
      saving: false,
      failure: undefined,
    });
  });
  test('a note that was added although the answer got lost is not added twice', async () => {
    const { saver, kept, ids, calls, next } = setUp();
    next.losesAnswer = true;
    saver.write({ title: 'A' });
    expect(await saver.flush()).toBe(false);
    saver.write({ title: 'AB' });
    expect(await saver.flush()).toBe(true);
    expect(calls).toEqual(['add', 'add', 'change title']);
    expect([...kept]).toEqual([
      [[...ids][0]!, { title: 'AB', content: BLANK }],
    ]);
  });
  test('a new note that was emptied after a lost answer is emptied there too', async () => {
    const { saver, kept, next } = setUp();
    next.losesAnswer = true;
    saver.write({ title: 'A' });
    await saver.flush();
    saver.write({ title: '' });
    expect(await saver.flush()).toBe(true);
    expect([...kept.values()]).toEqual([{ title: '', content: BLANK }]);
  });
  test('after two lost answers, of which only the second was kept, the first text typed again is what is kept', async () => {
    const { saver, kept, next, states } = setUp();
    saver.write({ title: 'one', read: () => text('one') });
    await saver.flush();
    next.fails = new Error('unknown');
    saver.write({ title: 'two', read: () => text('two') });
    expect(await saver.flush()).toBe(false);
    next.losesAnswer = true;
    saver.write({ title: 'three', read: () => text('three') });
    expect(await saver.flush()).toBe(false);
    expect(states.at(-1)).toMatchObject({ waits: true });
    saver.write({ title: 'one', read: () => text('one') });
    expect(await saver.flush()).toBe(true);
    expect([...kept.values()]).toEqual([
      { title: 'one', content: text('one') },
    ]);
  });
  test('who discards after a lost answer can look up what is there', async () => {
    const { saver, kept, next } = setUp();
    expect(saver.mayBe).toBeUndefined();
    next.losesAnswer = true;
    saver.write({ title: 'A' });
    await saver.flush();
    expect(saver.state.id).toBeUndefined();
    expect(kept.has(saver.mayBe!)).toBe(true);
    saver.open();
    expect(saver.mayBe).toBeUndefined();
  });
  test('trying again keeps the failure in sight until it worked', async () => {
    const { saver, next, states } = setUp();
    next.fails = new Error('locked');
    saver.write({ title: 'A' });
    await saver.flush();
    states.length = 0;
    next.fails = new Error('locked');
    expect(await saver.flush(true)).toBe(false);
    expect(states.every(({ failure }) => failure !== undefined)).toBe(true);
    expect(await saver.flush(true)).toBe(true);
    expect(saver.state.failure).toBeUndefined();
  });
  test('a text that cannot be read does not pass for saved', async () => {
    const { saver } = setUp();
    saver.write({
      read: () => {
        throw new Error('broken');
      },
    });
    expect(await saver.flush()).toBe(false);
  });
  test('opening another note drops nothing that was saved and brings nothing along', async () => {
    const { saver, kept, ids } = setUp();
    saver.write({ title: 'A', read: () => text('one') });
    await saver.flush();
    saver.open();
    saver.write({ title: 'B' });
    await saver.flush();
    expect([...kept.values()]).toEqual([
      { title: 'A', content: text('one') },
      { title: 'B', content: BLANK },
    ]);
    expect(ids.size).toBe(2);
  });
  test('it knows its own note again, whatever the order inside', async () => {
    const { saver } = setUp();
    saver.open({ id: 'x', title: 'A', content: '{"type":"doc","content":[]}' });
    expect(
      saver.holds({ title: 'A', content: '{"content":[],"type":"doc"}' })
    ).toBe(true);
    expect(saver.holds({ title: 'A', content: text('else') })).toBe(false);
    expect(saver.holds({ title: 'B', content: BLANK })).toBe(false);
  });
  test('nothing is saved while the changes are being thrown away', async () => {
    const { saver, kept, next } = setUp();
    saver.write({ read: () => text('one') });
    await saver.flush();
    next.fails = new Error('locked');
    saver.write({ read: () => text('two') });
    expect(await saver.flush()).toBe(false);
    await saver.hold();
    expect(await saver.flush(true)).toBe(false);
    expect([...kept.values()][0]!.content).toBe(text('one'));
    // Nobody could say what is kept, so the changes stay and can be saved.
    saver.release();
    expect(await saver.flush(true)).toBe(true);
    expect([...kept.values()][0]!.content).toBe(text('two'));
  });
  test('a late answer does not land in the note that is open by then', async () => {
    for (const fails of [undefined, new Error('locked')]) {
      const { saver, kept, next } = setUp();
      let go = () => {};
      next.waits = new Promise<void>((done) => {
        go = done;
      });
      next.fails = fails;
      saver.write({ read: () => text('old') });
      const saving = saver.flush();
      await Bun.sleep(1);
      saver.open({ id: 'other', title: 'Other', content: text('other') });
      go();
      await saving;
      expect(saver.state).toMatchObject({ id: 'other', failure: undefined });
      expect(saver.holds({ title: 'Other', content: text('other') })).toBe(
        true
      );
      expect(kept.has('other')).toBe(false);
    }
  });
});

test('late discard preserves newer title and body and releases its own hold', async () => {
  const { saver, next, first } = setUp();
  saver.write({ title: 'old', read: () => text('old') });
  await saver.flush();
  next.fails = new Error('locked');
  saver.write({ title: 'failed' });
  expect(await saver.flush()).toBe(false);
  const reading = Promise.withResolvers<void>();
  const reply = Promise.withResolvers<void>();
  let replaced = false;
  const discard = saver.discard(
    () => {
      reading.resolve();
      return reply.promise;
    },
    () => {
      replaced = true;
    }
  );
  await reading.promise;
  saver.write({ title: 'new', read: () => text('new body') });
  reply.resolve();
  await discard;
  expect(replaced).toBe(false);
  expect(await saver.flush()).toBe(true);
  expect(first()).toEqual({ title: 'new', content: text('new body') });
});

test('an older discard cannot release a newer hold', async () => {
  const { saver } = setUp();
  saver.write({ title: 'pending' });
  const started = Promise.withResolvers<void>();
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  const old = saver.discard(
    () => {
      started.resolve();
      return first.promise;
    },
    () => {
      throw new Error('stale discard');
    }
  );
  await started.promise;
  const newer = saver.discard(
    () => second.promise,
    () => saver.open()
  );
  first.resolve();
  await old;
  expect(await saver.flush(true)).toBe(false);
  second.resolve();
  await newer;
  expect(saver.state.waits).toBe(false);
});
