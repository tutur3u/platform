import { expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openDatabase } from '../src/db/database';
import { checkData, checkedFile, LostData } from '../src/db/preflight';
import { databasePath } from '../src/paths';
import { Catalog } from '../src/workspaces/catalog';
import { temporaryHome } from './helpers';

for (const failRead of [true, false]) {
  test('preflight rejects a changed snapshot and preserves the first error, read fails: ' + failRead, () => {
    const { home, cleanup } = temporaryHome();
    const path = databasePath(home);
    const original = new Error('read failed');
    let caught: unknown;
    try {
      openDatabase(path).close();
      try {
        checkData(path, true, false, () => {
          renameSync(path, join(home, 'moved.db'));
          if (failRead) throw original;
          return true;
        });
      } catch (error) { caught = error; }
      expect(existsSync(join(home, 'moved.db'))).toBe(true);
      if (failRead) expect(caught).toBe(original);
      else expect(caught).toBeInstanceOf(LostData);
    } finally { cleanup(); }
  });
}

for (const state of ['missing', 'replacement', 'fresh', 'after reservation']) {
  test('no write after a checked path changes: ' + state, () => {
    const { home, cleanup } = temporaryHome();
    const path = databasePath(home);
    try {
      if (state !== 'fresh') openDatabase(path).close();
      const checked = checkedFile(path, true, true);
      const verify = state === 'after reservation' ? checked.reserve() : undefined;
      if (state !== 'fresh') renameSync(path, join(home, 'kept.db'));
      if (state !== 'missing') writeFileSync(path, 'replacement');
      if (verify) { try { expect(() => verify.verify()).toThrow(LostData); } finally { verify.close(); } }
      else expect(() => checked.reserve()).toThrow(LostData);
      if (state === 'missing') expect(existsSync(path)).toBe(false);
      else expect(readFileSync(path, 'utf8')).toBe('replacement');
    } finally { cleanup(); }
  });
}

test('an unsuccessful project open leaves no live writer in the catalog', () => {
  const { home, cleanup } = temporaryHome();
  const root = openDatabase(databasePath(home));
  try {
    const folder = join(home, 'project');
    mkdirSync(folder);
    const catalog = new Catalog(root, home);
    expect(() => catalog.using(folder, () => { throw new Error('stopped'); })).toThrow('stopped');
    const path = databasePath(folder);
    const child = openDatabase(path);
    try { child.run('DROP TRIGGER usage_daily_record'); } finally { child.close(); }
    expect(() => catalog.readFile(path, () => true)).toThrow(LostData);
    expect(catalog.readFile(databasePath(home), () => true)).toBe(true);
  } finally { root.close(); cleanup(); }
});

test('exclusive creation stays bound to the original file and sidecars until SQLite opens', () => {
  for (const swap of ['database', 'sidecar', 'parent']) {
    const { home, cleanup } = temporaryHome();
    const folder = join(home, 'data');
    mkdirSync(folder);
    const path = databasePath(folder);
    const reservation = checkedFile(path, true, true).reserve();
    try {
      if (swap === 'parent') {
        renameSync(folder, join(home, 'saved'));
        mkdirSync(folder);
      } else if (swap === 'database') renameSync(path, join(folder, 'original'));
      const replacement = swap === 'sidecar' ? path + '-wal' : path;
      writeFileSync(replacement, 'unchanged', { mode: 0o640 });
      expect(() => reservation.verify()).toThrow(LostData);
      expect(readFileSync(replacement, 'utf8')).toBe('unchanged');
    } finally { reservation.close(); cleanup(); }
  }
});
