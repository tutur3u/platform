import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { uptime } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3-multiple-ciphers';
import {
  type CopyFailure,
  type CopyOptions,
  copyLumen,
  isInUse,
} from '../src/main/takeover/copy.ts';
import {
  compareDatabases,
  NEWEST_FORMAT,
  OLDEST_FORMAT,
} from '../src/main/takeover/databases.ts';
import { missingSpace } from '../src/main/takeover/files.ts';
import {
  aHome,
  aLumen,
  pictureOf,
  PROJECT,
  sha,
  valueIn,
} from './takeover-help.ts';

const onAMac = { skip: process.platform !== 'darwin' };

function aCopy(t: test.TestContext, format?: number) {
  const home = aHome(t);
  const from = aLumen(home, format);
  // The app's own folder lies beside Lumen's, not around it.
  mkdirSync(join(home, 'app'));
  const to = join(home, 'app/made');
  const place = join(home, 'app/data');
  const copy = (more: Partial<CopyOptions> = {}) =>
    copyLumen({ from, to, place, ...more });
  /** The copy fails, leaves nothing, and Lumen's folder is as it was. */
  const fails = (why: CopyFailure, more: Partial<CopyOptions> = {}) => {
    const before = pictureOf(from);
    assert.throws(() => copy(more), { why });
    assert.equal(existsSync(to), false, why);
    assert.deepEqual(pictureOf(from), before, why);
  };
  return { home, from, to, place, copy, fails };
}

test('a copy holds everything of the person', onAMac, (t) => {
  const { from, to, place, copy } = aCopy(t);
  const before = pictureOf(from);
  const { id, at, ...counts } = copy();
  assert.deepEqual(pictureOf(from), before);
  assert.match(id, /^[0-9a-f-]{36}$/);
  assert.ok(at > 0);
  assert.deepEqual(counts, {
    projects: 2,
    bin: 0,
    records: 3,
    chats: 1,
    files: 3,
    recordings: 1,
    lost: 0,
    originals: 0,
    unknown: 1,
  });
  assert.equal(
    valueIn(to, "SELECT data FROM records WHERE id = 'r1'"),
    'Call Mai'
  );
  assert.equal(
    readFileSync(join(to, 'raw', sha('An original')), 'utf8'),
    'An original'
  );
  // Paths into the old folder lead to the place the copy gets afterwards.
  const path = (id: string) =>
    valueIn(to, `SELECT path FROM mind_sources WHERE id = '${id}'`);
  assert.equal(path('own'), join(place, 'uploads/plan.zip'));
  assert.equal(path('elsewhere'), '/Volumes/Papers');
});

test(
  'Autopilot waits in every project, and keys and recordings stay',
  onAMac,
  (t) => {
    const { to, copy } = aCopy(t);
    copy();
    const running = "SELECT value FROM meta WHERE key = 'setting.mind.running'";
    assert.equal(valueIn(to, running), 'false');
    assert.equal(valueIn(join(to, 'projects', PROJECT), running), 'false');
    assert.deepEqual(readdirSync(to).sort(), [
      'copied.json',
      'lumen.db',
      'preferences.json',
      'projects',
      'raw',
      'uploads',
      'voice',
    ]);
    assert.deepEqual(readdirSync(join(to, 'voice')), ['kept.json']);
    assert.deepEqual(
      JSON.parse(readFileSync(join(to, 'voice/kept.json'), 'utf8')),
      { days: 30, items: [] }
    );
  }
);

test(
  'no project sends its records to a model on the internet by itself',
  onAMac,
  (t) => {
    const { from, to, copy } = aCopy(t);
    const agreed = { provider: 'gemini', model: 'made-up', at: 1 };
    const chosen = ['embeddings.model', 'embeddings.provider'];
    for (const part of ['', join('projects', PROJECT)]) {
      const db = new Database(join(from, part, 'lumen.db'));
      const add = db.prepare('INSERT INTO meta VALUES (?, ?)');
      for (const name of ['embeddings.cloud', 'embeddings.next', ...chosen])
        add.run(`setting.${name}`, JSON.stringify(agreed));
      db.close();
    }
    const before = pictureOf(from);
    copy();
    assert.deepEqual(pictureOf(from), before);
    const of = "FROM meta WHERE key GLOB 'setting.embeddings.*'";
    for (const part of ['', join('projects', PROJECT)]) {
      const place = join(to, part);
      // The agreement is gone, and the search has no model any more.
      assert.equal(valueIn(place, `SELECT count(*) ${of}`), 1);
      assert.equal(
        valueIn(place, setting('setting.embeddings.provider')),
        'off'
      );
    }
  }
);

