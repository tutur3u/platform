import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { uptime } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3-multiple-ciphers';
import {
  aDatabase,
  aHome,
  aLumen,
  aNote,
  answerIn,
  aTakeover,
  count,
  ID,
  isAside,
  onAMac,
  pictureOf,
  valueIn,
} from './takeover-help.ts';

const besidesAside = (folder: string) =>
  readdirSync(folder).filter((name) => !isAside(name));

test(
  'a Lumen that nobody has used here makes room, and comes back if the copy does not open',
  onAMac,
  async (t) => {
    const home = aHome(t);
    aLumen(home);
    const { takeover, run, folder } = aTakeover(home);
    aDatabase(join(folder, 'data'), { records: [] }).close();
    writeFileSync(join(folder, 'data/preferences.json'), 'mine');
    assert.equal(await run(), null);
    assert.equal(valueIn(join(folder, 'data'), count), 3);
    takeover.recover();
    assert.equal(
      readFileSync(join(folder, 'data/preferences.json'), 'utf8'),
      'mine'
    );
    assert.deepEqual(besidesAside(folder), ['data']);
    assert.equal(readdirSync(folder).filter(isAside).length, 1);
    // The second try works.
    assert.equal(await run(), null);
    // The Lumen that nobody used, and the copy that never opened.
    assert.match(
      takeover.opened()?.detail ?? '',
      /not deleted: 2\. They are in ~\/app\/Lumen,/
    );
    takeover.recover();
    assert.equal(valueIn(join(folder, 'data'), count), 3);
  }
);

test('a stop at any moment leaves no half data in use', onAMac, async (t) => {
  const home = aHome(t);
  const from = aLumen(home);
  const before = pictureOf(from);
  const first = aTakeover(home);
  const { folder } = first;
  const data = join(folder, 'data');
  const again = async () => {
    const next = aTakeover(home);
    next.takeover.recover();
    assert.deepEqual(besidesAside(folder), []);
    assert.equal(await next.run(), null);
    next.takeover.opened();
    assert.equal(valueIn(data, count), 3);
    rmSync(folder, { recursive: true });
    mkdirSync(folder);
  };
  // While it was copied.
  const half = join(folder, `data.new-${ID}`);
  mkdirSync(half);
  writeFileSync(join(half, 'lumen.db'), 'half');
  await again();
  // Before the copy got its name.
  await aTakeover(home).run();
  renameSync(data, half);
  await again();
  // After it, but before it opened.
  await aTakeover(home).run();
  assert.ok(existsSync(data));
  await again();
  assert.deepEqual(pictureOf(from), before);
});

