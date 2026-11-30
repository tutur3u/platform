import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readPrivateJsonFile, writePrivateFile } from './qa-users-secrets';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true }))
  );
});

async function file(mode: number) {
  const directory = await mkdtemp(join(tmpdir(), 'ttr-private-json-'));
  directories.push(directory);
  const path = join(directory, 'credentials.json');
  await writeFile(path, '{"secret":"value"}\n', { mode });
  await chmod(path, mode);
  return path;
}

describe.skipIf(typeof process.getuid !== 'function')(
  'private credential files',
  () => {
    it.each([0o644, 0o640, 0o604, 0o660, 0o666])(
      'refuses a file with mode %o',
      async (mode) => {
        await expect(readPrivateJsonFile(await file(mode))).rejects.toThrow(
          /group- or world-accessible/u
        );
      }
    );

    it.each([0o600, 0o400])('reads an owner-only file (%o)', async (mode) => {
      expect(await readPrivateJsonFile(await file(mode))).toEqual({
        secret: 'value',
      });
    });

    it('reads a shared operator input only when explicitly allowed', async () => {
      expect(
        await readPrivateJsonFile(await file(0o644), { allowSharedMode: true })
      ).toEqual({ secret: 'value' });
    });

    it.each([0o664, 0o646, 0o666, 0o620, 0o602])(
      'refuses a group- or world-writable shared input (mode %o)',
      async (mode) => {
        await expect(
          readPrivateJsonFile(await file(mode), { allowSharedMode: true })
        ).rejects.toThrow();
      }
    );

    it('writes credentials that it can read back', async () => {
      const path = await file(0o600);
      await writePrivateFile(path, '{"secret":"next"}\n');
      expect(await readPrivateJsonFile(path)).toEqual({ secret: 'next' });
    });
  }
);