const WAITS = {
  'setting.ai.index.ended': 'true',
  'setting.mind.running': 'false',
  'setting.mind.told': '[""]',
};
const setting = (key: string) => `SELECT value FROM meta WHERE key = '${key}'`;

test(
  'no model elsewhere reads anything in a copy before a new yes',
  onAMac,
  (t) => {
    const { from, to, copy } = aCopy(t);
    const agreed = '["[\\"openai\\",\\"cloud\\",\\"\\"]"]';
    // The first project was asked before and kept a yes. The other has no rows.
    const db = new Database(join(from, 'lumen.db'));
    const add = db.prepare('INSERT INTO meta VALUES (?, ?)');
    add.run('setting.ai.index.ended', 'true');
    add.run('setting.mind.told', agreed);
    add.run('setting.ai.agreed', agreed);
    add.run('setting.mind.ai', 'true');
    db.close();
    const before = pictureOf(from);
    copy();
    assert.deepEqual(pictureOf(from), before);
    for (const part of ['', join('projects', PROJECT)]) {
      for (const [key, value] of Object.entries(WAITS))
        assert.equal(valueIn(join(to, part), setting(key)), value, key);
      assert.equal(
        valueIn(join(to, part), setting('setting.ai.agreed')),
        undefined
      );
    }
    // Whether background work is wanted at all stays the choice of the person.
    assert.equal(valueIn(to, setting('setting.mind.ai')), 'true');
  }
);

/** Each is a yes that would count again without a new question. */
const STANDING = [
  ...['mind.told.questions', 'web.enabled', 'voice.records'],
  ...['voice.records.agreed', 'voice.natural.agreed'],
];
for (const name of STANDING)
  test(`a yes to ${name} ends with the copy`, onAMac, (t) => {
    const { from, to, copy, home } = aCopy(t);
    const key = `setting.${name}`;
    const parts = ['', join('projects', PROJECT)];
    for (const part of parts) {
      const db = new Database(join(from, part, 'lumen.db'));
      const add = db.prepare('INSERT INTO meta VALUES (?, ?)');
      add.run(key, 'true');
      // What a limit says is no yes, so it stays.
      add.run('setting.web.dailyCredits', '20');
      db.close();
    }
    const before = pictureOf(from);
    const { at } = copy();
    assert.deepEqual(pictureOf(from), before);
    for (const part of parts) {
      const place = join(to, part);
      assert.equal(valueIn(place, setting(key)), undefined, part);
      assert.equal(valueIn(place, setting('setting.web.dailyCredits')), '20');
    }
    // A copy that still has it is refused.
    const second = join('projects', PROJECT, 'lumen.db');
    const passes = (sql: string) => {
      const [old, now] = [join(home, 'old.db'), join(home, 'now.db')];
      cpSync(join(from, second), old);
      cpSync(join(to, second), now);
      const db = new Database(now);
      db.exec(sql);
      db.close();
      return compareDatabases(old, now, [], at);
    };
    assert.equal(passes(''), true);
    assert.equal(passes(`INSERT INTO meta VALUES ('${key}', 'true')`), false);
  });

const BIN = 'setting.projects.deleted';
const aProject = (id: string, more: object) => ({
  ...{ id, name: 'Kho cũ', workspaceId: 'w', workspace: 'Bếp ăn' },
  ...more,
});

