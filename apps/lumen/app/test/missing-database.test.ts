import { Database } from 'bun:sqlite';
import { afterEach, expect, test } from 'bun:test';
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { upgradeRuntime } from '../src/cli-upgrade-runtime';
import { refuseMissing } from '../src/db/missing';
import { bindProject } from '../src/mcp/project';
import { dispatch } from '../src/server/router';
import type { LocalProject } from '../src/workspaces/catalog';
import { memoryKeychain, temporaryHome } from './helpers';

const cleanups: (() => void)[] = [];
afterEach(() => { for (const clean of cleanups.splice(0).reverse()) clean(); });

const notes = 'collections/default-notes/records';
type Page = { total: number };

function place() {
  const data = temporaryHome();
  cleanups.push(data.cleanup);
  const options = { keychain: memoryKeychain(), logsPath: ':memory:' };
  const start = () => {
    const app = openApp(data.home, options);
    let closed = false;
    const close = () => { if (!closed) app.close(); closed = true; };
    cleanups.push(close);
    const ask = <T>(path: string, project?: string, body?: object) => dispatch(app.routes, new Request(`http://localhost/api/${path}`, {
      method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(project && { 'x-lumen-project': project }) }, ...(body && { body: JSON.stringify(body) }),
    })) as Promise<T>;
    return { ask, close, app };
  };
  return { home: data.home, options, start };
}
const cli = (home: string, ...args: string[]) => {
  const run = Bun.spawnSync([process.execPath, 'src/cli.ts', ...args], {
    cwd: join(import.meta.dir, '..'), env: { HOME: join(home, '..'), LUMEN_HOME: home, PATH: process.env.PATH ?? '', LUMEN_KEYCHAIN: 'off' }, stdout: 'pipe', stderr: 'pipe',
  });
  return { code: run.exitCode, said: run.stdout.toString() + run.stderr.toString() };
};
const lose = (folder: string) => { for (const end of ['', '-wal', '-shm']) rmSync(join(folder, `lumen.db${end}`), { force: true }); };
/** Every file with its content, but the lock that each command takes. */
function picture(folder: string, from = folder): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((item) => {
    const path = join(folder, item.name);
    if (item.isDirectory()) return [`${path.slice(from.length)}/`, ...picture(path, from)];
    return item.name.startsWith('lumen.instance.lock') ? [] : [`${path.slice(from.length)} ${Bun.hash(readFileSync(path))}`];
  }).sort();
}

test('a folder that was used and lost its database is refused in plain words, and nothing in it changes', () => {
  const at = place();
  // Each of these alone says that there was a database.
  const signs = ['lumen.pid', 'secrets.json', 'session-token', 'key-generations.json', `raw/${'a'.repeat(64)}`, 'backups/lumen-2026-12-24T10:00:00.000Z.db', `projects/${crypto.randomUUID()}/raw/x`,
    `uploads/${crypto.randomUUID()}.zip`, `voice/${crypto.randomUUID()}.kept`, 'lumen.db-wal'];
  signs.forEach((sign, index) => {
    const home = join(at.home, String(index));
    mkdirSync(join(home, sign, '..'), { recursive: true });
    writeFileSync(join(home, sign), 'x');
    // An empty file is no database either.
    if (index % 2) writeFileSync(join(home, 'lumen.db'), '');
    const before = picture(home);
    const { code, said } = cli(home, 'collections');
    expect([sign, code]).toEqual([sign, 74]);
    expect(cli(home, 'collections').code).toBe(74);
    expect(said).toContain(`Lumen’s database is missing or empty: ${join(home, 'lumen.db')}\nNothing was opened or changed.`);
    expect(said).toContain('Không tìm thấy cơ sở dữ liệu của Lumen');
    expect(picture(home)).toEqual(before);
  });
}, 60_000);

