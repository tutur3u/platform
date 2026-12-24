// A private file write that fails partway raises its error, leaves no temporary file behind,
// and never writes through a file that is already at the temporary path. The failures are
// made through the file system calls of `writePrivateFile`.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { privateFileSystem, writePrivateFile } from '../src/server/token';
import { temporaryHome } from './helpers';
import { switchedOn } from './switched-on';

switchedOn('voiceKeep');

let temporary: ReturnType<typeof temporaryHome>;
let path: string;
const real = { ...privateFileSystem };
const realOpen = real.openSync as (...args: unknown[]) => number;

/** An error as the file system would raise it. */
const failure = (code: string) => Object.assign(new Error(`${code}: simulated`), { code });
const leftovers = () => readdirSync(temporary.home).filter((name) => name.endsWith('.tmp'));

beforeEach(() => {
  temporary = temporaryHome();
  path = join(temporary.home, 'record.json');
  writeFileSync(path, 'old\n', { mode: 0o600 });
});
afterEach(() => {
  Object.assign(privateFileSystem, real);
  temporary.cleanup();
});

test('a temporary file that cannot be flushed raises, leaves the file as it was, and is removed', () => {
  Object.assign(privateFileSystem, {
    fsyncSync: () => {
      throw failure('EIO');
    },
  });
  expect(() => writePrivateFile(path, 'new\n')).toThrow('EIO');
  expect(readFileSync(path, 'utf8')).toBe('old\n');
  expect(leftovers()).toEqual([]);
});

test('a folder that cannot be opened after the rename raises, and no temporary file is left', () => {
  Object.assign(privateFileSystem, {
    openSync: (target: string, ...rest: unknown[]) => {
      if (target === dirname(path)) throw failure('EACCES');
      return realOpen(target, ...rest);
    },
  });
  expect(() => writePrivateFile(path, 'new\n')).toThrow('EACCES');
  expect(leftovers()).toEqual([]);
});

test('a folder that cannot be flushed raises, is closed, and no temporary file is left', () => {
  const folders: number[] = [];
  const closed: number[] = [];
  Object.assign(privateFileSystem, {
    openSync: (target: string, ...rest: unknown[]) => {
      const file = realOpen(target, ...rest);
      if (target === dirname(path)) folders.push(file);
      return file;
    },
    fsyncSync: (file: number) => {
      // A file system that refuses to flush a folder (EINVAL), as some network shares do.
      if (folders.includes(file)) throw failure('EINVAL');
      return real.fsyncSync(file);
    },
    closeSync: (file: number) => {
      closed.push(file);
      return real.closeSync(file);
    },
  });
  expect(() => writePrivateFile(path, 'new\n')).toThrow('EINVAL');
  expect(folders.length).toBe(1);
  expect(closed).toContain(folders[0] as number);
  expect(leftovers()).toEqual([]);
});

test('a file already at the temporary path, even a link, is never written through', () => {
  const victim = join(temporary.home, 'victim.txt');
  writeFileSync(victim, 'untouched\n', { mode: 0o600 });
  Object.assign(privateFileSystem, {
    openSync: (target: string, ...rest: unknown[]) => {
      // Someone plants a link at the temporary name just before it is created.
      if (target.endsWith('.tmp')) symlinkSync(victim, target);
      return realOpen(target, ...rest);
    },
  });
  expect(() => writePrivateFile(path, 'new\n')).toThrow('EEXIST');
  expect(readFileSync(victim, 'utf8')).toBe('untouched\n');
  expect(readFileSync(path, 'utf8')).toBe('old\n');
  // The link at the temporary name is removed; what it pointed to stays.
  expect(leftovers()).toEqual([]);
});