test('the days in the bin begin with the copy', onAMac, (t) => {
  const { from, to, place, copy } = aCopy(t);
  const old = Date.now() - 40 * 86_400_000;
  const bin = [
    aProject(PROJECT, { deletedAt: old }),
    // Lumen takes this for a very old date.
    aProject('two', { deletedAt: null, kept: true }),
    null,
  ];
  const write = (value: string) => {
    const db = new Database(join(from, 'lumen.db'));
    db.prepare('INSERT OR REPLACE INTO meta VALUES (?, ?)').run(BIN, value);
    db.close();
  };
  write(JSON.stringify(bin));
  const before = pictureOf(from);
  const { at, bin: waiting } = copy();
  // Lumen's list also names one whose folder is gone.
  assert.equal(waiting, 1);
  assert.deepEqual(pictureOf(from), before);
  assert.deepEqual(JSON.parse(valueIn(to, setting(BIN)) as string), [
    aProject(PROJECT, { deletedAt: at }),
    aProject('two', { deletedAt: at, kept: true }),
    null,
  ]);

  // Any other date or project in the copy is refused.
  const changes = [{ id: 'own', path: join(place, 'uploads/plan.zip') }];
  let looks = 0;
  const compare = (since: number) => {
    const files = [from, to].map((folder) => {
      looks += 1;
      const file = join(place, `../look-${looks}`);
      cpSync(join(folder, 'lumen.db'), file);
      return file;
    }) as [string, string];
    return compareDatabases(...files, changes, since);
  };
  assert.equal(compare(at), true);
  assert.equal(compare(at + 1), false);
  const db = new Database(join(to, 'lumen.db'));
  const fewer = JSON.stringify([aProject(PROJECT, { deletedAt: at })]);
  db.prepare('UPDATE meta SET value = ? WHERE key = ?').run(fewer, BIN);
  db.close();
  assert.equal(compare(at), false);

  // What Lumen can't read either comes along as it is.
  for (const value of ['{"id":', '{}', '"one"']) {
    write(value);
    rmSync(to, { recursive: true });
    assert.equal(copy().bin, 0);
    assert.equal(valueIn(to, setting(BIN)), value);
  }
});

test('a copy that lets anything go on is refused', onAMac, (t) => {
  const { home, from, to, place, copy } = aCopy(t);
  const db = new Database(join(from, 'lumen.db'));
  const add = db.prepare('INSERT INTO meta VALUES (?, ?)');
  add.run('setting.ai.agreed', '[]');
  add.run('setting.budget.monthly', '5');
  db.close();
  const { at } = copy();
  const changes = [{ id: 'own', path: join(place, 'uploads/plan.zip') }];
  let looks = 0;
  /** Whether the copy still passes once this was done to it. */
  const passes = (sql = '') => {
    looks += 1;
    const [old, now] = [join(home, `old-${looks}`), join(home, `now-${looks}`)];
    cpSync(join(from, 'lumen.db'), old);
    cpSync(join(to, 'lumen.db'), now);
    const db = new Database(now);
    db.exec(sql);
    db.close();
    return compareDatabases(old, now, changes, at);
  };
  assert.equal(passes(), true);
  for (const key of Object.keys(WAITS)) {
    assert.equal(passes(`DELETE FROM meta WHERE key = '${key}'`), false, key);
    const other = `UPDATE meta SET value = '[]' WHERE key = '${key}'`;
    assert.equal(passes(other), false, key);
  }
  for (const key of ['ai.agreed', 'embeddings.cloud', 'embeddings.next']) {
    const back = `INSERT INTO meta VALUES ('setting.${key}', '[]')`;
    assert.equal(passes(back), false, key);
  }
  const more = "UPDATE meta SET value = '50' WHERE key LIKE '%monthly'";
  assert.equal(passes(more), false);
});

test(
  'what Lumen had not folded into its database yet comes along',
  onAMac,
  (t) => {
    const { from, to, copy } = aCopy(t);
    // As after a power cut: the last record is only in the log beside it.
    const open = new Database(join(from, 'lumen.db'));
    open.pragma('wal_autocheckpoint = 0');
    open.prepare("INSERT INTO records VALUES ('late', 'Late', 0)").run();
    const { size } = statOf(join(from, 'lumen.db-wal'));
    assert.ok(size > 0);
    try {
      assert.equal(copy().records, 4);
    } finally {
      open.close();
    }
    assert.equal(
      valueIn(to, "SELECT data FROM records WHERE id = 'late'"),
      'Late'
    );
  }
);
const statOf = (path: string) => ({ size: readFileSync(path).length });

