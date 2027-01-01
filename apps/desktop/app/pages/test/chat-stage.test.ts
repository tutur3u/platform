import { expect, test } from 'bun:test';
import { dirname } from 'node:path';
import { applyPose, type Body, REST } from '../src/ui/routes/chat/stage/body';
import { createKeeper, makeView } from '../src/ui/routes/chat/stage/keeper';
import { createLoop, type Reason } from '../src/ui/routes/chat/stage/loop';
import { createMotion } from '../src/ui/routes/chat/stage/motion';
import { placeFor } from '../src/ui/routes/chat/stage/place';
import { stateOf } from '../src/ui/routes/chat/stage/state';

/** The same numbers in every run. */
function numbers(seed = 7) {
  let now = seed;
  return () => {
    now = (now * 16_807) % 2_147_483_647;
    return now / 2_147_483_647;
  };
}
const STEP = 1_000 / 30;
const far = (more: object) =>
  ({ change: 1, state: 'writing', text: '', ...more }) as never;

test('without an event it rests, and each state has one', () => {
  expect(stateOf(undefined)).toBe('resting');
  expect(stateOf({ failed: 'cancelled' })).toBe('resting');
  expect(stateOf({ failed: 'offline', far: far({}) })).toBe('resting');
  expect(stateOf({})).toBe('thinking');
  expect(stateOf({ far: far({ stages: ['thinking'] }) })).toBe('thinking');
  expect(stateOf({ far: far({ text: 'Bread' }) })).toBe('resting');
  expect(stateOf({ far: far({ stages: ['search'] }) })).toBe('tool');
  expect(stateOf({ far: far({ stages: ['search', 'context'] }) })).toBe(
    'thinking'
  );
  expect(stateOf({ far: far({ stages: ['search'], text: 'Bread' }) })).toBe(
    'resting'
  );
});

test('a lookup that is already over is no running tool', () => {
  for (const over of [{ tool: 'open' }, { count: 3 }])
    expect(
      stateOf({ far: far({ stages: [{ kind: 'search', ...over }] }) })
    ).toBe('thinking');
  const begun = { kind: 'search', elapsedMs: 12 };
  expect(stateOf({ far: far({ stages: [begun] }) })).toBe('tool');
});

test('it blinks 2 to 7 seconds apart, sometimes twice, and never in a pattern', () => {
  const motion = createMotion({ hasEyes: true, random: numbers() });
  const starts: number[] = [];
  let before = 0;
  let most = 0;
  for (let now = 0; now < 600_000; now += STEP) {
    const { blink } = motion.frame(now);
    if (blink > 0 && before === 0) starts.push(now);
    before = blink;
    most = Math.max(most, blink);
  }
  expect(most).toBeGreaterThan(0.7);
  expect(most).toBeLessThanOrEqual(1);
  const gaps = starts.slice(1).map((at, index) => at - starts[index]!);
  const twice = gaps.filter((gap) => gap < 400);
  const others = gaps.filter((gap) => gap >= 400);
  expect(twice.length).toBeGreaterThan(3);
  expect(twice.length).toBeLessThan(others.length / 2);
  for (const gap of others) {
    expect(gap).toBeGreaterThan(2_000);
    expect(gap).toBeLessThan(7_600);
  }
  const rounded = others.map((gap) => Math.round(gap / 50));
  expect(new Set(rounded).size).toBeGreaterThan(rounded.length / 3);
  // No row of three comes back.
  const rows = rounded
    .slice(2)
    .map((_, at) => rounded.slice(at, at + 3).join());
  expect(new Set(rows).size).toBe(rows.length);
});

test('the eyes go first, the head follows less, and both come back to the reader', () => {
  const motion = createMotion({ hasEyes: true, random: numbers() });
  motion.frame(0);
  motion.look({ up: 0, right: 0.5 }, 0);
  let now = 0;
  const go = (ms: number) => {
    let pose = motion.frame(now);
    for (const end = now + ms; now < end;) pose = motion.frame((now += STEP));
    return pose;
  };
  const soon = go(100);
  expect(soon.eyes.right).toBeGreaterThan(soon.head.right * 2);
  const later = go(2_000);
  expect(later.head.right).toBeCloseTo(0.275, 2);
  expect(later.head.right + later.eyes.right).toBeCloseTo(0.5, 2);
  // The pointer lies still for longer than three seconds.
  const end = go(4_000);
  expect(end.head.right).toBeCloseTo(0, 2);
  expect(end.eyes.right).toBeCloseTo(0, 2);
});

