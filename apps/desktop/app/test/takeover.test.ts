import assert from 'node:assert/strict';
import {
  chmodSync,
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
import { already, offer } from '../src/main/takeover/text.ts';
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
  NOW,
  onAMac,
  pictureOf,
  valueIn,
} from './takeover-help.ts';

test('the person is asked, and then has the data here', onAMac, async (t) => {
  const home = aHome(t);
  const from = aLumen(home);
  const before = pictureOf(from);
  const { takeover, run, asked, folder } = aTakeover(home);
  assert.equal(await run(), null);
  assert.equal(asked.length, 1);
  // The first button is the one that Return and Escape press.
  assert.deepEqual(asked[0]?.buttons, ['Not now', 'Copy']);
  assert.match(asked[0]?.detail ?? '', /is not encrypted in Tuturuuu/);
  assert.equal(takeover.isPlaced, true);
  assert.equal(valueIn(join(folder, 'data'), count), 3);
  const told = takeover.opened();
  assert.match(told?.detail ?? '', /projects 2, records 3, chats 1, files 3/);
  assert.match(told?.detail ?? '', /AI keys again/);
  assert.match(told?.detail ?? '', /Voice recordings stay in Lumen: 1/);
  assert.deepEqual(pictureOf(from), before);
  // The app may have closed before anybody read it.
  assert.deepEqual(aTakeover(home).takeover.opened(), told);
  takeover.told();
  // From now on it is this app's own data, and nobody asks again.
  assert.equal(takeover.opened(), null);
  assert.equal(await run(), null);
  assert.equal(asked.length, 1);
  assert.deepEqual(readdirSync(folder).sort(), ['data', 'takeover.json']);
});

test(
  'without Lumen, or after "Not now", nothing happens',
  onAMac,
  async (t) => {
    const home = aHome(t);
    const { run, asked, answer, orders, folder } = aTakeover(home);
    assert.equal(await run(), null);
    assert.equal(asked.length, 0);
    aLumen(home);
    answer.button = 0;
    assert.equal(await run(), null);
    assert.equal(await run(), null);
    assert.equal(asked.length, 1);
    assert.equal(orders.length, 0);
    assert.deepEqual(readdirSync(folder), []);
    // Also after the next start, until the person asks for it.
    const next = aTakeover(home);
    assert.equal(await next.takeover.offer(false), false);
    assert.equal(await next.run(), null);
    assert.equal(next.asked.length, 0);
    assert.equal(await next.takeover.offer(true), true);
    assert.equal(next.orders.length, 0);
    // The yes counts for the opening that follows.
    assert.equal(await next.run(), null);
    assert.equal(next.asked.length, 1);
    assert.equal(next.takeover.isPlaced, true);
  }
);

test('an empty start here is named until somebody uses it', onAMac, (t) => {
  const isLeft = (fill: (data: string, folder: string) => void) => {
    const home = aHome(t);
    aLumen(home);
    const { takeover, folder } = aTakeover(home);
    const data = join(folder, 'data');
    fill(data, folder);
    try {
      return takeover.isLeft;
    } finally {
      chmodSync(folder, 0o700);
    }
  };
  assert.equal(aTakeover(aHome(t)).takeover.isLeft, false);
  assert.equal(
    isLeft(() => {}),
    true
  );
  const put = (name: string, text: string) => (data: string) => {
    mkdirSync(data);
    writeFileSync(join(data, name), text);
  };
  assert.equal(isLeft(put('lumen.db', '')), true);
  // Neither a lock nor a disk that takes nothing hides it.
  const lock = JSON.stringify({ pid: process.pid, at: Date.now(), nonce: 'x' });
  assert.equal(isLeft(put('lumen.instance.lock', lock)), true);
  assert.equal(
    isLeft((data, folder) => {
      mkdirSync(data);
      chmodSync(folder, 0o500);
    }),
    true
  );
  for (const records of [[], ['Rice']])
    assert.equal(
      isLeft((data) => aDatabase(data, { records }).close()),
      records.length === 0
    );
  // This one is lost, and has a question of its own.
  assert.equal(isLeft(put('logs.db', 'x')), false);
});

test('an earlier copy is named by its day', () => {
  const at = new Date(2026, 11, 27, 12).getTime();
  assert.match(already('en', at).message, /27 December 2026/);
  assert.match(already('vi', at).message, /ngày 27 tháng 12 năm 2026 đã/);
});

test('no copy is taken for an empty start', onAMac, async (t) => {
  const home = aHome(t);
  // Nobody has used the separate Lumen either.
  const lumen = join(home, 'Library/Application Support/Lumen/data');
  aDatabase(lumen, { records: [] }).close();
  const { takeover, run } = aTakeover(home);
  assert.equal(takeover.isLeft, true);
  assert.equal(await run(), null);
  assert.equal(takeover.isPlaced, true);
  assert.equal(takeover.isLeft, false);
  takeover.opened();
  assert.equal(takeover.isLeft, false);
  assert.equal(aTakeover(home).takeover.isLeft, false);
});