test('a new folder still begins, also after a stop before its database was there', () => {
  const at = place();
  const begins = (name: string, ...left: string[]) => {
    const home = join(at.home, name);
    if (left.length) mkdirSync(home);
    for (const file of left) writeFileSync(join(home, file), '');
    expect([name, cli(home, 'collections').code]).toEqual([name, 0]);
    expect(statSync(join(home, 'lumen.db')).size).toBeGreaterThan(0);
    // And it opens again.
    expect(cli(home, 'collections').code).toBe(0);
  };
  begins('new');
  begins('stopped', 'lumen.db', 'lumen.db-wal', 'lumen.db-shm', '.DS_Store');
  // An upgrade makes this one first.
  begins('upgraded', 'logs.db');
}, 60_000);

test('an upgrade stops before it changes anything, and what is left of the database stays', async () => {
  const { home } = place();
  writeFileSync(join(home, 'session-token'), 'x');
  writeFileSync(join(home, 'lumen.db-wal'), 'the last saves');
  const before = picture(home);
  let went = false;
  await expect(upgradeRuntime(home).lock('data', async () => { went = true; })).rejects.toMatchObject({ code: 'database_missing' });
  expect(went).toBe(false);
  expect(picture(home)).toEqual(before);
});

test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('a folder that cannot be read does not count as empty', () => {
  const { home } = place();
  mkdirSync(join(home, 'projects'));
  chmodSync(join(home, 'projects'), 0);
  try { expect(() => refuseMissing(home)).toThrow('EACCES'); } finally { chmodSync(join(home, 'projects'), 0o700); }
  expect(() => refuseMissing(home)).not.toThrow();
});