test('without eyes that move, the head does more of it', () => {
  const at = (hasEyes: boolean) => {
    const motion = createMotion({ hasEyes, random: numbers() });
    motion.look({ up: 0.1, right: 0.4 }, 0);
    let pose = motion.frame(0);
    for (let now = 0; now < 2_500; now += STEP) pose = motion.frame(now);
    return pose.head.right;
  };
  expect(at(false)).toBeGreaterThan(at(true) * 1.4);
});

test('a state comes in about 300 ms, and a long gap makes no jump', () => {
  const motion = createMotion({ hasEyes: true, random: numbers() });
  motion.frame(0);
  motion.setState('thinking');
  let now = 0;
  for (; now < 150; now += STEP) motion.frame(now);
  const half = motion.frame(now).moods.thinking!;
  expect(half).toBeGreaterThan(0.3);
  expect(half).toBeLessThan(0.8);
  for (; now < 400; now += STEP) motion.frame(now);
  expect(motion.frame(now).moods.thinking).toBe(1);
  motion.setState('resting');
  // Hidden for a minute: only a short step is made up for.
  expect(motion.frame(now + 60_000).moods.thinking).toBeGreaterThan(0.6);
});

test('a body without any part takes every pose, and the head does the work of a missing neck', () => {
  const pose = { ...REST, head: { up: 0.1, right: 1, tilt: 0 }, blink: 1 };
  expect(() => applyPose({ mouth: {}, moods: {} }, pose)).not.toThrow();
  const turned: Record<string, number> = {};
  const part = (name: string) => (_up: number, right: number) => {
    turned[name] = right;
  };
  const body: Body = { head: part('head'), mouth: {}, moods: {} };
  applyPose(body, pose);
  expect(turned).toEqual({ head: 1 });
  applyPose({ ...body, neck: part('neck') }, pose);
  expect(turned.head! + turned.neck!).toBeCloseTo(1);
  expect(turned.neck).toBeGreaterThan(0);
});

/** Pictures that come only when the test says so. */
function screen() {
  let waiting: { id: number; run: (now: number) => void } | undefined;
  let ids = 0;
  let now = 0;
  const drawn: number[] = [];
  const loop = createLoop((at) => drawn.push(at), {
    ask(run) {
      waiting = { id: ++ids, run };
      return ids;
    },
    drop(id) {
      if (waiting?.id === id) waiting = undefined;
    },
  });
  return {
    loop,
    drawn,
    isAsking: () => waiting !== undefined,
    /** A screen of 60 pictures a second. */
    pass(ms: number) {
      for (const end = now + ms; now < end;) {
        now += 1_000 / 60;
        const next = waiting;
        waiting = undefined;
        next?.run(now);
      }
    },
  };
}

test('it draws about 30 pictures a second, and none at all while any reason stands', () => {
  const { loop, drawn, isAsking, pass } = screen();
  pass(1_000);
  expect(drawn).toEqual([]);
  loop.set('unseen', false);
  pass(1_000);
  expect(drawn.length).toBeGreaterThan(26);
  expect(drawn.length).toBeLessThan(33);
  for (const reason of ['hidden', 'unseen', 'lost'] as Reason[]) {
    loop.set(reason, true);
    expect(isAsking()).toBe(false);
    const before = drawn.length;
    loop.once();
    pass(1_000);
    expect(drawn.length).toBe(before);
    loop.set(reason, false);
    pass(100);
    expect(drawn.length).toBeGreaterThan(before);
  }
});

test('Reduce Motion lets one picture through and then nothing runs', () => {
  const { loop, drawn, isAsking, pass } = screen();
  loop.set('still', true);
  loop.set('unseen', false);
  pass(1_000);
  expect(drawn.length).toBe(1);
  expect(isAsking()).toBe(false);
  loop.once();
  pass(1_000);
  expect(drawn.length).toBe(2);
  loop.set('hidden', true);
  loop.once();
  pass(1_000);
  expect(drawn.length).toBe(2);
});

