// A private file is flushed to disk before it is renamed into place, and its folder is
// flushed after the rename, so a power loss cannot leave a renamed file without its
// content, or reorder two writes made one after the other: a save writes the record of
// removals before the key generations, and the generations never reach the disk alone.
// The order is checked through the file system calls; no power loss is simulated.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { SECRETS, SecretStore } from '../src/secrets/store';
import { privateFileSystem, writePrivateFile } from '../src/server/token';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
let calls: string[];
const real = { ...privateFileSystem };

/** Records each call by what it acts on: a temporary file, a named file, or a folder. */
function record() {
  const names = new Map<number, string>();
  const label = (path: string) => (path.endsWith('.tmp') ? `${basename(path).split('.')[0]} temporary` : basename(path));
  Object.assign(privateFileSystem, {
    openSync: (path: string, ...rest: unknown[]) => {
      const file = (real.openSync as (...args: unknown[]) => number)(path, ...rest);
      names.set(file, path.endsWith('.tmp') ? label(path) : `folder ${basename(path)}`);
      calls.push(`open ${names.get(file)}`);
      return file;
    },
    writeFileSync: (file: number, ...rest: unknown[]) => {
      calls.push(`write ${names.get(file)}`);
      return (real.writeFileSync as (...args: unknown[]) => void)(file, ...rest);
    },
    fsyncSync: (file: number) => {
      calls.push(`fsync ${names.get(file)}`);
      return real.fsyncSync(file);
    },
    closeSync: (file: number) => {
      calls.push(`close ${names.get(file)}`);
      return real.closeSync(file);
    },
    renameSync: (from: string, to: string) => {
      calls.push(`rename ${label(from)} to ${label(to)}`);
      return real.renameSync(from, to);
    },
  });
}

beforeEach(() => {
  temporary = temporaryHome();
  calls = [];
  record();
});
afterEach(() => {
  Object.assign(privateFileSystem, real);
  temporary.cleanup();
});

test('a private file is flushed before its rename, and its folder after it', () => {
  const path = join(temporary.home, 'record.json');
  const folder = basename(temporary.home);
  writePrivateFile(path, '{"a":1}\n');
  expect(calls).toEqual([
    'open record temporary',
    'write record temporary',
    'fsync record temporary',
    'close record temporary',
    'rename record temporary to record.json',
    `open folder ${folder}`,
    `fsync folder ${folder}`,
    `close folder ${folder}`,
  ]);
  expect(readFileSync(path, 'utf8')).toBe('{"a":1}\n');
  expect(statSync(path).mode & 0o777).toBe(0o600);
});

test('every record a save writes is flushed, and its folder, before the next write begins', async () => {
  const data = join(temporary.home, 'data');
  mkdirSync(data, { mode: 0o700 });
  const keychain = memoryKeychain();
  await new SecretStore(data, keychain, SECRETS, { waitMs: 200 }).set('openai', canaryKey());
  calls = [];
  await new SecretStore(data, keychain, SECRETS, { waitMs: 200 }).set('openai', canaryKey());

  const renames = calls.flatMap((call, index) => (call.startsWith('rename ') ? [index] : []));
  const written = renames.map((index) => (calls[index] ?? '').split(' to ')[1]);
  expect(written).toContain('key-removals.json');
  expect(written).toContain('key-generations.json');
  // The save's removal is recorded before its new generation.
  expect(written.indexOf('key-removals.json')).toBeLessThan(written.indexOf('key-generations.json'));
  for (const index of renames) {
    const temporaryName = `${(calls[index - 1] ?? '').replace(/^close /, '')}`;
    expect(calls.slice(index - 4, index)).toEqual([
      `open ${temporaryName}`,
      `write ${temporaryName}`,
      `fsync ${temporaryName}`,
      `close ${temporaryName}`,
    ]);
    expect(calls.slice(index + 1, index + 4)).toEqual(['open folder data', 'fsync folder data', 'close folder data']);
  }
});
