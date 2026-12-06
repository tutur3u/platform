import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  closeSync,
  constants,
  openSync,
  renameSync,
} from 'node:fs';
import {
  access,
  mkdir,
  mkdtemp,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';

// Simulates concurrent filesystem races during FileBlobStore.get:
// - `grow`: appends bytes right after a size check.
// - `swapOnStat`: atomically renames a replacement file over `path` right after
//   `handle.stat()` (before `dev`/`ino` verification).
// - `swapOnLstat`: atomically renames a replacement file over `path` right after
//   `lstat(path)` returns (after `dev`/`ino` verification, right before reading),
//   exposing any mutant that re-opens the blob by path instead of reading `handle`.
const hooks = vi.hoisted(() => ({
  growPath: '',
  growBytes: 0,
  swapOnStatPath: '',
  swapOnStatSrc: '',
  swapOnLstatPath: '',
  swapOnLstatSrc: '',
  openPaths: [] as string[],
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const runAfterStat = (path: string) => {
    if (hooks.growPath && path === hooks.growPath && hooks.growBytes > 0) {
      appendFileSync(path, new Uint8Array(hooks.growBytes));
      hooks.growBytes = 0;
    }
    if (
      hooks.swapOnStatPath &&
      path === hooks.swapOnStatPath &&
      hooks.swapOnStatSrc
    ) {
      renameSync(hooks.swapOnStatSrc, path);
      hooks.swapOnStatSrc = '';
    }
  };
  return {
    ...actual,
    stat: (async (path: string, ...rest: unknown[]) => {
      const info = await (actual.stat as (...args: unknown[]) => unknown)(
        path,
        ...rest
      );
      runAfterStat(String(path));
      return info;
    }) as typeof actual.stat,
    lstat: (async (path: string, ...rest: unknown[]) => {
      const info = await (actual.lstat as (...args: unknown[]) => unknown)(
        path,
        ...rest
      );
      if (
        hooks.swapOnLstatPath &&
        String(path) === hooks.swapOnLstatPath &&
        hooks.swapOnLstatSrc
      ) {
        renameSync(hooks.swapOnLstatSrc, String(path));
        hooks.swapOnLstatSrc = '';
      }
      return info;
    }) as typeof actual.lstat,
    open: (async (path: string, ...rest: unknown[]) => {
      hooks.openPaths.push(String(path));
      const handle = await (
        actual.open as (
          ...args: unknown[]
        ) => Promise<Awaited<ReturnType<typeof actual.open>>>
      )(path, ...rest);
      const handleStat = handle.stat.bind(handle);
      handle.stat = (async (...args: unknown[]) => {
        const info = await (handleStat as (...a: unknown[]) => unknown)(
          ...args
        );
        runAfterStat(String(path));
        return info;
      }) as typeof handle.stat;
      return handle;
    }) as typeof actual.open,
  };
});

const { FileBlobStore } = await import('../src/node');

const createdRoots: string[] = [];

afterEach(async () => {
  hooks.growPath = '';
  hooks.growBytes = 0;
  hooks.swapOnStatPath = '';
  hooks.swapOnStatSrc = '';
  hooks.swapOnLstatPath = '';
  hooks.swapOnLstatSrc = '';
  hooks.openPaths.length = 0;
  await Promise.all(
    createdRoots
      .splice(0)
      .map((dir) => rm(dir, { recursive: true, force: true }))
  );
});

async function store() {
  const root = await mkdtemp(join(tmpdir(), 'research-blob-read-'));
  createdRoots.push(root);
  return { root, store: new FileBlobStore(join(root, 'blobs')) };
}

test('a blob within the limit reads back whole', async () => {
  const { store: blobs } = await store();
  await blobs.put('lumen', 'files/a', new Uint8Array([1, 2, 3]));
  expect(await blobs.get('lumen', 'files/a', 3)).toEqual(
    new Uint8Array([1, 2, 3])
  );
  expect(await blobs.get('lumen', 'files/missing', 3)).toBeNull();
  await expect(blobs.get('lumen', 'files/a', 2)).rejects.toThrow(
    'Blob exceeds read limit'
  );
});

test('a blob that grows past the limit after its size check is never returned', async () => {
  const { root, store: blobs } = await store();
  await blobs.put('lumen', 'files/a', new Uint8Array([1, 2, 3]));
  hooks.growPath = join(root, 'blobs', 'lumen', 'files', 'a');
  hooks.growBytes = 4096;
  await expect(blobs.get('lumen', 'files/a', 16)).rejects.toThrow(
    'Blob exceeds read limit'
  );
  expect(await readdir(join(root, 'blobs', 'lumen', 'files'))).toEqual(['a']);
});

test('a symlink at the blob path is refused with ELOOP and no absolute path leak', async () => {
  const { root, store: blobs } = await store();
  const outside = join(root, 'outside.txt');
  await writeFile(outside, 'secret-outside-blob-root');
  const dir = join(root, 'blobs', 'lumen', 'files');
  await mkdir(dir, { recursive: true });
  await symlink(outside, join(dir, 'link'));

  const error = await blobs.get('lumen', 'files/link', 1024).then(
    () => null,
    (err: unknown) => err
  );
  expect(error).toBeInstanceOf(TypeError);
  expect(error).toMatchObject({ code: 'ELOOP' });
  expect((error as Error).message).toBe('Invalid local blob: lumen/files/link');
  expect((error as Error).message).not.toContain(root);
});

test('symlinked parent or project directories are refused in both get and put without escaping blob root', async () => {
  const { root, store: blobs } = await store();
  const outsideDir = join(root, 'outside');
  await mkdir(outsideDir, { recursive: true });
  await writeFile(join(outsideDir, 'a'), 'OUTSIDE-SECRET');

  // Reproduces Review H F1: blobs/p2/files -> outsideDir
  await mkdir(join(root, 'blobs', 'p2'), { recursive: true });
  await symlink(outsideDir, join(root, 'blobs', 'p2', 'files'));

  const getParentErr = await blobs.get('p2', 'files/a', 1024).then(
    () => null,
    (err: unknown) => err
  );
  expect(getParentErr).toBeInstanceOf(TypeError);
  expect(getParentErr).toMatchObject({ code: 'ELOOP' });
  expect((getParentErr as Error).message).toBe(
    'Invalid local blob: p2/files/a'
  );
  expect((getParentErr as Error).message).not.toContain(root);

  const putParentErr = await blobs
    .put('p2', 'files/planted', new Uint8Array([1, 2, 3]))
    .then(
      () => null,
      (err: unknown) => err
    );
  expect(putParentErr).toBeInstanceOf(TypeError);
  expect(putParentErr).toMatchObject({ code: 'ELOOP' });
  expect((putParentErr as Error).message).not.toContain(root);
  await expect(access(join(outsideDir, 'planted'))).rejects.toThrow();

  // Symlinked project directory: blobs/p3 -> outsideDir
  await symlink(outsideDir, join(root, 'blobs', 'p3'));
  const getProjectErr = await blobs.get('p3', 'files/a', 1024).then(
    () => null,
    (err: unknown) => err
  );
  expect(getProjectErr).toBeInstanceOf(TypeError);
  expect(getProjectErr).toMatchObject({ code: 'ELOOP' });
  expect((getProjectErr as Error).message).not.toContain(root);

  const putProjectErr = await blobs
    .put('p3', 'files/planted', new Uint8Array([4, 5]))
    .then(
      () => null,
      (err: unknown) => err
    );
  expect(putProjectErr).toBeInstanceOf(TypeError);
  expect(putProjectErr).toMatchObject({ code: 'ELOOP' });
  expect((putProjectErr as Error).message).not.toContain(root);
});

test('a target swapped between handle.stat and lstat dev/ino verification is refused', async () => {
  const { root, store: blobs } = await store();
  await blobs.put('lumen', 'files/a', new Uint8Array([1, 2, 3]));
  const replacement = join(root, 'replacement.bin');
  await writeFile(replacement, new Uint8Array([9, 8, 7, 6]));

  hooks.swapOnStatPath = join(root, 'blobs', 'lumen', 'files', 'a');
  hooks.swapOnStatSrc = replacement;

  const error = await blobs.get('lumen', 'files/a', 1024).then(
    () => null,
    (err: unknown) => err
  );
  expect(error).toBeInstanceOf(TypeError);
  expect((error as Error).message).toBe('Invalid local blob: lumen/files/a');
  expect((error as Error).message).not.toContain(root);
});

test('get reads from the single stat-verified handle and never opens a second handle by path', async () => {
  const { root, store: blobs } = await store();
  await blobs.put('lumen', 'files/a', new Uint8Array([1, 2, 3]));
  const replacement = join(root, 'swapped.bin');
  await writeFile(replacement, new Uint8Array([9, 9, 9, 9, 9]));

  hooks.openPaths.length = 0;
  hooks.swapOnLstatPath = join(root, 'blobs', 'lumen', 'files', 'a');
  hooks.swapOnLstatSrc = replacement;

  const result = await blobs.get('lumen', 'files/a', 1024);
  expect(result).toEqual(new Uint8Array([1, 2, 3]));
  expect(
    hooks.openPaths.filter(
      (p) => p === join(root, 'blobs', 'lumen', 'files', 'a')
    )
  ).toHaveLength(1);
});

test('a Unix domain socket and a directory at the blob path are refused without leaking the absolute path', async () => {
  const { root, store: blobs } = await store();
  const dir = join(root, 'blobs', 'lumen', 'files');
  await mkdir(join(dir, 'subdir'), { recursive: true });

  const dirErr = await blobs.get('lumen', 'files/subdir', 1024).then(
    () => null,
    (err: unknown) => err
  );
  expect(dirErr).toBeInstanceOf(TypeError);
  expect((dirErr as Error).message).toBe(
    'Invalid local blob: lumen/files/subdir'
  );
  expect((dirErr as Error).message).not.toContain(root);

  const sockPath = join(dir, 'sock');
  const server = createServer();
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(sockPath, resolveListen);
  });
  try {
    const sockErr = await blobs.get('lumen', 'files/sock', 1024).then(
      () => null,
      (err: unknown) => err
    );
    expect(sockErr).toBeInstanceOf(TypeError);
    expect((sockErr as Error).message).toBe(
      'Invalid local blob: lumen/files/sock'
    );
    expect((sockErr as Error).message).not.toContain(root);
    if (process.platform === 'darwin') {
      expect((sockErr as NodeJS.ErrnoException).code).toMatch(
        /^(?:EOPNOTSUPP|ENXIO|Unknown system error -102)$/
      );
    }
  } finally {
    await new Promise<void>((resolveClose) =>
      server.close(() => resolveClose())
    );
  }
});