test('the question says until when a copy is possible', () => {
  for (const [language, says] of [
    ['en', /File menu, but only while Lumen in Tuturuuu is still empty/],
    ['vi', /menu Tệp, nhưng chỉ khi Lumen trong Tuturuuu còn trống/],
  ] as const)
    for (const isFromLumen of [false, true])
      assert.match(offer(language, isFromLumen).detail ?? '', says);
});

test('asked for without reason, it says why', onAMac, async (t) => {
  const home = aHome(t);
  const { takeover, asked, orders, folder } = aTakeover(home);
  assert.equal(await takeover.offer(false), false);
  assert.equal(asked.length, 0);
  assert.equal(await takeover.offer(true), false);
  assert.match(asked[0]?.message ?? '', /No data from the Lumen app/);
  aLumen(home);
  aDatabase(join(folder, 'data')).close();
  assert.equal(await takeover.offer(false), false);
  assert.equal(asked.length, 1);
  assert.equal(await takeover.offer(true), false);
  assert.match(asked[1]?.message ?? '', /Nothing was copied/);
  assert.equal(orders.length, 0);
});

test('what another version left is no copy, and stays', onAMac, async (t) => {
  const home = aHome(t);
  aLumen(home);
  // An older Nightly beside this app, as its own folder, with invented files.
  const older = join(home, 'Library/Application Support');
  for (const name of ['Tuturuuu Desktop Nightly', 'Tuturuuu Nightly/Lumen']) {
    mkdirSync(join(older, name, 'data'), { recursive: true });
    writeFileSync(join(older, name, 'data/lumen.db'), 'of the older one');
    writeFileSync(join(older, name, 'takeover.json'), '{"state":"opened"}');
  }
  const picture = () =>
    ['Tuturuuu Desktop Nightly', 'Tuturuuu Nightly'].map((name) =>
      pictureOf(join(older, name))
    );
  const before = picture();
  const { takeover, run, folder } = aTakeover(home);
  // Files without any data in this app's own folder don't count either.
  writeFileSync(
    join(folder, 'takeover.json'),
    JSON.stringify({ state: 'opened', id: ID })
  );
  mkdirSync(join(folder, 'data/sample-packs'), { recursive: true });
  writeFileSync(join(folder, 'data/sample-packs/one.zip'), 'zip');
  assert.equal(await takeover.offer(false), true);
  assert.equal(await run(), null);
  takeover.opened();
  assert.equal(valueIn(join(folder, 'data'), count), 3);
  assert.deepEqual(picture(), before);
  // Nothing of this app's own is lost: it lies beside the copy.
  const beside = readdirSync(folder).find((n) => n.startsWith('data.before-'));
  assert.equal(
    readFileSync(join(folder, beside ?? '', 'sample-packs/one.zip'), 'utf8'),
    'zip'
  );
});

test('data that is here already is never replaced', onAMac, async (t) => {
  const home = aHome(t);
  aLumen(home);
  const { run, asked, orders, folder } = aTakeover(home);
  aDatabase(join(folder, 'data'), { records: [] }).close();
  const project = join(folder, 'data/projects/one');
  aDatabase(project, { records: ['Mine'] }).close();
  const before = pictureOf(join(folder, 'data'));
  assert.equal(await run(), null);
  assert.equal(asked.length, 0);
  // Asked for in Lumen, the person hears why nothing happens.
  const result = aNote(home);
  assert.equal(await run(), null);
  assert.match(asked[0]?.message ?? '', /Nothing was copied/);
  assert.deepEqual(answerIn(result), {
    form: 1,
    id: ID,
    state: 'failed',
    records: 0,
    at: new Date(NOW).toISOString(),
  });
  assert.equal(orders.length, 0);
  assert.deepEqual(pictureOf(join(folder, 'data')), before);
  assert.deepEqual(readdirSync(folder), ['data']);
});

