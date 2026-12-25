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
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { uptime } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3-multiple-ciphers';
import { findHandover, findLumen } from '../src/main/takeover/find.ts';
import {
  already,
  beginAnew,
  noDatabase,
  offer,
  summary,
} from '../src/main/takeover/text.ts';
import {
  aDatabase,
  aHome,
  aLumen,
  aNote,
  aTakeover,
  ID,
  NOW,
  pictureOf,
  sha,
  valueIn,
} from './takeover-help.ts';

const onAMac = { skip: process.platform !== 'darwin' };
const count = 'SELECT count(*) FROM records';
const answerIn = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
/** Copies that never opened are kept beside the data. */
const isAside = (name: string) => name.startsWith('data.aside-');
const besidesAside = (folder: string) =>
  readdirSync(folder).filter((name) => !isAside(name));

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

/** A first start of Lumen here ended before it had a database. */
function aFirstStart(t: test.TestContext) {
  const home = aHome(t);
  aLumen(home);
  const all = aTakeover(home);
  const data = join(all.folder, 'data');
  const put = (name: string, text: string) => {
    mkdirSync(join(data, name, '..'), { recursive: true });
    writeFileSync(join(data, name), text);
  };
  writeFileSync(join(all.folder, 'port'), '50000');
  put(`sample-packs/${'a'.repeat(64)}.zip`, 'zip');
  put('.DS_Store', 'x');
  for (const end of ['', '-wal', '-journal']) put(`lumen.db${end}`, '');
  put('lumen.db-shm', 'x');
  // Its process is gone.
  const lock = { pid: 2 ** 30, at: Date.now(), alone: true };
  put('lumen.instance.lock', JSON.stringify(lock));
  put('lumen.instance.lock.0123456789ab.tmp', '');
  return { ...all, home, data, put };
}

test(
  'a first start that ended before its database leaves room',
  onAMac,
  async (t) => {
    // It can end while the journal of the new, still empty file is written.
    for (const journal of ['', 'x']) {
      const { run, takeover, asked, put } = aFirstStart(t);
      put('lumen.db-journal', journal);
      assert.equal(await run(), null);
      assert.equal(takeover.isPlaced, true);
      // Only whether to copy.
      assert.equal(asked.length, 1);
    }
  }
);

test('the words about a lost database keep an older copy whole', () => {
  for (const [language, stays, goes, kept] of [
    [
      'en',
      /that very file, put it back, leave “lumen\.db-wal” and “lumen\.db-shm”/,
      /older copy.*first copy the whole folder “Lumen\/data”.*even if you restored it later\. Its own AI keys .*enter them again\. Then move “lumen\.db-wal” and “lumen\.db-shm” out of “Lumen\/data”/,
      /Don’t delete them.*empty “lumen\.db” is still there, move it out too/,
    ],
    [
      'vi',
      /chính tệp đó.*để nguyên “lumen\.db-wal” và “lumen\.db-shm” tại chỗ/,
      /bản sao cũ hơn.*trước khi làm bất cứ việc gì khác, hãy sao chép cả thư mục “Lumen\/data”.*đã khôi phục dự án đó\. .*khóa AI riêng.*phải nhập lại\. Sau khi sao chép xong, hãy chuyển “lumen\.db-wal” và “lumen\.db-shm” ra khỏi thư mục gốc “Lumen\/data”/,
      /Đừng xóa hai tệp này.* tệp “lumen\.db” trống, hãy chuyển cả/,
    ],
  ] as const)
    for (const { detail } of [noDatabase(language), beginAnew(language)])
      for (const words of [stays, goes, kept])
        assert.match(detail ?? '', words);
});

