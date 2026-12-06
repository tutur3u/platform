import { execFileSync } from 'node:child_process';
import {
  chmod,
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
  isDatasetMember,
  isNonRegularOpenError,
  readDatasetFile,
  readDatasetMember,
  safeReadFlags,
} from '../src/cli/dataset-files';
import { requirePositiveNoFollow } from '../src/node';

/** Swaps that the mocked file system runs at exact points of a read. */
const hooks = vi.hoisted(() => ({
  beforeOpen: undefined as undefined | ((path: string) => Promise<void>),
  afterOpen: undefined as undefined | ((path: string) => Promise<void>),
  afterHandleStat: undefined as undefined | ((path: string) => Promise<void>),
  afterRealpath: undefined as undefined | ((path: string) => Promise<void>),
  beforePathRead: undefined as undefined | ((path: string) => Promise<void>),
  openErrorCode: undefined as undefined | string,
  openError: undefined as undefined | Error,
  openCalls: [] as string[],
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const open: typeof actual.open = async (path, ...rest) => {
    hooks.openCalls.push(String(path));
    await hooks.beforeOpen?.(String(path));
    if (hooks.openError) {
      const err = hooks.openError;
      hooks.openError = undefined;
      throw err;
    }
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
    const origStat = handle.stat.bind(handle);
    handle.stat = (async (...args: unknown[]) => {
      const info = (await (origStat as (...a: unknown[]) => unknown)(
        ...args
      )) as Awaited<ReturnType<typeof handle.stat>>;
      await hooks.afterHandleStat?.(String(path));
      return info;
    }) as typeof handle.stat;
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
    hooks.afterHandleStat =
    hooks.afterRealpath =
    hooks.beforePathRead =
      undefined;
  hooks.openErrorCode = undefined;
  hooks.openError = undefined;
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

test('F-1: post-open lstat rejects a hard link created after handle.stat()', async () => {
  const { root, outside, target } = await setup();
  const files = join(root, 'files');
  hooks.beforeOpen = async () => {
    await rename(files, `${files}.orig`);
    await symlink(outside, files);
  };
  hooks.afterHandleStat = async () => {
    await rm(files);
    await rename(`${files}.orig`, files);
    await rm(target);
    await link(join(outside, 'a.txt'), target);
  };
  await expect(readDatasetFile(root, 'files/a.txt', 'files')).rejects.toThrow(
    /escapes the dataset/
  );
});

test('F-2: post-open realRoot stability rejects a root swap before open()', async () => {
  const { root, outside } = await setup();
  await mkdir(join(outside, 'files'), { recursive: true });
  await writeFile(join(outside, 'files', 'a.txt'), 'outside-root-secret');
  hooks.beforeOpen = async () => {
    await rename(root, `${root}.orig`);
    await symlink(outside, root);
  };
  await expect(readDatasetFile(root, 'files/a.txt', 'files')).rejects.toThrow(
    /escapes the dataset/
  );
});

test('F-3: NUL byte and control chars in relativePath are refused before open() without path leaks', async () => {
  const { base, root } = await setup();
  for (const bad of [
    'files/a\0b.txt',
    'files/a\nb.txt',
    'files/a\rb.txt',
    'files/a\x1fb.txt',
    'files/a\x7fb.txt',
  ]) {
    expect(isDatasetMember(bad), JSON.stringify(bad)).toBe(false);
    hooks.openCalls.length = 0;
    const memberErr = await readDatasetMember(root, bad).then(
      () => null,
      (e: unknown) => e
    );
    expect(memberErr, JSON.stringify(bad)).toBeInstanceOf(TypeError);
    expect((memberErr as Error).message, JSON.stringify(bad)).not.toContain(
      base
    );
    expect(hooks.openCalls, JSON.stringify(bad)).toEqual([]);

    const fileErr = await readDatasetFile(root, bad, 'files').then(
      () => null,
      (e: unknown) => e
    );
    expect(fileErr, JSON.stringify(bad)).toBeInstanceOf(TypeError);
    expect((fileErr as Error).message, JSON.stringify(bad)).toMatch(
      /escapes the dataset/
    );
    expect((fileErr as Error).message, JSON.stringify(bad)).not.toContain(base);
    expect(hooks.openCalls, JSON.stringify(bad)).toEqual([]);
  }
});

test('F-3: redactedFsError redacts ERR_INVALID_ARG_VALUE and non-errno errors without leaking paths', async () => {
  const { base, root } = await setup();
  const argErr = new TypeError(
    `The argument 'path' must not contain null bytes. Received '${join(root, 'files', 'a\0b.txt')}'`
  ) as TypeError & { code?: string };
  argErr.code = 'ERR_INVALID_ARG_VALUE';
  hooks.openError = argErr;
  const caughtArg = await readDatasetFile(root, 'files/a.txt', 'files').then(
    () => null,
    (e: unknown) => e
  );
  expect(caughtArg).toBeInstanceOf(TypeError);
  expect((caughtArg as Error).message).toMatch(
    /Failed to read dataset file \(ERR_INVALID_ARG_VALUE\): files\/a\.txt/
  );
  expect((caughtArg as Error).message).not.toContain(base);

  const plainErr = new Error(`raw failure at ${join(root, 'files', 'a.txt')}`);
  hooks.openError = plainErr;
  const caughtPlain = await readDatasetFile(root, 'files/a.txt', 'files').then(
    () => null,
    (e: unknown) => e
  );
  expect(caughtPlain).toBeInstanceOf(TypeError);
  expect((caughtPlain as Error).message).toMatch(
    /Failed to read dataset file \(IO_ERROR\): files\/a\.txt/
  );
  expect((caughtPlain as Error).message).not.toContain(base);

  const nulRootErr = await readDatasetFile(
    `${root}\0bad`,
    'files/a.txt',
    'files'
  ).then(
    () => null,
    (e: unknown) => e
  );
  expect(nulRootErr).toBeInstanceOf(TypeError);
  expect((nulRootErr as Error).message).toMatch(/Failed to read dataset root/);
  expect((nulRootErr as Error).message).not.toContain(base);
});

test('F-4: real ENOENT and EACCES errors are redacted without leaking the dataset root', async () => {
  const { base, root, target } = await setup();
  const missingErr = await readDatasetFile(
    root,
    'files/missing.txt',
    'files'
  ).then(
    () => null,
    (e: unknown) => e
  );
  expect(missingErr).toBeInstanceOf(TypeError);
  expect((missingErr as Error).message).toBe(
    'Failed to read dataset file (ENOENT): files/missing.txt'
  );
  expect((missingErr as NodeJS.ErrnoException).code).toBe('ENOENT');
  expect((missingErr as NodeJS.ErrnoException).path).toBeUndefined();
  expect((missingErr as Error).message).not.toContain(base);

  await chmod(target, 0o000);
  try {
    const eaccesErr = await readDatasetFile(root, 'files/a.txt', 'files').then(
      () => null,
      (e: unknown) => e
    );
    expect(eaccesErr).toBeInstanceOf(TypeError);
    expect((eaccesErr as Error).message).toBe(
      'Failed to read dataset file (EACCES): files/a.txt'
    );
    expect((eaccesErr as NodeJS.ErrnoException).code).toBe('EACCES');
    expect((eaccesErr as Error).message).not.toContain(base);
  } finally {
    await chmod(target, 0o600);
  }
});

test('F-5: safeReadFlags and FileBlobStore requireNoFollow fail closed on NaN, non-integer, and non-positive O_NOFOLLOW', () => {
  for (const bad of [
    Number.NaN,
    1.5,
    -1,
    Number.POSITIVE_INFINITY,
    0,
    undefined,
  ]) {
    expect(() => safeReadFlags({ O_RDONLY: 0, O_NOFOLLOW: bad })).toThrow(
      /O_NOFOLLOW is unavailable/
    );
    expect(() => requirePositiveNoFollow({ O_NOFOLLOW: bad })).toThrow(
      /O_NOFOLLOW is unavailable/
    );
  }
  expect(requirePositiveNoFollow({ O_NOFOLLOW: 256 })).toBe(256);
});

test('F-6: errno -102 is only treated as non-regular on darwin, not Linux ENETRESET', () => {
  expect(
    isNonRegularOpenError({ errno: -102, code: 'ENETRESET' }, 'linux')
  ).toBe(false);
  expect(isNonRegularOpenError({ errno: -102 }, 'linux')).toBe(false);
  expect(
    isNonRegularOpenError({ code: 'Unknown system error -102' }, 'linux')
  ).toBe(false);
  expect(isNonRegularOpenError({ errno: -102 }, 'darwin')).toBe(true);
  expect(
    isNonRegularOpenError({ code: 'Unknown system error -102' }, 'darwin')
  ).toBe(true);
  expect(isNonRegularOpenError({ code: 'ENXIO' }, 'linux')).toBe(true);
});