test(
  'every kind of thing that a person adds counts as data',
  onAMac,
  async (t) => {
    const table = (sql: string) => (data: string) => {
      const db = new Database(join(data, 'lumen.db'));
      db.exec(sql);
      db.close();
    };
    const lists = 'CREATE TABLE collections (id TEXT, updated_at INTEGER);';
    const log = 'CREATE TABLE audit_events (actor TEXT, action TEXT);';
    const file = (path: string) => (data: string) => {
      mkdirSync(join(data, path, '..'), { recursive: true });
      writeFileSync(join(data, path), 'x');
    };
    const memory = 'CREATE TABLE studio_entries (id TEXT);';
    const adds: Record<string, (data: string) => void> = {
      memory: table(`${memory} INSERT INTO studio_entries VALUES ('one')`),
      project: table(
        "INSERT INTO local_projects VALUES ('a', 'A'), ('b', 'B')"
      ),
      list: table(`${lists} INSERT INTO collections VALUES ('mine', 5)`),
      setting: table(
        `${log} INSERT INTO audit_events VALUES ('user', 'PUT /x')`
      ),
      autopilot: table(
        "INSERT OR REPLACE INTO meta VALUES ('setting.mind.running', 'false')"
      ),
      'a key in a file': file('secrets.json'),
      'an unclear note of such keys': file('key-removals.json'),
      'notes that Lumen has cleared away': table(
        'CREATE TABLE audit_checkpoints (id INTEGER); INSERT INTO audit_checkpoints VALUES (1)'
      ),
      original: file('raw/one'),
      upload: file('uploads/one.zip'),
      dictation: file('voice/one.kept'),
      recording: file(`projects/${ID}/voice/one.sound`),
      'a project without its database': file(`projects/${ID}/raw/one`),
    };
    for (const [name, add] of Object.entries(adds)) {
      const home = aHome(t);
      aLumen(home);
      const { takeover, asked, run, orders, folder } = aTakeover(home);
      const data = join(folder, 'data');
      aDatabase(data, { records: [] }).close();
      add(data);
      const before = pictureOf(data);
      assert.equal(await run(), null, name);
      assert.equal(await takeover.offer(true), false, name);
      assert.match(asked[0]?.detail ?? '', /already has data, or/, name);
      assert.equal(orders.length, 0, name);
      assert.deepEqual(pictureOf(data), before, name);
    }
    // What Lumen puts into every new folder by itself does not.
    const home = aHome(t);
    aLumen(home);
    const { run, folder, takeover, orders } = aTakeover(home);
    aDatabase(join(folder, 'data'), { records: [] }).close();
    // Nor does what macOS leaves in every folder that somebody looked into.
    file('projects/.DS_Store')(join(folder, 'data'));
    table(`${memory} ${lists} ${log}
    INSERT INTO collections VALUES ('default-tasks', 0);
    INSERT INTO local_projects VALUES ('first', 'General');
    INSERT INTO meta VALUES ('setting.mind.locale', 'vi');
    INSERT INTO audit_events VALUES ('system', 'start'),
      ('user', 'PATCH /api/preferences'),
      ('user', 'PUT /api/mind/settings'),
      ('user', 'POST /api/chat/open'),
      ('user', 'DELETE /api/chat/:id/draft');`)(join(folder, 'data'));
    assert.equal(await run(), null);
    assert.equal(takeover.isPlaced, true);
    assert.equal(orders.length, 1);
  }
);

test(
  'only keys were entered or removed here: the copy still works, and nothing is deleted',
  onAMac,
  async (t) => {
    const home = aHome(t);
    const lumen = aLumen(home);
    const theirs = pictureOf(lumen);
    const { run, folder, takeover, asked, orders } = aTakeover(home);
    const data = join(folder, 'data');
    aDatabase(data, { records: [] }).close();
    const db = new Database(join(data, 'lumen.db'));
    db.exec('CREATE TABLE audit_events (actor TEXT, action TEXT)');
    const add = db.prepare("INSERT INTO audit_events VALUES ('user', ?)");
    for (const action of [
      'POST /api/keys/:provider/slots',
      'PUT /api/keys/:name',
      'PUT /api/keys/:provider/active',
      'POST /api/keys/:provider/allow',
      'POST /api/keys/notice',
      'DELETE /api/keys/:provider/allow',
      'DELETE /api/keys/:provider/slots/:slot',
      'DELETE /api/keys/:provider/older',
      'DELETE /api/keys/:name',
    ])
      add.run(action);
    db.close();
    // Every removal is done.
    writeFileSync(join(data, 'key-removals.json'), '{"removals":[]}\n');
    const names = ['key-slots.json', 'key-generations.json'];
    for (const name of [...names, 'key-allowed.json'])
      writeFileSync(join(data, name), 'made up');
    const before = pictureOf(data);

    assert.equal(await run(), null);
    assert.match(asked[0]?.detail ?? '', /including any key you have already/);
    assert.equal(orders.length, 1);
    assert.equal(takeover.isPlaced, true);
    assert.equal(valueIn(data, count), 3);
    // The keys of this app do not get into the copy, and stay beside it.
    for (const name of names) assert.equal(existsSync(join(data, name)), false);
    const [earlier = '', ...more] = readdirSync(folder).filter((name) =>
      name.startsWith('data.before-')
    );
    assert.equal(more.length, 0);
    assert.deepEqual(pictureOf(join(folder, earlier)), before);
    assert.deepEqual(pictureOf(lumen), theirs);
  }
);