test(
  'a lost database is said, and nothing takes its place',
  onAMac,
  async (t) => {
    /** After the click in Lumen, at a start and asked for in the menu. */
    const check = async (
      what: string,
      { home, data, folder }: { home: string; data: string; folder: string },
      isSaidByLumen: boolean
    ) => {
      const before = pictureOf(data);
      const result = aNote(home, { id: `${ID.slice(0, -1)}9` });
      const { run, takeover, asked, answer, orders } = aTakeover(home);
      // Lumen's own page says it, or it stays closed until the person decides.
      answer.button = 0;
      assert.equal(await run(), isSaidByLumen ? null : 'lost', what);
      assert.equal(asked.length, isSaidByLumen ? 0 : 1, what);
      const { state, records } = answerIn(result);
      assert.deepEqual({ state, records }, { state: 'failed', records: 0 });
      answer.button = 1;
      assert.equal(await run(), null, what);
      assert.equal(asked.length, isSaidByLumen ? 0 : 2, what);
      for (const { detail, buttons } of asked) {
        assert.deepEqual(buttons, ['Leave it closed', 'Begin anew'], what);
        assert.match(detail ?? '', /Lumen opens empty here/, what);
        assert.match(detail ?? '', /other files stay/, what);
      }
      assert.equal(await takeover.offer(true), false, what);
      assert.equal(asked.length, isSaidByLumen ? 1 : 3, what);
      assert.doesNotMatch(asked.at(-1)?.detail ?? '', /opens empty/, what);
      for (const { message, detail } of asked) {
        assert.match(message, /database .* is missing or empty/, what);
        assert.doesNotMatch(detail ?? '', /already/, what);
      }
      assert.equal(orders.length, 0, what);
      assert.deepEqual(pictureOf(data), before, what);
      assert.ok(!readdirSync(folder).some((n) => n.startsWith('data.')), what);
    };
    // Lumen writes the first two only once it has a database.
    for (const [name, isSaidByLumen] of [
      ['session-token', true],
      ['key-generations.json', true],
      ['lumen.db-wal', true],
      [`raw/${sha('one')}`, true],
      [`projects/${ID}/raw/one`, true],
      ['lumen.pid', false],
      ['logs.db', false],
      ['desktop.lock', false],
      ['.something', false],
      ['something-new', false],
    ] as const) {
      const start = aFirstStart(t);
      start.put(name, name === 'lumen.pid' ? `{"pid":${2 ** 30}}` : 'x');
      await check(name, start, isSaidByLumen);
    }
    // Also when the separate Lumen is not on this Mac any more.
    const alone = aFirstStart(t);
    alone.put('logs.db', 'x');
    rmSync(join(alone.home, 'Library'), { recursive: true });
    alone.answer.button = 0;
    assert.equal(await alone.run(), 'lost');
    assert.equal(alone.asked.length, 1);
    // A database that lies elsewhere is not lost. Nor is it free, even if it
    // looks unused: what was saved last lies beside the real file.
    const linked = aFirstStart(t);
    aDatabase(join(linked.home, 'elsewhere'), { records: [] }).close();
    rmSync(join(linked.data, 'lumen.db'));
    symlinkSync(
      join(linked.home, 'elsewhere/lumen.db'),
      join(linked.data, 'lumen.db')
    );
    assert.equal(await linked.takeover.offer(true), false);
    assert.match(linked.asked[0]?.detail ?? '', /already has data, or/);
    // One that leads to nothing, or to an empty file, holds nothing.
    for (const isEmpty of [false, true]) {
      const dead = aFirstStart(t);
      const target = join(dead.home, 'elsewhere.db');
      if (isEmpty) writeFileSync(target, '');
      rmSync(join(dead.data, 'lumen.db'));
      symlinkSync(target, join(dead.data, 'lumen.db'));
      dead.answer.button = 0;
      assert.equal(await dead.run(), 'lost');
      assert.equal(dead.orders.length, 0);
      assert.equal(existsSync(target), isEmpty);
    }

    const anApp = () => {
      const home = aHome(t);
      aLumen(home);
      const all = aTakeover(home);
      return { ...all, home, data: join(all.folder, 'data') };
    };
    // No database at all, but saved keys.
    const withKeys = anApp();
    mkdirSync(withKeys.data);
    for (const name of ['key-slots.json', 'key-generations.json'])
      writeFileSync(join(withKeys.data, name), '{}');
    await check('keys', withKeys, true);
    // A copy from Lumen that lost its database.
    const copied = anApp();
    assert.equal(await copied.run(), null);
    copied.takeover.opened();
    copied.takeover.told();
    writeFileSync(join(copied.data, 'session-token'), 'x');
    rmSync(join(copied.data, 'lumen.db'));
    await check('copy', copied, true);
    // The same copy, with a link to a disk that is not there.
    symlinkSync(
      join(copied.home, 'no-disk/lumen.db'),
      join(copied.data, 'lumen.db')
    );
    const result = aNote(copied.home);
    assert.equal(await copied.run(), null);
    assert.equal(answerIn(result).state, 'failed');
    assert.equal(answerIn(result).records, 0);
  }
);