test('after its end nothing starts it again', () => {
  const { loop, drawn, pass } = screen();
  loop.set('unseen', false);
  loop.set('ended', true);
  loop.set('ended', false);
  loop.once();
  pass(500);
  expect(drawn).toEqual([]);
});

test('the figure stays for the next chat, and is freed when none shows it', async () => {
  let made = 0;
  let freed = 0;
  const keeper = createKeeper(async () => {
    made += 1;
    return { dispose: () => void (freed += 1) } as never;
  }, 20);
  const first = await keeper.take();
  keeper.give();
  expect(await keeper.take()).toBe(first);
  await Bun.sleep(40);
  expect([made, freed]).toEqual([1, 0]);
  keeper.give();
  await Bun.sleep(40);
  expect([made, freed]).toEqual([1, 1]);
  await keeper.take();
  expect(made).toBe(2);
});

test('no figure is no fault, and the next chat tries again', async () => {
  let tries = 0;
  const keeper = createKeeper(async () => {
    tries += 1;
    throw new Error('No 3D here');
  });
  expect(await keeper.take()).toBeNull();
  expect(await keeper.take()).toBeNull();
  expect(tries).toBe(2);
});

test('without the right file, none of the 3D code is loaded', async () => {
  const before = globalThis.window;
  let loads = 0;
  const load = async () => {
    loads += 1;
    return { createView: async () => ({}) as never };
  };
  const answer = (given: unknown) => {
    globalThis.window = { tuturuuu: { call: async () => given } } as never;
  };
  try {
    for (const given of [
      { ok: true, value: null },
      { ok: false, why: 'not-allowed' },
      { ok: true, value: 'text' },
    ]) {
      answer(given);
      expect(await makeView(load)).toBeNull();
    }
    expect(loads).toBe(0);
    answer({ ok: true, value: new Uint8Array([1]) });
    expect(await makeView(load)).not.toBeNull();
    expect(loads).toBe(1);
  } finally {
    globalThis.window = before;
  }
});

/** Everything that comes along with a file at once, without what it loads later. */
async function comesWith(start: string) {
  // `<Value>(` begins a tag in the one and a function in the other.
  const readers = {
    ts: new Bun.Transpiler({ loader: 'ts' }),
    tsx: new Bun.Transpiler({ loader: 'tsx' }),
  };
  const files = new Set<string>();
  const packages = new Set<string>();
  const follow = async (file: string) => {
    if (files.has(file)) return;
    files.add(file);
    if (!/\.tsx?$/.test(file)) return;
    const reader = file.endsWith('x') ? readers.tsx : readers.ts;
    for (const { path, kind } of reader.scanImports(
      await Bun.file(file).text()
    ))
      if (kind === 'import-statement') {
        if (path.startsWith('.'))
          await follow(Bun.resolveSync(path, dirname(file)));
        else packages.add(path);
      }
  };
  await follow(Bun.resolveSync(start, import.meta.dir));
  return { files: [...files], packages: [...packages] };
}
const is3D = (name: string) => /^(?:three|@pixiv)(?:\/|$)/.test(name);

test('the chat brings nothing of the figure along until it is asked for', async () => {
  const chat = await comesWith('../src/ui/routes/chat/index.tsx');
  expect(chat.packages.filter(is3D)).toEqual([]);
  const stage = chat.files.filter((file) => file.includes('/chat/stage/'));
  expect(stage.map((file) => file.split('/').at(-1)).sort()).toEqual([
    'index.tsx',
    'state.ts',
  ]);
  const small = await comesWith('../src/ui/routes/chat/stage/stage.tsx');
  expect(small.packages.filter(is3D)).toEqual([]);
  // The look finds it where it is.
  const view = await comesWith('../src/ui/routes/chat/stage/view.ts');
  expect(view.packages.filter(is3D)).toContain('three');
});

test('it stands beside the text or above the field, and in a small window nowhere', () => {
  expect(placeFor(1_300, 800)).toBe('beside');
  expect(placeFor(900, 800)).toBe('above');
  expect(placeFor(900, 500)).toBe('none');
  expect(placeFor(1_300, 300)).toBe('none');
});
