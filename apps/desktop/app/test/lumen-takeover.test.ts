import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3-multiple-ciphers';
import { createBring } from '../src/main/takeover/bring.ts';
import type { Takeover } from '../src/main/takeover/takeover.ts';
import { aProgram, until } from './lumen-help.ts';
import {
  again,
  aHost,
  becomes,
  choices,
  contentsOf,
  noWindows,
  soon,
} from './lumen-host.ts';
import {
  aDatabase,
  aHome,
  aLumen,
  aNote,
  aTakeover,
  onAMac,
  valueIn,
} from './takeover-help.ts';

const shownText = async () => {
  await soon();
  return decodeURIComponent(contentsOf().url);
};

test('Lumen opens with the data of the separate one', onAMac, async (t) => {
  const home = aHome(t);
  aLumen(home);
  const { takeover, folder } = aTakeover(home);
  const { lumen, asked } = aHost(t, { takeover, folder });
  await lumen.open();
  assert.equal(lumen.state, 'open');
  assert.equal(takeover.isPlaced, false);
  assert.match(asked[0]?.message ?? '', /now in Tuturuuu/);
  const count = 'SELECT count(*) FROM records';
  assert.equal(valueIn(join(folder, 'data'), count), 3);
});

const ONLY_CHOICES = ['persist:lumen', { storages: ['localstorage'] }];
const noChoices = (t: test.TestContext, work = async () => {}) => {
  Object.assign(choices, { asked: [], saved: 0, work });
  t.after(() => {
    choices.work = async () => {};
  });
};

test('choices stay when nothing is copied', onAMac, async (t) => {
  const home = aHome(t);
  aLumen(home);
  const { takeover, folder, answer } = aTakeover(home);
  const { lumen } = aHost(t, { takeover, folder });
  noChoices(t);
  answer.button = 0;
  await lumen.open();
  assert.equal(lumen.error, 'apart');
  await soon();
  again();
  await becomes(lumen, 'open');
  assert.deepEqual(choices.asked, []);
});

test('a copy gets no choice made here before', onAMac, async (t) => {
  const home = aHome(t);
  aLumen(home);
  const { takeover, folder, asked } = aTakeover(home);
  const { lumen } = aHost(t, { takeover, folder });

  // Lumen is closed while they are cleared, so nobody has seen the copy.
  let closing: Promise<void> | null = null;
  noChoices(t, async () => {
    assert.equal(takeover.isPlaced, true);
    closing ??= lumen.close();
  });
  await lumen.open();
  await closing;
  assert.equal(lumen.state, 'closed');
  assert.equal(takeover.isPlaced, false);
  assert.deepEqual(choices.asked, [ONLY_CHOICES]);

  // So the next opening asks, copies and clears again.
  let isInTime = false;
  choices.work = async () => {
    isInTime = takeover.isPlaced;
  };
  await lumen.open();
  assert.equal(lumen.state, 'open');
  assert.equal(asked.length, 2);
  assert.equal(isInTime, true);
  assert.equal(choices.asked.length, 2);
  assert.equal(choices.saved, 2);

  // From now on they belong to the copy.
  await lumen.close();
  await lumen.open();
  assert.equal(lumen.state, 'open');
  assert.equal(choices.asked.length, 2);
});

test(
  'a copy stays closed while choices from before are there',
  onAMac,
  async (t) => {
    const said: unknown[] = [];
    t.mock.method(console, 'warn', (line: unknown) => said.push(line));
    for (const work of [
      async () => Promise.reject(new Error('/a/path')),
      () => new Promise<void>(() => {}),
    ]) {
      const home = aHome(t);
      aLumen(home);
      const { takeover, folder } = aTakeover(home);
      const data = join(folder, 'data');
      aDatabase(data, { records: [] }).close();
      const { lumen } = aHost(t, { takeover, folder });
      noChoices(t, work);
      await lumen.open();
      // Its page could send words to a model that was picked here.
      assert.equal(lumen.state, 'failed');
      assert.equal(lumen.error, 'copy-failed');
      assert.equal(choices.asked.length, 1);
      // What was here before is back, as the page says.
      assert.ok(await until(() => !takeover.isPlaced));
      assert.equal(valueIn(data, 'SELECT count(*) FROM records'), 0);
      // Trying again makes a new copy, and opens it once they are gone.
      choices.work = async () => {};
      again();
      await becomes(lumen, 'open');
      assert.equal(takeover.isPlaced, false);
      assert.equal(choices.asked.length, 2);
      await lumen.close();
    }
    const line = '[lumen] Choices from before the copy could not be cleared';
    assert.deepEqual(said, [line, line]);
  }
);

