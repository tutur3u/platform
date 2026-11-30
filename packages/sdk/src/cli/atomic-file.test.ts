import {
  link,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  rename,
  stat,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { writeFileAtomically, writeFileAtomicallySync } from './atomic-file';

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true }))
  );
});

async function temporaryDirectory() {
  const directory = await mkdtemp(join(tmpdir(), 'ttr-atomic-write-'));
  directories.push(directory);
  return directory;
}

describe('atomic file writes', () => {
  it('replaces a regular file after writing complete contents and retains mode', async () => {
    const directory = await temporaryDirectory();
    const path = join(directory, 'output.json');
    await writeFile(path, 'old', { mode: 0o640 });

    await writeFileAtomically(path, 'complete');

    expect(await readFile(path, 'utf8')).toBe('complete');
    expect((await lstat(path)).mode & 0o777).toBe(0o640);
  });

  it('rejects a symlink target without changing its referent', async () => {
    const directory = await temporaryDirectory();
    const referent = join(directory, 'referent');
    const link = join(directory, 'output');
    await writeFile(referent, 'private');
    await symlink(referent, link);

    await expect(writeFileAtomically(link, 'replacement')).rejects.toThrow(
      'Atomic file target must be a regular file'
    );
    expect(await readFile(referent, 'utf8')).toBe('private');
  });

  it('provides the same no-follow behavior for synchronous template exports', async () => {
    const directory = await temporaryDirectory();
    const referent = join(directory, 'referent');
    const link = join(directory, 'output');
    await writeFile(referent, 'private');
    await symlink(referent, link);

    expect(() => writeFileAtomicallySync(link, 'replacement')).toThrow(
      'Atomic file target must be a regular file'
    );
    expect(await readFile(referent, 'utf8')).toBe('private');
  });

  it('binds a write to a verified parent inode', async () => {
    const directory = await temporaryDirectory();
    const parent = join(directory, 'run');
    await mkdir(parent, { mode: 0o700 });
    const identity = await stat(parent);
    const path = join(parent, 'state.json');

    await writeFileAtomically(path, 'state', {
      mode: 0o600,
      parentIdentity: identity,
    });

    expect(await readFile(path, 'utf8')).toBe('state');
    expect((await lstat(path)).mode & 0o777).toBe(0o600);
  });

  it('refuses a parent directory swapped for another directory', async () => {
    const directory = await temporaryDirectory();
    const parent = join(directory, 'run');
    await mkdir(parent, { mode: 0o700 });
    const identity = await stat(parent);
    await rename(parent, join(directory, 'moved'));
    await mkdir(parent, { mode: 0o700 });

    await expect(
      writeFileAtomically(join(parent, 'state.json'), 'secret', {
        mode: 0o600,
        parentIdentity: identity,
      })
    ).rejects.toThrow(/parent changed/u);
    expect(await readdir(parent)).toEqual([]);
    expect(await readdir(join(directory, 'moved'))).toEqual([]);
  });

  it('refuses a parent directory swapped for a symlink to the original', async () => {
    const directory = await temporaryDirectory();
    const parent = join(directory, 'run');
    await mkdir(parent, { mode: 0o700 });
    const identity = await stat(parent);
    const moved = join(directory, 'moved');
    await rename(parent, moved);
    await symlink(moved, parent);

    await expect(
      writeFileAtomically(join(parent, 'state.json'), 'secret', {
        mode: 0o600,
        parentIdentity: identity,
      })
    ).rejects.toThrow(/parent changed/u);
    expect(await readdir(moved)).toEqual([]);
  });

  async function filesContaining(root: string, needle: string) {
    const found: string[] = [];
    for (const entry of await readdir(root, {
      recursive: true,
      withFileTypes: true,
    }))
      if (entry.isFile()) {
        const path = join(entry.parentPath, entry.name);
        if ((await readFile(path, 'utf8')).includes(needle)) found.push(path);
      }
    return found;
  }

  it('writes no contents when an ancestor is substituted mid-write', async () => {
    const directory = await temporaryDirectory();
    const ancestor = join(directory, 'ancestor');
    const parent = join(ancestor, 'run');
    await mkdir(parent, { recursive: true, mode: 0o700 });
    const identity = await stat(parent);

    await expect(
      writeFileAtomically(join(parent, 'state.json'), 'secret-contents', {
        mode: 0o600,
        parentIdentity: identity,
        afterTemporaryCreated: async () => {
          await rename(ancestor, join(directory, 'original'));
          await mkdir(parent, { recursive: true, mode: 0o700 });
        },
      })
    ).rejects.toThrow(/parent changed/u);
    expect(await filesContaining(directory, 'secret-contents')).toEqual([]);
    expect(await readdir(parent)).toEqual([]);
  });

  it('writes no contents into a temporary file that gained another link', async () => {
    const directory = await temporaryDirectory();
    const parent = join(directory, 'run');
    await mkdir(parent, { mode: 0o700 });
    const identity = await stat(parent);
    const captured = join(directory, 'captured');

    await expect(
      writeFileAtomically(join(parent, 'state.json'), 'secret-contents', {
        mode: 0o600,
        parentIdentity: identity,
        afterTemporaryCreated: async () => {
          const [temporary] = await readdir(parent);
          await link(join(parent, temporary!), captured);
        },
      })
    ).rejects.toThrow(/parent changed/u);
    expect(await readFile(captured, 'utf8')).toBe('');
    expect((await stat(captured)).mode & 0o077).toBe(0);
    expect(await readdir(parent)).toEqual([]);
  });
});
