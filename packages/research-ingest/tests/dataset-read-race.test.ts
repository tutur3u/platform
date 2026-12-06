import { execFileSync } from 'node:child_process';
import {
  link,
  mkdir,
  mkdtemp,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import {
  IngestFileLimitError,
  readDatasetFile,
  safeReadFlags,
} from '../src/cli/dataset-files';

/** Swaps that the mocked file system runs at exact points of a read. */
const hooks = vi.hoisted(() => ({
  beforeOpen: undefined as undefined | ((path: string) => Promise<void>),
  afterOpen: undefined as undefined | ((path: string) => Promise<void>),
  afterRealpath: undefined as undefined | ((path: string) => Promise<void>),
  beforePathRead: undefined as undefined | ((path: string) => Promise<void>),
  openErrorCode: undefined as undefined | string,
  openCalls: [] as string[],
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const open: typeof actual.open = async (path, ...rest) => {
    hooks.openCalls.push(String(path));
    await hooks.beforeOpen?.(String(path));
    if (hooks.openErrorCode) {
      const code = hooks.openErrorCode;
      hooks.openErrorCode = undefined;
      const err = new Error(
        `${code}: injected open error, open '${String(path)}'`
      ) as NodeJS.ErrnoException;
      err.code = code;
      throw err;
    }
    const handle = await actual.open(path, ...rest);
    await hooks.afterOpen?.(String(path));
    return handle;
  };
  const realpath: typeof actual.realpath = (async (
    path: Parameters<typeof actual.realpath>[0],
    ...rest: unknown[]
  ) => {
    const resolved = await (actual.realpath as (...args: unknown[]) => unknown)(
      path,
      ...rest
    );
    await hooks.afterRealpath?.(String(path));
    return resolved;
  }) as typeof actual.realpath;
  // Only a read that goes back to the path name reaches this; a handle read does not.
  const readFile = (async (path: Parameters<typeof actual.readFile>[0]) => {
    if (typeof path === 'string') await hooks.beforePathRead?.(path);
    return actual.readFile(path);
  }) as typeof actual.readFile;
  const mocked = { ...actual, open, realpath, readFile };
  return { ...mocked, default: mocked };
});

const directories: string[] = [];
afterEach(async () => {
  hooks.beforeOpen =
    hooks.afterOpen =
    hooks.afterRealpath =
    hooks.beforePathRead =
      undefined;
  hooks.openErrorCode = undefined;
  hooks.openCalls.length = 0;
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

test('a directory symlink escaping the dataset is refused before open() is called', async () => {
  const { root, outside } = await setup();
  await symlink(outside, join(root, 'files', 'dev'));
  hooks.openCalls.length = 0;
  await expect(
    readDatasetFile(root, 'files/dev/a.txt', 'files')
  ).rejects.toThrow(/escapes the dataset/);
  expect(hooks.openCalls).toEqual([]);
});

test('a hard link to a file outside the dataset is refused', async () => {
  const { root, outside } = await setup();
  const hardTarget = join(root, 'files', 'hard.txt');
  await link(join(outside, 'a.txt'), hardTarget);
  await expect(
    readDatasetFile(root, 'files/hard.txt', 'files')
  ).rejects.toThrow(/hard links are refused/);
});

test('PROBE 4 deterministic 3-swap cannot defeat lstat containment in readDatasetFile', async () => {
  const { root, outside, target } = await setup();
  const files = join(root, 'files');
  let opened = false;
  hooks.beforeOpen = async () => {
    await rename(files, `${files}.orig`);
    await symlink(outside, files);
  };
  hooks.afterOpen = async () => {
    opened = true;
    await rm(files);
    await rename(`${files}.orig`, files);
  };
  hooks.afterRealpath = async (path) => {
    if (!opened || path !== target) return;
    hooks.afterRealpath = undefined;
    await rm(target);
    await symlink(join(outside, 'a.txt'), target);
  };

  await expect(readDatasetFile(root, 'files/a.txt')).rejects.toThrow(
    /escapes the dataset/
  );
});

test('safeReadFlags fails closed when O_NOFOLLOW is unavailable', () => {
  expect(() => safeReadFlags({ O_RDONLY: 0 })).toThrow(
    /O_NOFOLLOW is unavailable/
  );
  expect(() => safeReadFlags({ O_RDONLY: 0, O_NOFOLLOW: 0 })).toThrow(
    /O_NOFOLLOW is unavailable/
  );
  expect(safeReadFlags()).toBeGreaterThan(0);
});

test('Unix domain sockets and non-ELOOP open errors map to redacted not-regular errors', async () => {
  const { base, root } = await setup();
  const sockPath = join(root, 'files', 's.sock');
  const server = createServer();
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(sockPath, resolveListen);
  });
  try {
    const sockErr = await readDatasetFile(root, 'files/s.sock', 'files').then(
      () => null,
      (err: unknown) => err
    );
    expect(sockErr).toBeInstanceOf(TypeError);
    expect((sockErr as Error).message).toMatch(/not a regular file/);
    expect((sockErr as Error).message).not.toContain(base);
  } finally {
    await new Promise<void>((resolveClose) =>
      server.close(() => resolveClose())
    );
  }

  for (const code of ['EOPNOTSUPP', 'ENXIO', 'EMLINK']) {
    hooks.openErrorCode = code;
    const err = await readDatasetFile(root, 'files/a.txt', 'files').then(
      () => null,
      (e: unknown) => e
    );
    expect(err, code).toBeInstanceOf(TypeError);
    expect((err as Error).message, code).toMatch(/not a regular file/);
    expect((err as Error).message, code).not.toContain(base);
  }
});

test('readDatasetFile enforces maxBytes cap', async () => {
  const { root } = await setup();
  const err = await readDatasetFile(root, 'files/a.txt', 'files', 3).then(
    () => null,
    (e: unknown) => e
  );
  expect(err).toBeInstanceOf(IngestFileLimitError);
  expect((err as IngestFileLimitError).byteSize).toBe(6);
});