test(
  'a folder that can not be read opens nothing and counts as no copy',
  onAMac,
  async (t) => {
    const home = aHome(t);
    aLumen(home);
    const { run, takeover, asked, orders, folder } = aTakeover(home);
    assert.equal(await run(), null);
    takeover.opened();
    takeover.told();
    const data = join(folder, 'data');
    const before = pictureOf(data);
    const result = aNote(home);
    chmodSync(data, 0o000);
    try {
      assert.equal(await run(), 'unread');
      assert.equal(answerIn(result).state, 'failed');
      assert.equal(answerIn(result).records, 0);
      assert.equal(await takeover.offer(true), false);
      assert.match(asked.at(-1)?.message ?? '', /can’t be read/);
    } finally {
      chmodSync(data, 0o700);
    }
    assert.equal(orders.length, 1);
    assert.deepEqual(pictureOf(data), before);
  }
);

test('a database lost during the copy is asked about', onAMac, async (t) => {
  for (const button of [0, 1]) {
    const home = aHome(t);
    aLumen(home);
    const result = aNote(home);
    const { run, asked, answer, folder } = aTakeover(home, {
      reached(step) {
        if (step !== 'databases') return;
        mkdirSync(join(folder, 'data'));
        writeFileSync(join(folder, 'data/logs.db'), 'x');
        answer.button = button;
      },
    });
    assert.equal(await run(), button === 1 ? null : 'lost');
    assert.deepEqual(
      asked.map(({ buttons }) => buttons[1]),
      ['Copy', 'Begin anew']
    );
    assert.equal(answerIn(result).state, 'failed');
    assert.deepEqual(readdirSync(folder), ['data']);
    assert.deepEqual(readdirSync(join(folder, 'data')), ['logs.db']);
  }
});

test('the days of deleted projects are said when some came along', () => {
  const none = {
    ...{ id: ID, at: NOW, projects: 1, bin: 0, records: 1, chats: 0 },
    ...{ files: 0, recordings: 0, lost: 0, originals: 0, unknown: 0 },
  };
  const says = {
    en: /came along: 2\. They stay here for 30 days from the day of the copy/,
    vi: /sao chép: 2\. .*30 ngày kể từ ngày sao chép.*xóa vĩnh viễn/,
  };
  const aside = { count: 0, place: '' };
  for (const language of ['en', 'vi'] as const) {
    const told = (bin: number) =>
      summary(language, { ...none, bin }, aside).detail ?? '';
    assert.match(told(2), says[language]);
    assert.doesNotMatch(told(0), /30/);
  }
});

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

test(
  'a click in Lumen brings the data after one question',
  onAMac,
  async (t) => {
    const home = aHome(t);
    const from = aLumen(home);
    const result = aNote(home);
    const { takeover, run, asked, folder } = aTakeover(home, {}, 10_000);
    assert.equal(takeover.isExpected, true);
    // It opens this app first and quits then.
    const note = join(from, 'lumen.pid');
    writeFileSync(note, JSON.stringify({ pid: process.pid }));
    setTimeout(() => rmSync(note), 400);
    assert.equal(await run(), null);
    assert.equal(asked.length, 1);
    assert.match(asked[0]?.detail ?? '', /is not encrypted in Tuturuuu/);
    assert.doesNotMatch(asked[0]?.detail ?? '', /Quit Lumen/);
    // Lumen hears of it only when the copy has opened.
    assert.equal(existsSync(result), false);
    takeover.opened();
    const { at } = answerIn(join(folder, 'data/copied.json'));
    assert.deepEqual(answerIn(result), {
      form: 1,
      id: ID,
      state: 'copied',
      records: 3,
      at: new Date(at).toISOString(),
    });
    assert.equal(takeover.isExpected, false);
  }
);

