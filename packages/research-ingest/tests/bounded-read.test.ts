import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { maxReadBufferBytes } from '../src/bounded-read';
import {
  assertDatasetRoot,
  readDatasetFile,
  readWalkedIngestFile,
} from '../src/cli/dataset-files';
import { FileBlobStore, walkFiles } from '../src/node';

const hooks = vi.hoisted(() => ({
  /** Every buffer handed to a handle read. */
  buffers: [] as Uint8Array[],
  /** The most bytes one read returns. */
  maxRead: Number.POSITIVE_INFINITY,
  /** Fails `lstat` or `readdir` of one path, as the system reports it. */
  fail: undefined as undefined | { call: string; path: string; code: string },
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const failing = <T>(call: 'lstat' | 'readdir', original: T): T =>
    (async (path: string, ...rest: unknown[]) => {
      if (hooks.fail?.call === call && hooks.fail.path === path) {
        const { code } = hooks.fail;
        throw Object.assign(new Error(`${code}: injected, ${call} '${path}'`), {
          code,
          path,
        });
      }
      return await (original as (...args: unknown[]) => unknown)(path, ...rest);
    }) as T;
  const open: typeof actual.open = async (...args) => {
    const handle = await actual.open(...args);
    const read = handle.read.bind(handle) as (...a: unknown[]) => unknown;
    handle.read = (async (
      buffer: Uint8Array,
      offset: number,
      length: number,
      position: number
    ) => {
      hooks.buffers.push(buffer);
      const most = Math.min(length, hooks.maxRead);
      return await read(buffer, offset, most, position);
    }) as unknown as typeof handle.read;
    return handle;
  };
  const mocked = {
    ...actual,
    open,
    lstat: failing('lstat', actual.lstat),
    readdir: failing('readdir', actual.readdir),
  };
  return { ...mocked, default: mocked };
});

let base = '';
let root = '';
beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'research-bounded-'));
  root = join(base, 'data');
  await mkdir(join(root, 'files'), { recursive: true });
});
afterEach(async () => {
  hooks.buffers.length = 0;
  hooks.maxRead = Number.POSITIVE_INFINITY;
  hooks.fail = undefined;
  await rm(base, { recursive: true, force: true });
});

const patterned = (size: number) =>
  Uint8Array.from({ length: size }, (_, i) => i % 251);
const same = (read: Uint8Array | null, content: Uint8Array) =>
  read !== null && Buffer.compare(read, content) === 0;

/** Writes `content`, then reads it back as an ingest file and as a blob. */
async function readBoth(content: Uint8Array) {
  await writeFile(join(root, 'files', 'a.bin'), content);
  const blobs = new FileBlobStore(join(base, 'blobs'));
  await blobs.put('lumen', 'files/a', content);
  const [file] = (await walkFiles(root, 10)).files;
  if (!file) throw new Error('No walked file');
  return [
    () => readWalkedIngestFile(root, file, content.length),
    () => blobs.get('lumen', 'files/a', content.length),
  ];
}

test('no read buffer grows with the file, and every byte is returned', async () => {
  const content = patterned(3 * maxReadBufferBytes + 5);
  for (const read of await readBoth(content)) {
    hooks.buffers.length = 0;
    expect(same(await read(), content)).toBe(true);
    const sizes = hooks.buffers.map((buffer) => buffer.byteLength);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(maxReadBufferBytes);
  }
});

test('short reads fill one buffer before another is made', async () => {
  const content = patterned(100_000);
  hooks.maxRead = 1000;
  for (const read of await readBoth(content)) {
    hooks.buffers.length = 0;
    expect(same(await read(), content)).toBe(true);
    expect(hooks.buffers.length).toBeGreaterThan(99);
    expect(new Set(hooks.buffers).size).toBe(1);
  }
});

test('a dataset file is returned without a second copy', async () => {
  await writeFile(join(root, 'files', 'a.txt'), 'member');
  const bytes = await readDatasetFile(root, 'files/a.txt');
  expect(bytes.toString()).toBe('member');
  // A copy made with Buffer.from(bytes) sits in Node's larger shared pool.
  expect(bytes.buffer.byteLength).toBe('member'.length);
});

const refusal = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error: unknown) => error as NodeJS.ErrnoException
  );

test('walk errors name the entry below the input, never its full path', async () => {
  await writeFile(join(root, 'files', 'a.txt'), 'member');
  for (const [call, path, code, message] of [
    ['none', join(base, 'missing'), 'ENOENT', '(ENOENT)'],
    ['readdir', root, 'EACCES', '(EACCES)'],
    ['readdir', join(root, 'files'), 'EACCES', '(EACCES): files'],
    ['lstat', join(root, 'files', 'a.txt'), 'ENOENT', '(ENOENT): files/a.txt'],
  ] as const) {
    hooks.fail = { call, path, code };
    const error = await refusal(walkFiles(call === 'none' ? path : root, 10));
    expect(error?.message).toBe(`Failed to read ingest input ${message}`);
    expect(error?.code).toBe(code);
    expect(String(error?.stack)).not.toContain(base);
  }
});

test('a refused dataset directory is not named by its full path', async () => {
  const error = await refusal(assertDatasetRoot(root));
  expect(error).toBeInstanceOf(TypeError);
  expect(error?.message).toMatch(/one dataset directory .* not its parent$/);
  expect(error?.message).not.toContain(base);
});
