import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type test from 'node:test';
import Database from 'better-sqlite3-multiple-ciphers';
import type { Question } from '../src/main/lumen/lumen.ts';
import {
  type CopyOptions,
  copyLumen,
  failureOf,
} from '../src/main/takeover/copy.ts';
import { Takeover } from '../src/main/takeover/takeover.ts';
import type { Answer, CopyOrder } from '../src/main/takeover/worker.ts';

export const PROJECT = '11111111-2222-4333-8444-555555555555';
export const sha = (text: string) =>
  createHash('sha256').update(text).digest('hex');

export const onAMac = { skip: process.platform !== 'darwin' };
export const count = 'SELECT count(*) FROM records';
export const answerIn = (path: string) =>
  JSON.parse(readFileSync(path, 'utf8'));
/** Copies that never opened are kept beside the data. */
export const isAside = (name: string) => name.startsWith('data.aside-');

export function aHome(t: test.TestContext): string {
  // The way to the usual folder leads over a link on a Mac.
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'takeover-')));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return home;
}

/** The tables of Lumen that the copy reads, and one that it doesn't know. */
export function aDatabase(
  folder: string,
  { format = 23, records = ['Buy rice', 'Call Mai'], running = true } = {}
): Database.Database {
  mkdirSync(folder, { recursive: true });
  const db = new Database(join(folder, 'lumen.db'));
  db.pragma('journal_mode = WAL');
  db.exec(`
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE records (id TEXT PRIMARY KEY, data TEXT, deleted INTEGER);
    CREATE TABLE chat_threads (id TEXT PRIMARY KEY, title TEXT);
    CREATE TABLE raw_inputs (id TEXT PRIMARY KEY);
    CREATE TABLE raw_blobs (hash TEXT PRIMARY KEY);
    CREATE TABLE local_projects (id TEXT PRIMARY KEY, name TEXT);
    CREATE TABLE mind_sources (id TEXT PRIMARY KEY, path TEXT UNIQUE);
    CREATE TABLE later (number INTEGER, bytes BLOB);
    CREATE VIRTUAL TABLE words USING fts5 (text);
  `);
  const add = db.prepare('INSERT INTO records VALUES (?, ?, 0)');
  records.forEach((text, number) => {
    add.run(`r${number}`, text);
    db.prepare('INSERT INTO words VALUES (?)').run(text);
  });
  if (running)
    db.prepare('INSERT INTO meta VALUES (?, ?)').run(
      'setting.mind.running',
      'true'
    );
  db.pragma(`user_version = ${format}`);
  return db;
}

/** Invented data where the Lumen app keeps it: two projects, files and keys. */
export function aLumen(home: string, format = 23): string {
  const data = join(home, 'Library/Application Support/Lumen/data');
  const db = aDatabase(data, { format });
  const own = join(data, 'uploads/plan.zip');
  db.prepare('INSERT INTO raw_blobs VALUES (?)').run(sha('An original'));
  db.prepare("INSERT INTO chat_threads VALUES ('c', 'Rice')").run();
  db.prepare("INSERT INTO records VALUES ('gone', 'Old', 1)").run();
  db.prepare('INSERT INTO local_projects VALUES (?, ?)').run('first', 'First');
  db.prepare('INSERT INTO local_projects VALUES (?, ?)').run(PROJECT, 'Second');
  const source = db.prepare('INSERT INTO mind_sources VALUES (?, ?)');
  source.run('own', own);
  source.run('elsewhere', '/Volumes/Papers');
  db.prepare('INSERT INTO later VALUES (?, ?)').run(7, Buffer.from('bytes'));
  db.close();
  const second = join(data, 'projects', PROJECT);
  // No setting means that Autopilot runs.
  aDatabase(second, {
    format,
    records: ['Tide table'],
    running: false,
  }).close();

  const put = (path: string, text: string) => {
    mkdirSync(join(data, path, '..'), { recursive: true });
    writeFileSync(join(data, path), text);
  };
  put(`raw/${sha('An original')}`, 'An original');
  put('uploads/plan.zip', 'zip');
  put('preferences.json', '{}');
  put('secrets.json', 'a made-up key');
  put('key-slots.json', '{}');
  put('session-token', 'token');
  put('voice/one.kept', 'sound');
  put('voice/kept.json', '{"days":30,"items":[{"id":"one"}]}');
  put('deleted-projects.json', '{}');
  put('deleted-projects.json.0123456789ab.tmp', '{');
  put(`projects/${PROJECT}/in-use.json`, '{"at":1}');
  put('strange-thing', '?');
  return data;
}