test('data of another format is refused', onAMac, (t) => {
  aCopy(t, 21).fails('too-old');
  aCopy(t, 24).fails('too-new');
  // Lumen reads the same two numbers in the app.
  const file = new URL('../packaging/lumen-takeover.json', import.meta.url);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {
    formats: [OLDEST_FORMAT, NEWEST_FORMAT],
  });
});

test('one older project stops the copy until Lumen updates it', onAMac, (t) => {
  // Lumen updates a project only when somebody opens it.
  const { from, copy, fails } = aCopy(t);
  const update = (format: number) => {
    const db = new Database(join(from, 'projects', PROJECT, 'lumen.db'));
    db.pragma(`user_version = ${format}`);
    db.close();
  };
  update(OLDEST_FORMAT - 1);
  fails('too-old');
  // The same for one in the bin, which has a folder but is in no list.
  const db = new Database(join(from, 'lumen.db'));
  db.prepare('DELETE FROM local_projects WHERE id = ?').run(PROJECT);
  db.close();
  fails('too-old');
  update(OLDEST_FORMAT);
  assert.equal(copy().projects, 1);
});

test('a full disk leaves nothing behind, and later it works', onAMac, (t) => {
  const { copy, fails } = aCopy(t);
  fails('full', { free: 1_000_000 });
  // The disk can also fill up on the way.
  const full = Object.assign(new Error('full'), { code: 'ENOSPC' });
  for (const step of ['files', 'databases', 'checked'])
    fails('full', {
      reached(at) {
        if (at === step) throw full;
      },
    });
  assert.equal(copy().records, 3);
});

test('on another disk every file needs its space', onAMac, (t) => {
  const home = aHome(t);
  const needs = { from: '/dev', to: home, files: 7, databases: 10 };
  assert.equal(missingSpace(needs, 0), 500_000_037);
  assert.equal(missingSpace(needs, 500_000_037), 0);
});

test('a change in Lumen during the copy is noticed', onAMac, (t) => {
  for (const [step, change] of [
    [
      'files',
      (from: string) => appendFileSync(join(from, 'lumen.db-wal'), 'x'),
    ],
    ['databases', (from: string) => writeFileSync(join(from, 'new'), '')],
    ['checked', (from: string) => rmSync(join(from, 'preferences.json'))],
  ] as const) {
    const { from, to, copy } = aCopy(t);
    assert.throws(
      () => copy({ reached: (at) => at === step && change(from) }),
      { why: /changed|failed/ },
      step
    );
    assert.equal(existsSync(to), false);
  }
});

test('an open Lumen is left alone', onAMac, (t) => {
  const { from, copy, fails } = aCopy(t);
  const note = join(from, 'lumen.pid');
  const say = (value: object) => writeFileSync(note, JSON.stringify(value));
  say({ pid: process.pid });
  fails('open');
  say({ pid: 'unclear' });
  fails('open');
  // The number of a Lumen that is gone belongs to another process now.
  say({ pid: process.pid, startedAt: '2020-01-01T00:00:00.000Z' });
  assert.equal(isInUse(from), false);
  assert.equal(copy().records, 3);

  // A note that can't be read counts until the computer has started again.
  writeFileSync(note, 'half a no');
  assert.equal(isInUse(from), true);
  const before = Date.now() / 1_000 - uptime() - 120;
  utimesSync(note, before, before);
  assert.equal(isInUse(from), false);
  rmSync(note);

  // A process that is gone may have started another Lumen, or says it has not.
  const { pid } = spawnSync('/usr/bin/true');
  const lock = join(from, 'lumen.instance.lock');
  const at = Date.now();
  writeFileSync(lock, JSON.stringify({ pid, at }));
  assert.equal(isInUse(from), true);
  writeFileSync(lock, JSON.stringify({ pid, at, alone: true }));
  assert.equal(isInUse(from), false);
  writeFileSync(lock, JSON.stringify({ pid, at: before * 1_000 }));
  assert.equal(isInUse(from), false);
});

