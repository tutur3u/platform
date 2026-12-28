import { expect, test } from 'bun:test';
import { chmodSync, closeSync, linkSync, readSync, symlinkSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openDatabase } from '../src/db/database';
import { checkData, checkedFile, LostData } from '../src/db/preflight';
import { openReservedLog } from '../src/desktop/guardian';
import { serviceOrigin, serviceURL } from './service-endpoint';
import { databasePath } from '../src/paths';
import { Catalog } from '../src/workspaces/catalog';
import { temporaryHome } from './helpers';

test.skipIf(process.platform === 'win32')('a reserved log stays bound to the checked file after replacement', () => {
  const { home, cleanup } = temporaryHome();
  const log = join(home, 'engine.log');
  const target = join(home, 'other');
  try {
    writeFileSync(log, '', { mode: 0o600 });
    writeFileSync(target, 'untouched');
    const fd = openReservedLog(log);
    try {
      renameSync(log, join(home, 'first'));
      symlinkSync(target, log);
      expect(readSync(fd, Buffer.alloc(1), 0, 1, 0)).toBe(0);
    } finally { closeSync(fd); }
    expect(() => openReservedLog(log)).toThrow();
    expect(readFileSync(target, 'utf8')).toBe('untouched');
    const first = join(home, 'first');
    chmodSync(first, 0o644);
    expect(() => openReservedLog(first)).toThrow();
    chmodSync(first, 0o600);
    linkSync(first, join(home, 'alias'));
    expect(() => openReservedLog(first)).toThrow();
  } finally { cleanup(); }
});

test('test requests stay on a numeric loopback port', () => {
  for (const port of [undefined, 0, 1023, 65536, 1500.5, '4096', '4096@example.invalid']) {
    expect(() => serviceOrigin(port)).toThrow();
  }
  const origin = serviceOrigin(4096);
  expect(serviceURL(origin, '/api/meta')).toBe('http://127.0.0.1:4096/api/meta');
  expect(() => serviceURL('http://example.invalid:4096', '/api/meta')).toThrow();
  expect(() => serviceURL(origin, '//example.invalid')).toThrow();
});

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