test('the way back that the words tell keeps the backup and the last saves', async () => {
  const at = place();
  const first = at.start();
  const save = () => first.ask(notes, undefined, { data: { title: 'One' } });
  await save();
  const [backup, original] = [join(at.home, 'backup.db'), join(at.home, 'original.db')];
  first.app.db.run('VACUUM INTO ?', [backup]);
  await save();
  // As after a crash: the last saves are only in the log beside the database.
  const kept = ['-wal', '-shm'].map((end) => [`lumen.db${end}`, readFileSync(join(at.home, `lumen.db${end}`))] as const);
  cpSync(join(at.home, 'lumen.db'), original);
  first.close();
  lose(at.home);
  for (const [name, content] of kept) writeFileSync(join(at.home, name), content);
  expect(kept[0]![1].length).toBeGreaterThan(0);
  const { code, said } = cli(at.home, 'collections');
  expect(code).not.toBe(0);
  expect(said).toContain('To use any older copy, from the folder “backups” beside it or from anywhere else, first move lumen.db-wal and lumen.db-shm out of this folder');
  expect(said).toContain('trước hết hãy chuyển lumen.db-wal và lumen.db-shm ra khỏi thư mục này');

  const away = place().home;
  for (const [name] of kept) renameSync(join(at.home, name), join(away, name));
  cpSync(backup, join(at.home, 'lumen.db'));
  const restored = at.start();
  expect(await restored.ask<Page>(notes)).toMatchObject({ total: 1 });
  expect(restored.app.db.query('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
  restored.close();

  // The original with what lay beside it has both.
  lose(at.home);
  for (const [name] of kept) renameSync(join(away, name), join(at.home, name));
  cpSync(original, join(at.home, 'lumen.db'));
  expect(await at.start().ask<Page>(notes)).toMatchObject({ total: 2 });
});

test('one project without its database is refused and stays as it is, and the others open', async () => {
  const at = place();
  const first = at.start();
  const make = (name: string) => first.ask<LocalProject>('workspaces', undefined, { name: `${name} space`, project: name });
  const [kept, lost, later] = [await make('Kept'), await make('Lost'), await make('Later')];
  for (const { id } of [kept, lost]) await first.ask(notes, id, { data: { title: 'One' } });
  first.close();
  const folder = join(at.home, 'projects', lost.id);
  lose(folder);
  // What a system leaves in a folder is no sign of use.
  for (const name of ['.DS_Store', '._.DS_Store', '._lumen.db', '.localized', 'Icon\r', 'desktop.ini', 'Thumbs.db']) writeFileSync(join(at.home, 'projects', later.id, name), 'x');
  // Nothing else is left in it, so only the note says that there was one.
  for (const name of readdirSync(folder)) rmSync(join(folder, name), { recursive: true });
  for (let start = 1; start <= 2; start++) {
    const { ask, close } = at.start();
    for (let time = 1; time <= 2; time++) {
      const refusal = await ask(notes, lost.id).catch((error: unknown) => error);
      expect(refusal).toMatchObject({ code: 'project_database_missing', status: 409 });
      expect((refusal as { detail: string }).detail).toEndWith(join('projects', lost.id, 'lumen.db'));
    }
    expect(readdirSync(folder)).toEqual([]);
    expect(await ask<Page>(notes)).toMatchObject({ total: 0 });
    expect(await ask<Page>(notes, kept.id)).toMatchObject({ total: 1 });
    // Made before, and opened now for the first time.
    expect(await ask<Page>(notes, later.id)).toMatchObject({ total: 0 });
    close();
  }
  // A connected program hears the same.
  const run = bindProject(at.home, { project: lost.id, write: false, provider: false }, async (action) => action(), at.options);
  expect(await run(new AbortController().signal, async () => 'opened').catch((error: { code: string }) => error.code)).toBe('project_database_missing');
  expect(existsSync(join(folder, 'lumen.db'))).toBe(false);
  // Put back, it opens as before.
  cpSync(join(at.home, 'projects', kept.id, 'lumen.db'), join(folder, 'lumen.db'));
  expect(await at.start().ask<Page>(notes, lost.id)).toMatchObject({ total: 1 });
});

test('a project of an earlier Lumen, which left no note, is refused too when anything else of it is there', async () => {
  const at = place();
  const first = at.start();
  const [used, opened] = [await first.ask<LocalProject>('workspaces', undefined, { name: 'A', project: 'A' }), await first.ask<LocalProject>('workspaces', undefined, { name: 'B', project: 'B' })];
  for (const { id } of [used, opened]) await first.ask(notes, id, { data: { title: 'One' } });
  const forget = (app: typeof first.app) => app.db.run("DELETE FROM meta WHERE key = 'setting.projects.begun'");
  forget(first.app);
  first.close();
  const folder = (id: string) => join(at.home, 'projects', id);
  lose(folder(used.id));
  mkdirSync(join(folder(used.id), 'raw'), { recursive: true });
  const second = at.start();
  expect(await second.ask(notes, used.id).catch((error: { code: string }) => error.code)).toBe('project_database_missing');
  second.close();
  // That start has noted the other one, although nobody opened it.
  lose(folder(opened.id));
  rmSync(folder(opened.id), { recursive: true });
  mkdirSync(folder(opened.id));
  expect(await at.start().ask(notes, opened.id).catch((error: { code: string }) => error.code)).toBe('project_database_missing');
});

test('a nonempty version-zero header cannot replace a used database', () => {
  const { home } = place();
  const db = new Database(join(home, 'lumen.db'), { create: true });
  try { db.exec('VACUUM'); } finally { db.close(); }
  expect(statSync(join(home, 'lumen.db')).size).toBeGreaterThan(0);
  writeFileSync(join(home, 'session-token'), 'synthetic');
  const before = picture(home);
  for (let attempt = 0; attempt < 2; attempt++) {
    expect(cli(home, 'collections').code).toBe(74);
    expect(picture(home)).toEqual(before);
  }
});

for (const marker of ['session-token', 'secrets.json']) {
  test.skipIf(process.platform === 'win32')('dangling prior-use marker: ' + marker, () => {
    const { home } = place();
    symlinkSync('absent', join(home, marker));
    for (const blank of [false, true]) {
      if (blank) writeFileSync(join(home, 'lumen.db'), '');
      for (let attempt = 0; attempt < 2; attempt++) {
        expect(cli(home, 'collections').code).toBe(74);
        expect(existsSync(join(home, 'lumen.db'))).toBe(blank);
        if (blank) expect(statSync(join(home, 'lumen.db')).size).toBe(0);
      }
    }
  });
}