test('it says so when nobody can tell what is here', onAMac, async (t) => {
  const pid = JSON.stringify({ pid: process.pid });
  for (const [name, text, says] of [
    ['lumen.pid', pid, /Lumen in Tuturuuu is still closing/],
    ['lumen.db', 'no database', /folder in Tuturuuu can’t be read/],
  ] as const) {
    const home = aHome(t);
    aLumen(home);
    const { takeover, folder, asked, orders } = aTakeover(home);
    const data = join(folder, 'data');
    aDatabase(data, { records: [] }).close();
    writeFileSync(join(data, name), text);
    const before = pictureOf(data);
    assert.equal(await takeover.offer(true), false, name);
    assert.match(asked[0]?.message ?? '', says);
    assert.doesNotMatch(asked[0]?.detail ?? '', /later version/, name);
    assert.equal(asked.length, 1, name);
    assert.equal(orders.length, 0, name);
    assert.deepEqual(pictureOf(data), before, name);
  }
});

test(
  'a key that Lumen still has to remove is named, and stays',
  onAMac,
  async (t) => {
    for (const records of [[], ['Mine']]) {
      const home = aHome(t);
      aLumen(home);
      const { takeover, run, folder, asked, orders } = aTakeover(home);
      const data = join(folder, 'data');
      aDatabase(data, { records }).close();
      const note = join(data, 'key-removals.json');
      const removals = [{ name: 'made up' }];
      writeFileSync(note, JSON.stringify({ removals }));
      const before = pictureOf(data);
      const isEmpty = records.length === 0;
      assert.equal(await run(), null);
      assert.equal(asked.length, 0);
      // Whoever only had that key is told before Lumen opens empty.
      assert.equal(takeover.isLeft, isEmpty);
      assert.equal(await takeover.offer(true), false);
      assert.match(
        asked[0]?.message ?? '',
        isEmpty ? /key is still being removed/ : /Nothing was copied/
      );
      assert.equal(orders.length, 0);
      assert.deepEqual(pictureOf(data), before);
      writeFileSync(note, JSON.stringify({ removals: [] }));
      assert.equal(await takeover.offer(true), isEmpty);
    }
  }
);

test(
  'after a copy that never opened, an unclear Lumen is not opened silently',
  onAMac,
  async (t) => {
    const home = aHome(t);
    aLumen(home);
    const first = aTakeover(home);
    const { folder } = first;
    const data = join(folder, 'data');
    aDatabase(data, { records: [] }).close();
    assert.equal(await first.run(), null);
    assert.equal(first.takeover.isPlaced, true);
    // The next start can't look at what was here before.
    const names = readdirSync(folder);
    const before = names.find((name) => name.startsWith('data.before-'));
    writeFileSync(join(folder, before ?? '', 'lumen.db'), 'no database');
    const { takeover, run, asked } = aTakeover(home);
    assert.equal(await run(), null);
    assert.equal(asked.length, 0);
    assert.equal(readFileSync(join(data, 'lumen.db'), 'utf8'), 'no database');
    assert.equal(takeover.isLeft, true);
    // Without such a copy, it may be the work of a person.
    const aside = readdirSync(folder).filter(isAside);
    assert.equal(aside.length, 1);
    rmSync(join(folder, aside[0] ?? ''), { recursive: true });
    assert.equal(takeover.isLeft, false);
  }
);

test(
  'a separate Lumen that nobody may read keeps nobody out here',
  onAMac,
  async (t) => {
    for (const [what, isLeft] of [
      ['a copy', false],
      ['own work', false],
      ['nothing', true],
    ] as const) {
      const home = aHome(t);
      aLumen(home);
      const first = aTakeover(home);
      const data = join(first.folder, 'data');
      if (what === 'own work') aDatabase(data, { records: ['Mine'] }).close();
      if (what === 'a copy') {
        assert.equal(await first.run(), null);
        first.takeover.opened();
      }
      const lumen = join(home, 'Library/Application Support/Lumen');
      chmodSync(lumen, 0);
      try {
        const { takeover, run, asked, orders } = aTakeover(home);
        assert.equal(await run(), null, what);
        assert.equal(asked.length + orders.length, 0, what);
        assert.equal(takeover.isExpected, false, what);
        // The page comes only where nothing is lost behind it.
        assert.equal(takeover.isLeft, isLeft, what);
      } finally {
        chmodSync(lumen, 0o700);
      }
      if (what === 'nothing') assert.equal(existsSync(data), false);
      else assert.equal(valueIn(data, count), what === 'a copy' ? 3 : 1, what);
    }
  }
);
