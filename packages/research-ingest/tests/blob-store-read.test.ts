import { appendFileSync } from 'node:fs';
import { mkdtemp, readdir } from 'node:fs/promises';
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

afterEach(() => {
  grow.path = '';
  grow.bytes = 0;
});

async function store() {
  const root = await mkdtemp(join(tmpdir(), 'research-blob-read-'));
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
