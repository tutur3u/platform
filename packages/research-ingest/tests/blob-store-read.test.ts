import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  closeSync,
  constants,
  openSync,
  renameSync,
  symlinkSync,
} from 'node:fs';
import {
  access,
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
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
  swapParentOnStatTarget: '',
  swapParentDir: '',
  swapParentDest: '',
  swapParentOnTmpPrefix: '',
  mkdirFailPath: '',
  mkdirFailCode: '',
  statPaths: [] as string[],
  lstatPaths: [] as string[],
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
    if (
      hooks.swapParentOnStatTarget &&
      path === hooks.swapParentOnStatTarget &&
      hooks.swapParentDir &&
      hooks.swapParentDest
    ) {
      renameSync(hooks.swapParentDir, hooks.swapParentDest);
      symlinkSync(hooks.swapParentDest, hooks.swapParentDir);
      hooks.swapParentOnStatTarget = '';
    }
  };
  return {
    ...actual,
    mkdir: (async (path: string, ...rest: unknown[]) => {
      if (
        hooks.mkdirFailPath &&
        String(path) === hooks.mkdirFailPath &&
        hooks.mkdirFailCode
      ) {
        const code = hooks.mkdirFailCode;
        hooks.mkdirFailPath = '';
        hooks.mkdirFailCode = '';
        const err = new Error(
          `${code}: injected mkdir failure, mkdir '${String(path)}'`
        ) as NodeJS.ErrnoException;
        err.code = code;
        err.path = String(path);
        throw err;
      }
      return await (actual.mkdir as (...args: unknown[]) => unknown)(
        path,
        ...rest
      );
    }) as typeof actual.mkdir,
    stat: (async (path: string, ...rest: unknown[]) => {
      hooks.statPaths.push(String(path));
      const info = await (actual.stat as (...args: unknown[]) => unknown)(
        path,
        ...rest
      );
      runAfterStat(String(path));
      return info;
    }) as typeof actual.stat,
    lstat: (async (path: string, ...rest: unknown[]) => {
      hooks.lstatPaths.push(String(path));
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
      if (
        hooks.swapParentOnTmpPrefix &&
        String(path).startsWith(hooks.swapParentOnTmpPrefix) &&
        String(path).endsWith('.tmp') &&
        hooks.swapParentDir &&
        hooks.swapParentDest
      ) {
        renameSync(hooks.swapParentDir, hooks.swapParentDest);
        symlinkSync(hooks.swapParentDest, hooks.swapParentDir);
        hooks.swapParentOnTmpPrefix = '';
      }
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
  hooks.swapParentOnStatTarget = '';
  hooks.swapParentDir = '';
  hooks.swapParentDest = '';
  hooks.swapParentOnTmpPrefix = '';
  hooks.mkdirFailPath = '';
  hooks.mkdirFailCode = '';
  hooks.statPaths.length = 0;
  hooks.lstatPaths.length = 0;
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

test('put redacts root creation failures (EACCES, EEXIST dangling symlink, EMFILE) without leaking root path', async () => {
  const root = await mkdtemp(join(tmpdir(), 'research-blob-root-fail-'));
  createdRoots.push(root);

  const assertRedacted = (
    err: unknown,
    expectedCode: string | RegExp,
    expectedRel: string
  ) => {
    expect(err).toBeInstanceOf(TypeError);
    if (typeof expectedCode === 'string') {
      expect(err).toMatchObject({ code: expectedCode });
    } else {
      expect((err as NodeJS.ErrnoException).code).toMatch(expectedCode);
    }
    expect((err as Error).message).toBe(`Invalid local blob: ${expectedRel}`);
    expect((err as Error).message).not.toContain(root);
    expect('cause' in (err as object)).toBe(false);
    expect('path' in (err as object)).toBe(false);
  };

  // EACCES: read-only parent directory (0o500)
  const roDir = join(root, 'readonly');
  await mkdir(roDir, { mode: 0o500 });
  try {
    const roStore = new FileBlobStore(join(roDir, 'blobs'));
    const eacces = await roStore.put('p1', 'files/a', new Uint8Array([1])).then(
      () => null,
      (err: unknown) => err
    );
    assertRedacted(eacces, 'EACCES', 'p1/files/a');
  } finally {
    await chmod(roDir, 0o700);
  }

  // Dangling symlink at this.root (EEXIST on Linux, ENOENT on macOS)
  const dangling = join(root, 'dangling-blobs');
  await symlink(join(root, 'nonexistent-target'), dangling);
  const danglingStore = new FileBlobStore(dangling);
  const eexist = await danglingStore
    .put('p1', 'files/a', new Uint8Array([1]))
    .then(
      () => null,
      (err: unknown) => err
    );
  assertRedacted(eexist, /^(?:EEXIST|ENOENT)$/, 'p1/files/a');

  // Injected EMFILE on mkdir(this.root)
  const freshRoot = join(root, 'fresh-blobs');
  hooks.mkdirFailPath = freshRoot;
  hooks.mkdirFailCode = 'EMFILE';
  const freshStore = new FileBlobStore(freshRoot);
  const emfile = await freshStore
    .put('p1', 'files/a', new Uint8Array([1]))
    .then(
      () => null,
      (err: unknown) => err
    );
  assertRedacted(emfile, 'EMFILE', 'p1/files/a');
});

test('get and put refuse a parent directory swapped to an outside symlink after walkParents', async () => {
  // M2 (get): move blobs/lumen/files -> moved-get and replace with symlink after handle.stat.
  // Because moved-get/a keeps the exact same dev/ino, only verifyParentInodes catches ELOOP.
  {
    const { root, store: blobs } = await store();
    await blobs.put('lumen', 'files/a', new Uint8Array([1, 2, 3]));
    const filesDir = join(root, 'blobs', 'lumen', 'files');
    hooks.swapParentOnStatTarget = join(filesDir, 'a');
    hooks.swapParentDir = filesDir;
    hooks.swapParentDest = join(root, 'moved-get');

    const err = await blobs.get('lumen', 'files/a', 1024).then(
      () => null,
      (e: unknown) => e
    );
    expect(err).toBeInstanceOf(TypeError);
    expect(err).toMatchObject({ code: 'ELOOP' });
    expect((err as Error).message).toBe('Invalid local blob: lumen/files/a');
    expect((err as Error).message).not.toContain(root);
  }

  // M4a (put): move blobs/lumen/files -> moved-put and replace with symlink after tmp open.
  // Only verifyParentInodes before rename catches ELOOP and prevents landing outside blob root.
  {
    const { root, store: blobs } = await store();
    await blobs.put('lumen', 'files/init', new Uint8Array([0]));
    const filesDir = join(root, 'blobs', 'lumen', 'files');
    const movedPut = join(root, 'moved-put');
    hooks.swapParentOnTmpPrefix = join(filesDir, 'b.');
    hooks.swapParentDir = filesDir;
    hooks.swapParentDest = movedPut;

    const err = await blobs
      .put('lumen', 'files/b', new Uint8Array([4, 5, 6]))
      .then(
        () => null,
        (e: unknown) => e
      );
    expect(err).toBeInstanceOf(TypeError);
    expect(err).toMatchObject({ code: 'ELOOP' });
    expect((err as Error).message).toBe('Invalid local blob: lumen/files/b');
    expect((err as Error).message).not.toContain(root);
    await expect(access(join(movedPut, 'b'))).rejects.toThrow();
  }
});

test('put refuses existing symlink, directory, or FIFO at target and keeps regular blobs immutable', async () => {
  const { root, store: blobs } = await store();
  const dir = join(root, 'blobs', 'lumen', 'files');
  await mkdir(dir, { recursive: true });

  // Existing symlink at target
  const outside = join(root, 'outside.txt');
  await writeFile(outside, 'keep-outside');
  await symlink(outside, join(dir, 'link'));
  const linkErr = await blobs
    .put('lumen', 'files/link', new Uint8Array([9, 9]))
    .then(
      () => null,
      (e: unknown) => e
    );
  expect(linkErr).toBeInstanceOf(TypeError);
  expect(linkErr).toMatchObject({ code: 'ELOOP' });
  expect((linkErr as Error).message).toBe(
    'Invalid local blob: lumen/files/link'
  );
  expect((linkErr as Error).message).not.toContain(root);
  expect(await readFile(outside, 'utf8')).toBe('keep-outside');

  // Existing directory at target
  await mkdir(join(dir, 'subdir'), { recursive: true });
  const dirErr = await blobs
    .put('lumen', 'files/subdir', new Uint8Array([9, 9]))
    .then(
      () => null,
      (e: unknown) => e
    );
  expect(dirErr).toBeInstanceOf(TypeError);
  expect((dirErr as Error).message).toBe(
    'Invalid local blob: lumen/files/subdir'
  );
  expect((dirErr as Error).message).not.toContain(root);

  // Existing FIFO at target
  execFileSync('mkfifo', [join(dir, 'pipe')]);
  const fifoErr = await blobs
    .put('lumen', 'files/pipe', new Uint8Array([9, 9]))
    .then(
      () => null,
      (e: unknown) => e
    );
  expect(fifoErr).toBeInstanceOf(TypeError);
  expect((fifoErr as Error).message).toBe(
    'Invalid local blob: lumen/files/pipe'
  );
  expect((fifoErr as Error).message).not.toContain(root);

  // Existing regular blob stays immutable
  await blobs.put('lumen', 'files/imm', new Uint8Array([1, 2, 3]));
  await blobs.put('lumen', 'files/imm', new Uint8Array([9, 9, 9]));
  expect(await blobs.get('lumen', 'files/imm', 1024)).toEqual(
    new Uint8Array([1, 2, 3])
  );
});

test('get refuses non-finite or negative maxBytes', async () => {
  const { store: blobs } = await store();
  await blobs.put('lumen', 'files/a', new Uint8Array([1, 2, 3]));
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -1, 1.5]) {
    await expect(blobs.get('lumen', 'files/a', bad)).rejects.toThrow(
      RangeError
    );
  }
});

test('get rejects invalid maxBytes on missing and existing keys with exact message and zero filesystem access', async () => {
  const invalidLimits = [
    -1,
    1.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    2 ** 53,
  ];
  const { store: emptyBlobs } = await store();
  for (const bad of invalidLimits) {
    hooks.statPaths.length = 0;
    hooks.lstatPaths.length = 0;
    hooks.openPaths.length = 0;
    const err = await emptyBlobs.get('lumen', 'files/missing', bad).then(
      () => null,
      (e: unknown) => e
    );
    expect(err).toBeInstanceOf(RangeError);
    expect((err as Error).message).toBe('Invalid blob read limit');
    expect(hooks.statPaths).toEqual([]);
    expect(hooks.lstatPaths).toEqual([]);
    expect(hooks.openPaths).toEqual([]);
  }

  const { store: populatedBlobs } = await store();
  await populatedBlobs.put('lumen', 'files/present', new Uint8Array([1, 2, 3]));
  for (const key of ['files/missing', 'files/present']) {
    for (const bad of invalidLimits) {
      hooks.statPaths.length = 0;
      hooks.lstatPaths.length = 0;
      hooks.openPaths.length = 0;
      const err = await populatedBlobs.get('lumen', key, bad).then(
        () => null,
        (e: unknown) => e
      );
      expect(err).toBeInstanceOf(RangeError);
      expect((err as Error).message).toBe('Invalid blob read limit');
      expect(hooks.statPaths).toEqual([]);
      expect(hooks.lstatPaths).toEqual([]);
      expect(hooks.openPaths).toEqual([]);
    }
  }
});