test('closing Lumen does not wait for an answer', onAMac, async (t) => {
  const home = aHome(t);
  aLumen(home);
  const { takeover, folder } = aTakeover(home);
  const answers: ((button: number) => void)[] = [];
  const ask = () => new Promise<number>((resolve) => answers.push(resolve));
  const { lumen } = aHost(t, { takeover, folder, ask });
  await lumen.open();
  assert.equal(lumen.state, 'open');
  assert.equal(answers.length, 1);
  await lumen.close();
  assert.equal(lumen.state, 'closed');

  // Nobody has read it, so it is said again. The old window counts no more.
  await lumen.open();
  assert.equal(lumen.state, 'open');
  assert.equal(answers.length, 2);
  answers[0]?.(0);
  await soon();
  assert.notEqual(takeover.opened(), null);
  answers[1]?.(0);
  await soon();
  assert.equal(takeover.opened(), null);
});

test('closing Lumen ends a question before the copy', onAMac, async (t) => {
  const home = aHome(t);
  aLumen(home);
  const { takeover, folder, asked, answer, orders } = aTakeover(home);
  const late = Promise.withResolvers<number>();
  answer.button = late.promise;
  const { lumen } = aHost(t, { takeover, folder });
  const opening = lumen.open();
  while (asked.length === 0) await soon();
  await lumen.close();
  await opening;
  assert.equal(lumen.state, 'closed');
  // The question goes from the screen, and a late answer counts no more.
  assert.equal(answer.signal?.aborted, true);
  late.resolve(1);
  await soon();
  assert.equal(orders.length, 0);
  assert.equal(existsSync(join(folder, 'data')), false);
  // Nobody has said "Not now", so the next opening asks again.
  answer.button = 1;
  await lumen.open();
  assert.equal(lumen.state, 'open');
  assert.equal(asked.length, 2);
  assert.equal(orders.length, 1);
});

test(
  'after a lost database Lumen begins anew only with a yes',
  onAMac,
  async (t) => {
    const { takeover, folder, asked, answer } = aTakeover(aHome(t));
    const data = join(folder, 'data');
    mkdirSync(data);
    // Lumen itself goes by other names, and would begin anew without a word.
    writeFileSync(join(data, 'logs.db'), 'x');
    const { lumen } = aHost(t, { takeover, folder });
    noChoices(t);
    answer.button = 0;
    await lumen.open();
    assert.equal(lumen.state, 'failed');
    assert.equal(lumen.error, 'copy-lost');
    const said = await shownText();
    assert.match(said, /database in Tuturuuu is missing.*Try again/s);
    assert.deepEqual(readdirSync(data), ['logs.db']);

    // Closed while the question is there.
    answer.button = new Promise<number>(() => {});
    const opening = lumen.open();
    while (asked.length < 2) await soon();
    await lumen.close();
    await opening;
    assert.equal(lumen.state, 'closed');
    assert.deepEqual(readdirSync(data), ['logs.db']);

    answer.button = 1;
    await lumen.open();
    assert.equal(lumen.state, 'open');
    assert.equal(asked.length, 3);
    assert.equal(readFileSync(join(data, 'logs.db'), 'utf8'), 'x');
    assert.deepEqual(choices.asked, []);
  }
);

test(
  'after "Not now" an empty start is named, and the copy still works',
  onAMac,
  async (t) => {
    const home = aHome(t);
    aLumen(home);
    const { takeover, folder, asked, answer } = aTakeover(home);
    const { lumen } = aHost(t, { takeover, folder });
    answer.button = 0;
    await lumen.open();
    assert.equal(lumen.error, 'apart');
    assert.equal(asked.length, 1);
    assert.equal(existsSync(join(folder, 'data')), false);
    await lumen.close();

    // From the menu it is asked again, and "Copy" brings the data.
    answer.button = 1;
    assert.equal(await takeover.offer(true), true);
    await lumen.open();
    assert.equal(lumen.state, 'open');
    assert.equal(
      valueIn(join(folder, 'data'), 'SELECT count(*) FROM records'),
      3
    );
  }
);

