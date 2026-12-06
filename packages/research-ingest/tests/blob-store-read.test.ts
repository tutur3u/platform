import { execFileSync } from 'node:child_process';
import { appendFileSync, closeSync, constants, openSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';

// Simulates a writer that grows a blob right after the store checks its size:
// every size check (path stat or handle stat) on an armed path appends bytes
// once it has returned.
const grow = vi.hoisted(() => ({ path: '', bytes: 0 }));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const growAfter = (path: string) => {
    if (grow.path && path === grow.path && grow.bytes > 0) {
      appendFileSync(path, new Uint8Array(grow.bytes));
      grow.bytes = 0;
    }
  };
  return {
    ...actual,
    stat: (async (path: string, ...rest: unknown[]) => {
      const info = await (actual.stat as (...args: unknown[]) => unknown)(
        path,
        ...rest
      );
      growAfter(String(path));
      return info;
    }) as typeof actual.stat,
    open: (async (path: string, ...rest: unknown[]) => {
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
        growAfter(String(path));
        return info;
      }) as typeof handle.stat;
      return handle;
    }) as typeof actual.open,
  };
});

const { FileBlobStore } = await import('../src/node');

const createdRoots: string[] = [];

afterEach(async () => {
  grow.path = '';
  grow.bytes = 0;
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
  grow.path = join(root, 'blobs', 'lumen', 'files', 'a');
  grow.bytes = 4096;
  await expect(blobs.get('lumen', 'files/a', 16)).rejects.toThrow(
    'Blob exceeds read limit'
  );
  expect(await readdir(join(root, 'blobs', 'lumen', 'files'))).toEqual(['a']);
});

test('a symlink at the blob path is refused without following it', async () => {
  const { root, store: blobs } = await store();
  const outside = join(root, 'outside.txt');
  await writeFile(outside, 'secret-outside-blob-root');
  const dir = join(root, 'blobs', 'lumen', 'files');
  await mkdir(dir, { recursive: true });
  await symlink(outside, join(dir, 'link'));

  await expect(blobs.get('lumen', 'files/link', 1024)).rejects.toMatchObject({
    code: 'ELOOP',
  });
});

test('a FIFO at the blob path is refused promptly without blocking', async () => {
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
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).not.toBe(
      'Expected FIFO blob read to fail'
    );
    expect((error as Error).message).not.toBe('FIFO open timed out');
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