test('a FIFO at the blob path is refused promptly via isFile check with TypeError and no path leak', async () => {
  const { root, store: blobs } = await store();
  const dir = join(root, 'blobs', 'lumen', 'files');
  await mkdir(dir, { recursive: true });
  const fifoPath = join(dir, 'pipe');
  execFileSync('mkfifo', [fifoPath]);

  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      reject(new Error('FIFO open timed out'));
    }, 500);
  });

  try {
    const error = await Promise.race([
      blobs.get('lumen', 'files/pipe', 1024).then(
        () => new Error('Expected FIFO blob read to fail'),
        (err: unknown) => err
      ),
      timeout,
    ]);
    expect(timedOut).toBe(false);
    expect(error).toBeInstanceOf(TypeError);
    expect((error as Error).message).toBe(
      'Invalid local blob: lumen/files/pipe'
    );
    expect((error as Error).message).not.toContain(root);
  } finally {
    clearTimeout(timer);
    if (timedOut) {
      // Unblock a waiting O_RDONLY open so the worker thread does not hang test exit.
      try {
        const fd = openSync(
          fifoPath,
          constants.O_WRONLY | (constants.O_NONBLOCK ?? 0)
        );
        closeSync(fd);
      } catch {
        // Best-effort cleanup when no reader is waiting.
      }
    }
  }
});