/** Moves the data in a process of its own, which is stopped at one step. */
async function stopped(home: string, kind: 'kill' | 'full', step: number) {
  const program = fileURLToPath(new URL('./takeover-stop.ts', import.meta.url));
  const child = spawn(process.execPath, [program, home, kind, `${step}`], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let said = '';
  child.stdout.on('data', (part) => {
    said += part;
  });
  const [code, signal] = await once(child, 'close');
  if (kind === 'kill' && signal === 'SIGKILL') return null;
  assert.equal(code, 0, `${kind} ${step}`);
  return JSON.parse(said) as {
    /** How many steps there were until the end. */
    steps: number;
    why: string | null;
    asked: number;
  };
}

for (const kind of ['kill', 'full'] as const)
  test(
    `Lumen never starts empty without a word after a stop at any step (${kind})`,
    onAMac,
    async (t) => {
      let isBetween = false;
      const stopAt = async (step: number): Promise<boolean> => {
        const what = `${kind} ${step}`;
        const home = aHome(t);
        const from = aLumen(home);
        const { folder, takeover, asked, answer, run } = aTakeover(home);
        const data = join(folder, 'data');
        // This app's Lumen was opened once, and nobody has used it.
        aDatabase(data, { records: [] }).close();
        writeFileSync(join(data, 'preferences.json'), 'mine');
        const before = pictureOf(from);
        const end = await stopped(home, kind, step);
        const isWhole = end !== null && end.steps < step;
        isBetween ||=
          !existsSync(data) &&
          readdirSync(folder).some((name) => name.startsWith('data.before-'));
        assert.deepEqual(pictureOf(from), before, what);
        if (isWhole) assert.equal(end.why, null, what);
        // The person hears why, or was not asked yet.
        else if (end) assert.ok(end.why || end.asked !== 1, what);

        // An ordinary start. The copy is there, or the person is asked again.
        answer.button = 0;
        assert.equal(await run(), null, what);
        if (asked.length === 0) {
          assert.equal(valueIn(data, count), 3, what);
          return isWhole;
        }
        assert.equal(isWhole, false, what);
        assert.deepEqual(asked[0]?.buttons, ['Not now', 'Copy'], what);
        const own = readFileSync(join(data, 'preferences.json'), 'utf8');
        assert.equal(own, 'mine', what);
        answer.button = 1;
        assert.equal(await takeover.offer(true), true, what);
        assert.equal(await run(), null, what);
        takeover.opened();
        assert.equal(valueIn(data, count), 3, what);
        assert.deepEqual(pictureOf(from), before, what);
        return false;
      };
      for (let step = 1, isEnd = false; !isEnd; step += 4) {
        assert.ok(step < 1_000, 'The move has no end');
        const four = [step, step + 1, step + 2, step + 3];
        isEnd = (await Promise.all(four.map(stopAt))).some(Boolean);
      }
      // Also when the earlier data had made room, and the copy had no place yet.
      assert.equal(isBetween, true);
    }
  );

test(
  'Lumen stays closed while an engine has a copy that never opened',
  onAMac,
  async (t) => {
    const home = aHome(t);
    aLumen(home);
    const { run, folder } = aTakeover(home);
    assert.equal(await run(), null);
    // The app was ended here and is open again, and the engine still runs.
    const pid = join(folder, 'data/lumen.pid');
    writeFileSync(pid, JSON.stringify({ pid: process.pid }));
    const before = readdirSync(folder);
    const early = aTakeover(home);
    assert.equal(await early.run(), 'busy');
    assert.equal(early.orders.length, 0);
    assert.deepEqual(readdirSync(folder), before);
    assert.equal(valueIn(join(folder, 'data'), count), 3);
    // Asked for in the menu, Lumen's page says so.
    assert.equal(await early.takeover.offer(true), true);
    assert.equal(early.asked.length, 0);

    // It ends while the next try waits for it.
    setTimeout(() => rmSync(pid), 400);
    const next = aTakeover(home, {}, 5_000);
    assert.equal(await next.run(), null);
    assert.equal(next.orders.length, 1);
    assert.equal(next.takeover.isPlaced, true);
    assert.equal(valueIn(join(folder, 'data'), count), 3);
  }
);

test('without the copy, an earlier one is still settled', onAMac, async (t) => {
  for (const [isOpened, wasOpenBefore] of [
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ] as const) {
    const what = `${isOpened} ${wasOpenBefore}`;
    const home = aHome(t);
    const lumen = aLumen(home);
    const before = pictureOf(lumen);
    const { takeover, run, folder } = aTakeover(home);
    const data = join(folder, 'data');
    if (wasOpenBefore) aDatabase(data, { records: [] }).close();
    assert.equal(await run(), null, what);
    if (isOpened) takeover.opened();
    const result = aNote(home);

    const next = aTakeover(home, {}, 0, true);
    next.takeover.decline();
    const { state, records, at } = answerIn(result);
    if (isOpened) {
      const made = answerIn(join(folder, 'takeover.json'));
      assert.equal(state, 'copied', what);
      assert.equal(records, made.records, what);
      assert.equal(at, new Date(made.at).toISOString(), what);
    } else {
      assert.deepEqual([state, records], ['failed', 0], what);
    }
    assert.equal(next.takeover.isExpected, false, what);
    assert.equal(await next.run(), null, what);
    assert.equal(next.takeover.isPlaced, false, what);
    assert.equal(next.asked.length + next.orders.length, 0, what);
    // Work goes on in a copy that was open. Nobody works in any other, and
    // Lumen says where the data is before it begins empty.
    assert.equal(next.takeover.isLeft, !isOpened, what);
    assert.equal(existsSync(data), isOpened || wasOpenBefore, what);
    const aside = readdirSync(folder).filter(isAside);
    assert.equal(aside.length, isOpened ? 0 : 1, what);
    if (isOpened) assert.equal(valueIn(data, count), 3, what);
    assert.deepEqual(pictureOf(lumen), before, what);
  }
});

test(
  'without the copy, Lumen still hears of one that opened',
  onAMac,
  async (t) => {
    const home = aHome(t);
    aLumen(home);
    const result = aNote(home);
    const { takeover, run, folder } = aTakeover(home);
    assert.equal(await run(), null);
    assert.notEqual(takeover.opened(), null);
    const said = answerIn(result);
    assert.equal(said.state, 'copied');
    assert.equal(said.records, 3);
    // The app was stopped after it had noted the opening, before this answer.
    rmSync(result);
    aTakeover(home, {}, 0, true).takeover.decline();
    assert.deepEqual(answerIn(result), said);
    // Another click later gets the same copy, with its own day.
    const id = ID.replace(/1$/, '2');
    aNote(home, { id });
    aTakeover(home, {}, 0, true).takeover.decline();
    assert.deepEqual(answerIn(result), { ...said, id });
    // While nobody may read what is here, a click stays open.
    aNote(home, { id: ID });
    const data = join(folder, 'data');
    const last = aTakeover(home, {}, 0, true).takeover;
    chmodSync(data, 0);
    try {
      last.decline();
      assert.deepEqual(answerIn(result), { ...said, id });
    } finally {
      chmodSync(data, 0o700);
    }
    last.decline();
    assert.deepEqual(answerIn(result), said);
  }
);

test('without the copy, nothing begins empty unsaid', onAMac, async (t) => {
  const isLeft = async (fill: (folder: string) => void, hasLumen = true) => {
    const home = aHome(t);
    if (hasLumen) aLumen(home);
    const all = aTakeover(home, {}, 0, true);
    const { takeover, run, folder, asked, orders } = all;
    fill(folder);
    assert.equal(await run(), null);
    assert.equal(asked.length + orders.length, 0);
    return takeover.isLeft;
  };
  const nothing = () => {};
  assert.equal(await isLeft(nothing), true);
  assert.equal(await isLeft(nothing, false), false);
  // After "Not now".
  assert.equal(
    await isLeft((folder) => writeFileSync(join(folder, '../lumen-later'), '')),
    true
  );
  // A copy that was stopped goes again.
  const stopped = `data.new-${ID}`;
  assert.equal(
    await isLeft((folder) => {
      mkdirSync(join(folder, stopped));
      writeFileSync(join(folder, stopped, 'lumen.db'), 'a part');
    }),
    true
  );
  // What somebody has begun here opens as before.
  const own = (folder: string) =>
    aDatabase(join(folder, 'data'), { records: ['Mine'] }).close();
  assert.equal(await isLeft(own), false);
});

test('a lock from before a restart keeps nobody out', onAMac, async (t) => {
  const home = aHome(t);
  aLumen(home);
  const { run, folder } = aTakeover(home);
  assert.equal(await run(), null);
  const lock = join(folder, 'data/lumen.instance.lock');
  const leave = (at: number) =>
    writeFileSync(lock, JSON.stringify({ pid: process.pid, at, nonce: 'a' }));
  // This program runs, and may have the folder since a moment ago.
  leave(Date.now());
  assert.equal(await aTakeover(home).run(), 'busy');
  // Too close to the last restart to tell.
  const started = Date.now() - uptime() * 1_000;
  leave(started - 30_000);
  assert.equal(await aTakeover(home).run(), 'busy');
  // Its number was another program's before the computer started again.
  leave(started - 120_000);
  const next = aTakeover(home);
  assert.equal(await next.run(), null);
  assert.equal(next.takeover.isPlaced, true);
  assert.equal(readdirSync(folder).filter(isAside).length, 1);
});

test(
  'what the person adds after an opening is never taken away',
  onAMac,
  async (t) => {
    const home = aHome(t);
    aLumen(home);
    const { run, folder } = aTakeover(home);
    assert.equal(await run(), null);
    const data = join(folder, 'data');
    // Another start of the app opens it, and knows only the note on the disk.
    assert.equal(answerIn(join(folder, 'takeover.json')).state, 'placed');
    aTakeover(home).takeover.opened();
    assert.equal(answerIn(join(folder, 'takeover.json')).state, 'opened');
    const db = new Database(join(data, 'lumen.db'));
    db.prepare("INSERT INTO records VALUES ('new', 'Mine', 0)").run();
    db.close();
    const next = aTakeover(home);
    next.takeover.recover();
    assert.equal(await next.run(), null);
    assert.equal(next.orders.length, 0);
    assert.equal(valueIn(data, count), 4);
    assert.equal(readdirSync(folder).some(isAside), false);
  }
);

test('what comes here during the copy stays', onAMac, async (t) => {
  const home = aHome(t);
  aLumen(home);
  const { run, asked, folder } = aTakeover(home, {
    reached(step) {
      if (step === 'databases')
        aDatabase(join(folder, 'data'), { records: ['Mine'] }).close();
    },
  });
  assert.equal(await run(), null);
  assert.match(asked[1]?.message ?? '', /Nothing was copied/);
  assert.equal(valueIn(join(folder, 'data'), count), 1);
  assert.deepEqual(readdirSync(folder), ['data']);
});

test(
  'a note that is written counts, also if the disk then complains',
  onAMac,
  async (t) => {
    const home = aHome(t);
    aLumen(home);
    const { takeover, run, folder } = aTakeover(home);
    assert.equal(await run(), null);
    // Names can change in this folder, but it can't be opened to be flushed.
    chmodSync(folder, 0o300);
    try {
      assert.match(takeover.opened()?.message ?? '', /now in Tuturuuu/);
    } finally {
      chmodSync(folder, 0o700);
    }
    assert.equal(answerIn(join(folder, 'takeover.json')).state, 'opened');
    assert.equal(takeover.isPlaced, false);
  }
);

test(
  'data without the mark of the copy is never cleared away',
  onAMac,
  async (t) => {
    const home = aHome(t);
    aLumen(home);
    const { run, folder } = aTakeover(home);
    await run();
    rmSync(join(folder, 'data/copied.json'));
    const { takeover } = aTakeover(home);
    takeover.recover();
    assert.equal(valueIn(join(folder, 'data'), count), 3);
    // Nor by a note that can't be read.
    writeFileSync(join(folder, 'takeover.json'), 'half a no');
    takeover.recover();
    assert.equal(valueIn(join(folder, 'data'), count), 3);
  }
);

test(
  'failures say why, leave nothing, and can be tried again',
  onAMac,
  async (t) => {
    const home = aHome(t);
    aLumen(home);
    const { run, folder, asked, orders } = aTakeover(home, { free: 0 });
    assert.equal(await run(), 'full');
    assert.equal(await run(), 'full');
    assert.equal(asked.length, 2);
    assert.equal(orders.length, 2);
    assert.deepEqual(readdirSync(folder), []);
    assert.equal(await aTakeover(home).run(), null);
  }
);

test(
  'one change of Lumen is worth a second try, not a third',
  onAMac,
  async (t) => {
    const home = aHome(t);
    const from = aLumen(home);
    let times = 0;
    let most = 9;
    const { run, orders } = aTakeover(home, {
      reached(step) {
        if (step === 'databases' && times++ < most)
          writeFileSync(join(from, 'preferences.json'), String(times));
      },
    });
    assert.equal(await run(), 'changed');
    assert.equal(orders.length, 2);
    [times, most] = [0, 1];
    assert.equal(await run(), null);
    assert.equal(orders.length, 4);
  }
);
