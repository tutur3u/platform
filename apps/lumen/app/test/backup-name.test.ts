import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openDatabase } from '../src/db/database';
import { backUpDatabase, BACKUPS_KEPT, backupName, backupsPath, backupTime, hasTwin, listBackups, pruneUpgradeBackups, restoreUpgradeDatabase } from '../src/db/upgrade-backup';
import { databasePath } from '../src/paths';
import { temporaryHome } from './helpers';

let data: ReturnType<typeof temporaryHome>;
beforeEach(() => { data = temporaryHome(); });
afterEach(() => data.cleanup());
const at = Date.UTC(2026, 11, 24, 2, 3, 4, 5);

test('a backup has a name that its system allows, and its time can be read from either form', () => {
  expect(backupName(at, 'darwin')).toBe('lumen-2026-12-24T02:03:04.005Z.db');
  expect(backupName(at, 'linux')).toBe('lumen-2026-12-24T02:03:04.005Z.db');
  expect(backupName(at, 'win32')).toBe('lumen-2026-12-24T02-03-04.005Z.db');
  expect(backupName(at, 'win32')).not.toMatch(/[<>:"/\\|?*]/);
  for (const platform of ['darwin', 'win32']) expect(backupTime(backupName(at, platform))).toBe(at);
  for (const name of ['lumen.db', 'lumen-2026-12-24T02:03-04.005Z.db', 'lumen-2026-12-24T02-03-04.005Z.db.bak', 'x-lumen-2026-12-24T02:03:04.005Z.db', 'lumen-2026-13-24T02:03:04.005Z.db']) {
    expect([name, backupTime(name)]).toEqual([name, Number.NaN]);
  }
});

test('backups with either name are listed by their time, and only the newest are kept', () => {
  mkdirSync(backupsPath(data.home));
  // A colon in a name is not possible on Windows, where only the other form exists.
  const forms = process.platform === 'win32' ? ['win32'] : ['darwin', 'win32'];
  for (let n = 0; n < BACKUPS_KEPT + 2; n += 1) writeFileSync(join(backupsPath(data.home), backupName(at + n * 1000, forms[n % forms.length])), 'x');
  writeFileSync(join(backupsPath(data.home), 'notes.txt'), 'mine');
  const listed = listBackups(data.home);
  expect(listed.map(({ createdAt }) => (createdAt - at) / 1000)).toEqual([6, 5, 4, 3, 2, 1, 0]);
  pruneUpgradeBackups(data.home, listed[0]!.name);
  expect(listBackups(data.home)).toEqual(listed.slice(0, BACKUPS_KEPT));
  expect(readdirSync(backupsPath(data.home))).toContain('notes.txt');
});

// A colon in a name is not possible on Windows, so a folder there never holds both forms.
test.skipIf(process.platform === 'win32')('of two equal backups the newer one goes, whichever form their names have', () => {
  mkdirSync(backupsPath(data.home));
  for (const [n, [first, second]] of [['darwin', 'win32'], ['win32', 'darwin'], ['win32', 'win32'], ['darwin', 'darwin']].entries()) {
    const [older, newer] = [[first, 0], [second, 1]].map(([form, later]) => join(backupsPath(data.home), backupName(at + n * 10_000 + Number(later), String(form))));
    writeFileSync(older!, `the same ${n}`);
    writeFileSync(newer!, `the same ${n}`);
    expect([first, second, hasTwin(older!), hasTwin(newer!)]).toEqual([first, second, false, true]);
    writeFileSync(older!, `not same ${n}`);
    expect(hasTwin(newer!)).toBe(false);
  }
  // Made in the same moment under both names, one of them stays.
  const both = ['darwin', 'win32'].map((form) => join(backupsPath(data.home), backupName(at - 1000, form)));
  for (const path of both) writeFileSync(path, 'twice');
  expect(both.map(hasTwin).filter(Boolean)).toHaveLength(1);
});

test('a backup is made before an older data folder changes, and brings it back', () => {
  const path = databasePath(data.home);
  const db = openDatabase(path);
  db.run("INSERT INTO meta (key, value) VALUES ('sample', 'before')");
  db.close();
  const backup = backUpDatabase(data.home)!;
  expect(listBackups(data.home).map(({ name }) => join(backupsPath(data.home), name))).toEqual([backup]);
  const again = openDatabase(path);
  again.run("UPDATE meta SET value = 'after' WHERE key = 'sample'");
  again.close();
  restoreUpgradeDatabase(data.home, backup);
  const back = openDatabase(path);
  expect(back.query("SELECT value FROM meta WHERE key = 'sample'").get()).toEqual({ value: 'before' });
  back.close();
});