/** Every file with its content and dates. */
export function pictureOf(folder: string, path = ''): Record<string, string> {
  const all: Record<string, string> = {};
  for (const name of readdirSync(join(folder, path)).sort()) {
    const inner = join(path, name);
    const info = lstatSync(join(folder, inner), { bigint: true });
    if (info.isSymbolicLink())
      all[inner] = `link ${readlinkSync(join(folder, inner))}`;
    else if (info.isDirectory()) {
      all[inner] = `folder ${info.mtimeNs}`;
      Object.assign(all, pictureOf(folder, inner));
    } else
      all[inner] =
        `${info.mode} ${info.mtimeNs} ${sha(readFileSync(join(folder, inner), 'latin1'))}`;
  }
  return all;
}

export function valueIn(folder: string, sql: string): unknown {
  // A look at a copy, because a look can change a database.
  const place = mkdtempSync(join(tmpdir(), 'look-'));
  try {
    for (const end of ['', '-wal'])
      if (existsSync(join(folder, `lumen.db${end}`)))
        cpSync(join(folder, `lumen.db${end}`), join(place, `lumen.db${end}`));
    const db = new Database(join(place, 'lumen.db'));
    try {
      return db.prepare(sql).pluck().get();
    } finally {
      db.close();
    }
  } finally {
    rmSync(place, { recursive: true, force: true });
  }
}

export const NOW = Date.parse('2026-12-27T13:00:00Z');
export const ID = 'a1b2c3d4-0000-4000-8000-000000000001';

/** The person has clicked in Lumen. */
export function aNote(home: string, more: object = {}): string {
  const folder = join(
    home,
    'Library/Application Support/Lumen/upgrade/handover'
  );
  mkdirSync(folder, { recursive: true });
  const note = {
    form: 1,
    id: ID,
    lumen: '0.7.1',
    data: join(home, 'Library/Application Support/Lumen/data'),
    format: 23,
    made: new Date(NOW - 5_000).toISOString(),
    ...more,
  };
  writeFileSync(join(folder, 'from-lumen.json'), JSON.stringify(note));
  return join(folder, 'result.json');
}

export function aTakeover(
  home: string,
  more: Partial<CopyOptions> = {},
  waitMs = 0,
  isOver = false
) {
  const asked: Question[] = [];
  const answer: {
    button: number | Promise<number>;
    signal?: AbortSignal | undefined;
  } = { button: 1 };
  const orders: CopyOrder[] = [];
  const folder = join(home, 'app/Lumen');
  mkdirSync(folder, { recursive: true });
  const takeover = new Takeover({
    home,
    folder,
    later: join(home, 'app/lumen-later'),
    language: 'en',
    now: () => NOW,
    waitMs,
    isOver,
    async ask(question, signal) {
      asked.push(question);
      answer.signal = signal;
      return answer.button;
    },
    async copy(order, signal): Promise<Answer> {
      orders.push(order);
      if (signal.aborted) return { failure: 'cancelled' };
      try {
        return { copied: copyLumen({ ...order, ...more }) };
      } catch (error) {
        return { failure: failureOf(error).why };
      }
    },
  });
  const run = (signal = new AbortController().signal) =>
    takeover.prepare(signal, () => {});
  return { takeover, run, asked, answer, orders, folder };
}
