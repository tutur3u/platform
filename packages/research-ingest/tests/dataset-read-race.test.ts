import { execFileSync } from 'node:child_process';
import {
  mkdir,
  mkdtemp,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { readDatasetFile } from '../src/cli/dataset-files';

/** Swaps that the mocked file system runs at exact points of a read. */
const hooks = vi.hoisted(() => ({
  beforeOpen: undefined as undefined | ((path: string) => Promise<void>),
  afterOpen: undefined as undefined | ((path: string) => Promise<void>),
  beforePathRead: undefined as undefined | ((path: string) => Promise<void>),
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const open: typeof actual.open = async (path, ...rest) => {
    await hooks.beforeOpen?.(String(path));
    const handle = await actual.open(path, ...rest);
    await hooks.afterOpen?.(String(path));
    return handle;
  };
  // Only a read that goes back to the path name reaches this; a handle read does not.
  const readFile = (async (path: Parameters<typeof actual.readFile>[0]) => {
    if (typeof path === 'string') await hooks.beforePathRead?.(path);
    return actual.readFile(path);
  }) as typeof actual.readFile;
  const mocked = { ...actual, open, readFile };
  return { ...mocked, default: mocked };
});

const directories: string[] = [];
afterEach(async () => {
  hooks.beforeOpen = hooks.afterOpen = hooks.beforePathRead = undefined;
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});

/** A dataset at <base>/data with one member, and a secret outside it. */
async function setup() {
  const base = await mkdtemp(join(tmpdir(), 'research-dataset-race-'));
  directories.push(base);
  const root = join(base, 'data');
  await mkdir(join(root, 'files'), { recursive: true });
  await writeFile(join(root, 'files', 'a.txt'), 'member');
  await writeFile(join(root, 'files', 'b.txt'), 'other member');
  const outside = join(base, 'outside');
  await mkdir(outside);
  await writeFile(join(outside, 'a.txt'), 'secret');
  return { base, root, outside, target: join(root, 'files', 'a.txt') };
}

test('the bytes come from the checked handle, not a second open of the path', async () => {
  const { root, outside, target } = await setup();
  // The member turns into a link out right before any read by name.
  hooks.beforePathRead = async (path) => {
    if (path !== target) return;
    await rename(target, `${target}.orig`);
    await symlink(join(outside, 'a.txt'), target);
  };
  expect((await readDatasetFile(root, 'files/a.txt')).toString()).toBe(
    'member'
  );
});

test('a file opened through a briefly swapped directory link is refused', async () => {
  const { root, outside } = await setup();
  const files = join(root, 'files');
  // files/ points outside only while the file is opened, then is put back.
  hooks.beforeOpen = async () => {
    await rename(files, `${files}.orig`);
    await symlink(outside, files);
  };
  hooks.afterOpen = async () => {
    await rm(files);
    await rename(`${files}.orig`, files);
  };
  await expect(readDatasetFile(root, 'files/a.txt')).rejects.toThrow(
    /escapes the dataset/
  );
});

test('a final symlink is refused even when it points inside the dataset', async () => {
  const { root, target } = await setup();
  await rm(target);
  await symlink(join(root, 'files', 'b.txt'), target);
  await expect(readDatasetFile(root, 'files/a.txt')).rejects.toThrow(
    /not a regular file \(symlinks are refused\)/
  );
});

test('a FIFO member is refused without blocking', async () => {
  const { root, target } = await setup();
  await rm(target);
  execFileSync('mkfifo', [target]);
  await expect(readDatasetFile(root, 'files/a.txt')).rejects.toThrow(
    /not a regular file/
  );
});