test('a damaged database is refused', onAMac, (t) => {
  const { from, fails } = aCopy(t);
  const path = join(from, 'lumen.db');
  const bytes = readFileSync(path);
  bytes.fill(7, 4_096, 12_288);
  writeFileSync(path, bytes);
  fails('damaged');
  writeFileSync(path, 'no database at all, but a text of some length');
  fails('damaged');
});

test('no link leads the copy out of the folder', onAMac, (t) => {
  for (const [path, target] of [
    ['raw/link', '/etc/hosts'],
    ['uploads/folder', '..'],
    ['models/one', '../../secrets.json'],
  ] as const) {
    const { from, fails } = aCopy(t);
    mkdirSync(join(from, path, '..'), { recursive: true });
    symlinkSync(target, join(from, path));
    fails('unusual');
  }
  const { from, fails } = aCopy(t);
  rmSync(join(from, 'projects'), { recursive: true });
  symlinkSync('/tmp', join(from, 'projects'));
  fails('unusual');
});

test(
  'originals and projects that were gone before are counted',
  onAMac,
  (t) => {
    const { from, copy } = aCopy(t);
    writeFileSync(join(from, 'raw', sha('An original')), 'changed');
    utimesSync(join(from, 'raw', sha('An original')), 1, 1);
    rmSync(join(from, 'projects', PROJECT), { recursive: true });
    const { lost, originals, projects } = copy();
    assert.deepEqual(
      { lost, originals, projects },
      { lost: 1, originals: 1, projects: 1 }
    );
  }
);

test('a project that nobody has opened keeps its folder', onAMac, (t) => {
  const { from, to, copy } = aCopy(t);
  const ids = ['2', '3', '4'].map((n) => PROJECT.replaceAll('1', n));
  const [unopened, seen, lost] = ids as [string, string, string];
  const db = new Database(join(from, 'lumen.db'));
  for (const id of ids) {
    db.prepare('INSERT INTO local_projects VALUES (?, ?)').run(id, id);
    mkdirSync(join(from, 'projects', id));
  }
  db.close();
  // The Finder was in one of them. Another one has files, but no database.
  writeFileSync(join(from, 'projects', seen, '.DS_Store'), 'x');
  mkdirSync(join(from, 'projects', lost, 'raw'));
  const before = pictureOf(from);
  assert.equal(copy().lost, 1);
  assert.deepEqual(pictureOf(from), before);
  assert.deepEqual(readdirSync(join(to, 'projects', unopened)), []);
  assert.deepEqual(readdirSync(join(to, 'projects', seen)), []);
  assert.deepEqual(readdirSync(join(to, 'projects', lost)), ['raw']);
});

test('a project that lost its database is counted', onAMac, (t) => {
  const { from, to, copy } = aCopy(t);
  const ids = ['2', '3'].map((n) => PROJECT.replaceAll('1', n));
  const db = new Database(join(from, 'lumen.db'));
  for (const id of ids) {
    db.prepare('INSERT INTO local_projects VALUES (?, ?)').run(id, id);
    mkdirSync(join(from, 'projects', id));
  }
  const note = db.prepare('INSERT OR REPLACE INTO meta VALUES (?, ?)');
  // Lumen notes who had a database. The other one was never opened.
  for (const [list, lost] of [
    [JSON.stringify([PROJECT, ids[0]]), 1],
    ['{"', 0],
    ['{}', 0],
  ] as const) {
    note.run('setting.projects.begun', list);
    assert.equal(copy().lost, lost, list);
    for (const id of ids)
      assert.deepEqual(readdirSync(join(to, 'projects', id)), []);
    rmSync(to, { recursive: true });
  }
  db.close();
});

test('nothing is written over what is there', onAMac, (t) => {
  const { to, copy } = aCopy(t);
  mkdirSync(to);
  writeFileSync(join(to, 'mine'), 'mine');
  assert.throws(() => copy(), { why: 'failed' });
  assert.equal(readFileSync(join(to, 'mine'), 'utf8'), 'mine');
});