test('a second click finds the copy that is here', onAMac, async (t) => {
  const home = aHome(t);
  aLumen(home);
  const { takeover, run, folder, orders } = aTakeover(home);
  await run();
  takeover.opened();
  const { at } = answerIn(join(folder, 'data/copied.json'));
  // The app was deleted and is new again, and its data stayed.
  const id = 'a1b2c3d4-0000-4000-8000-000000000002';
  const result = aNote(home, { id });
  const next = aTakeover(home);
  assert.equal(await next.run(), null);
  assert.match(next.asked[0]?.message ?? '', /is already here/);
  assert.deepEqual(answerIn(result), {
    form: 1,
    id,
    state: 'copied',
    records: 3,
    at: new Date(at).toISOString(),
  });
  assert.equal(orders.length + next.orders.length, 1);
  // Data that began here is not a copy, whatever the note says.
  rmSync(join(folder, 'data/copied.json'));
  const other = aNote(home, { id: `${id}9` });
  const last = aTakeover(home);
  assert.equal(await last.run(), null);
  assert.equal(answerIn(other).state, 'failed');
});

test('Lumen hears when nothing was copied', onAMac, async (t) => {
  const home = aHome(t);
  const from = aLumen(home);
  const result = aNote(home);
  writeFileSync(join(from, 'lumen.pid'), JSON.stringify({ pid: process.pid }));
  const { run } = aTakeover(home);
  assert.equal(await run(), 'open');
  assert.equal(answerIn(result).state, 'failed');
  rmSync(join(from, 'lumen.pid'));

  rmSync(result);
  const cancel = new AbortController();
  cancel.abort();
  const { run: other, asked } = aTakeover(home);
  assert.equal(await other(cancel.signal), 'cancelled');
  // Lumen was closed, so nobody is asked either.
  assert.equal(asked.length, 0);
  rmSync(result, { force: true });

  // The copy is there, but the engine does not open it.
  const third = aTakeover(home);
  assert.equal(await third.run(), null);
  aTakeover(home).takeover.recover();
  assert.equal(answerIn(result).state, 'failed');
});

test('a no after the click in Lumen copies nothing', onAMac, async (t) => {
  const home = aHome(t);
  aLumen(home);
  const result = aNote(home);
  const { takeover, run, answer, orders, folder } = aTakeover(home);
  answer.button = 0;
  assert.equal(await run(), null);
  assert.equal(orders.length, 0);
  assert.deepEqual(readdirSync(folder), []);
  assert.equal(answerIn(result).state, 'failed');
  // Nobody asks again by itself, and another click counts.
  assert.equal(takeover.isExpected, false);
  assert.equal(await takeover.offer(false), false);
  aNote(home, { id: 'a1b2c3d4-0000-4000-8000-000000000003' });
  answer.button = 1;
  assert.equal(await run(), null);
  assert.equal(takeover.isPlaced, true);
});

test('after a while the person begins again in Lumen', onAMac, async (t) => {
  const home = aHome(t);
  aLumen(home);
  const made = new Date(NOW - 16 * 60_000).toISOString();
  const result = aNote(home, { made });
  const { takeover, run, asked, orders } = aTakeover(home);
  assert.equal(takeover.isExpected, true);
  assert.equal(await run(), null);
  assert.match(asked[0]?.message ?? '', /begin again in Lumen/);
  assert.equal(orders.length, 0);
  assert.equal(answerIn(result).state, 'failed');
  // It says so once.
  assert.equal(takeover.isExpected, false);
});

test('the note chooses no folder', onAMac, (t) => {
  const home = aHome(t);
  const from = aLumen(home);
  const good = () => findHandover(home, NOW) !== null;
  aNote(home);
  assert.equal(good(), true);
  for (const wrong of [
    { data: home },
    { data: '/' },
    { data: 7 },
    { form: 2 },
    { id: '../../x' },
    { made: new Date(NOW + 16 * 60_000).toISOString() },
    { made: 'soon' },
  ]) {
    aNote(home, wrong);
    assert.equal(good(), false, JSON.stringify(wrong));
  }
  aNote(home, { more: 'x'.repeat(5_000) });
  assert.equal(good(), false);
  const path = join(aNote(home), '../from-lumen.json');
  renameSync(path, join(home, 'note'));
  symlinkSync(join(home, 'note'), path);
  assert.equal(good(), false);

  // A link in the place of Lumen's folder is not Lumen's.
  renameSync(from, join(home, 'other'));
  symlinkSync(join(home, 'other'), from);
  assert.equal(findLumen(home), null);
});