test(
  'with only a key here that page comes at every start',
  onAMac,
  async (t) => {
    const home = aHome(t);
    aLumen(home);
    const first = aTakeover(home);
    const data = join(first.folder, 'data');
    const add = (action: string) => {
      const db = new Database(join(data, 'lumen.db'));
      db.prepare("INSERT INTO audit_events VALUES ('user', ?)").run(action);
      db.close();
    };
    const db = aDatabase(data, { records: [] });
    db.exec('CREATE TABLE audit_events (actor TEXT, action TEXT)');
    db.close();
    add('POST /api/keys/:provider/slots');
    writeFileSync(join(data, 'key-slots.json'), 'made up');
    for (const isFirst of [true, false]) {
      const { takeover, folder, asked, answer } = aTakeover(home);
      const { lumen } = aHost(t, { takeover, folder });
      answer.button = 0;
      await lumen.open();
      assert.equal(asked.length, isFirst ? 1 : 0);
      assert.equal(lumen.error, 'apart');
      // No engine has started, so nobody can choose a model yet.
      assert.equal(existsSync(join(data, 'lumen.pid')), false);
      await soon();
      again();
      await becomes(lumen, 'open');
      const slots = readFileSync(join(data, 'key-slots.json'), 'utf8');
      assert.equal(slots, 'made up');
      await lumen.close();
      // The stand-in for the engine leaves this one behind.
      rmSync(join(data, 'lumen.pid'), { force: true });
    }
    add('PUT /api/settings');
    const { takeover, folder } = aTakeover(home);
    const { lumen } = aHost(t, { takeover, folder });
    await lumen.open();
    assert.equal(lumen.state, 'open');
  }
);

test(
  'from that page the menu leads back to it, or to the copy',
  onAMac,
  async (t) => {
    const home = aHome(t);
    aLumen(home);
    const { takeover, folder, asked, answer } = aTakeover(home);
    // A first start that was ended can leave an empty file.
    mkdirSync(join(folder, 'data'));
    writeFileSync(join(folder, 'data/lumen.db'), '');
    const { lumen } = aHost(t, { takeover, folder });
    let chosen = 0;
    const shown: Promise<void>[] = [];
    const bring = createBring({
      lumen,
      takeover,
      refused: async () => null,
      chosen: () => (chosen += 1),
      show: () => shown.push(lumen.open()),
    });
    answer.button = 0;
    // Nobody had opened Lumen, so a no opens nothing.
    await bring('menu');
    assert.equal(asked.length, 1);
    assert.equal(shown.length, 0);
    assert.equal(lumen.state, 'closed');
    await lumen.open();
    assert.equal(lumen.error, 'apart');

    await bring('menu');
    await Promise.all(shown);
    assert.equal(shown.length, 1);
    assert.equal(lumen.error, 'apart');
    // The page comes back without a second question.
    assert.equal(asked.length, 2);
    assert.equal(chosen, 0);

    answer.button = 1;
    await bring('menu');
    await Promise.all(shown);
    assert.equal(shown.length, 2);
    assert.equal(asked.length, 3);
    assert.equal(chosen, 1);
    assert.equal(lumen.state, 'open');
    assert.equal(
      valueIn(join(folder, 'data'), 'SELECT count(*) FROM records'),
      3
    );
  }
);

test(
  'Lumen that is opened during the check keeps its question',
  onAMac,
  async (t) => {
    const home = aHome(t);
    aLumen(home);
    const { takeover, folder, asked, answer } = aTakeover(home);
    const { lumen } = aHost(t, { takeover, folder });
    let say = (_button: number) => {};
    answer.button = new Promise<number>((resolve) => (say = resolve));
    const opened: Promise<void>[] = [];
    let shown = 0;
    const bring = createBring({
      lumen,
      takeover,
      async refused() {
        opened.push(lumen.open());
        assert.ok(await until(() => asked.length === 1));
        return null;
      },
      chosen: () => {},
      show: () => (shown += 1),
    });
    await bring('menu');
    assert.equal(lumen.state, 'starting');
    assert.equal(answer.signal?.aborted, false);
    say(0);
    await Promise.all(opened);
    assert.equal(asked.length, 1);
    assert.equal(shown, 0);
    // It was not closed: this is what it says after "Not now".
    assert.equal(lumen.error, 'apart');
  }
);

test('a folder of Lumen that nobody may read stops nothing', async (t) => {
  const { lumen } = aHost(t);
  let isAllowed = false;
  let shown = 0;
  const takeover = {
    get isExpected() {
      if (isAllowed) return true;
      throw Object.assign(new Error('made up'), { code: 'EACCES' });
    },
  } as unknown as Takeover;
  const bring = createBring({
    lumen,
    takeover,
    refused: async () => null,
    chosen: () => {},
    show: () => (shown += 1),
  });
  for (const from of ['click', 'start', 'menu'] as const) await bring(from);
  assert.equal(shown, 0);
  // The next click counts again.
  isAllowed = true;
  await bring('click');
  assert.equal(shown, 1);
});

test(
  'a click in Lumen leaves samples open while this app keeps no data',
  onAMac,
  async (t) => {
    for (const why of ['arguments', 'signature']) {
      const home = aHome(t);
      aLumen(home);
      const { takeover, folder, asked } = aTakeover(home);
      const { lumen, checks } = aHost(t, { takeover, folder });
      checks.why = why;
      noChoices(t);
      let chosen = 0;
      const shown: Promise<void>[] = [];
      const bring = createBring({
        lumen,
        takeover,
        refused: async () => checks.why,
        chosen: () => (chosen += 1),
        show: () => shown.push(lumen.open()),
      });
      const result = aNote(home);
      assert.equal(takeover.isExpected, true);
      await bring('click');
      await Promise.all(shown);
      assert.equal(lumen.error, 'refused');
      await soon();
      again();
      await becomes(lumen, 'open');
      const contents = contentsOf();

      await bring('click');
      await bring('click');
      assert.equal(lumen.state, 'open');
      assert.equal(contentsOf(), contents);
      assert.equal(contents.destroyed, false);
      assert.equal(shown.length, 1);
      assert.equal(chosen, 0);
      assert.equal(asked.length, 0);
      // The click counts at the next ordinary start.
      assert.equal(existsSync(result), false);
      assert.equal(takeover.isExpected, true);
      assert.deepEqual(choices.asked, []);
      await lumen.close();
    }
  }
);

test(
  'beginning anew after a lost database names no copy',
  onAMac,
  async (t) => {
    const home = aHome(t);
    aLumen(home);
    const { takeover, folder, asked } = aTakeover(home);
    mkdirSync(join(folder, 'data'));
    writeFileSync(join(folder, 'data/logs.db'), 'x');
    // Its first answer is "Begin anew". Nothing could be copied over the rest.
    const { lumen } = aHost(t, { takeover, folder });
    await lumen.open();
    assert.equal(asked.length, 1);
    assert.equal(lumen.state, 'open');
  }
);

test(
  'without the copy, a copy that never opened is not replaced unsaid',
  onAMac,
  async (t) => {
    const home = aHome(t);
    aLumen(home);
    const earlier = aTakeover(home);
    // This app's Lumen was opened once, and nobody has used it.
    aDatabase(join(earlier.folder, 'data'), { records: [] }).close();
    assert.equal(await earlier.run(), null);
    const { takeover, folder, asked } = aTakeover(home, {}, 0, true);
    const { lumen } = aHost(t, { takeover, folder });
    await lumen.open();
    assert.equal(lumen.error, 'apart');
    assert.match(await shownText(), /This version of Tuturuuu can’t copy it/);
    again();
    await becomes(lumen, 'open');
    assert.equal(asked.length, 0);
    assert.equal(
      valueIn(join(folder, 'data'), 'SELECT count(*) FROM records'),
      0
    );
  }
);

test('a copy that Lumen can not open goes again', onAMac, async (t) => {
  const home = aHome(t);
  aLumen(home);
  const { takeover, folder } = aTakeover(home);
  const engine = aProgram(t, 'process.exit(1)');
  const { lumen } = aHost(t, { takeover, folder, engine });
  await lumen.open();
  assert.equal(lumen.state, 'failed');
  assert.equal(lumen.error, 'copy-failed');
  assert.match(await shownText(), /your data in Lumen is as it was/);
  await lumen.close();
  assert.equal(existsSync(join(folder, 'data')), false);
});

test('the button on the page of a copy ends it', noWindows, async (t) => {
  let ended = 0;
  const takeover = {
    isPlaced: false,
    recover() {},
    opened: () => null,
    async prepare(signal: AbortSignal, copying: () => void) {
      copying();
      if (!signal.aborted)
        await new Promise((resolve) =>
          signal.addEventListener('abort', resolve)
        );
      ended += 1;
      return 'cancelled';
    },
  } as unknown as Takeover;
  const { lumen, folder } = aHost(t, { takeover });
  const opening = lumen.open();
  while (!lumen.view) await soon();
  assert.match(await shownText(), /Copying your data.*<button>Cancel</s);
  again();
  await opening;
  assert.equal(lumen.error, 'copy-cancelled');
  assert.match(await shownText(), /You cancelled.*<button>Try again</s);
  assert.equal(existsSync(folder), false);

  // Closing Lumen ends a copy too.
  again();
  await becomes(lumen, 'starting');
  await soon();
  await lumen.close();
  assert.equal(ended, 2);
});
