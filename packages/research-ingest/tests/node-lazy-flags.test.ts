import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';

// A platform without O_NOFOLLOW, such as Windows.
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  const constants = { ...actual.constants, O_NOFOLLOW: undefined };
  const mocked = { ...actual, constants };
  return { ...mocked, default: mocked };
});

test('without O_NOFOLLOW the module loads, and blob access is refused untouched', async () => {
  const { FileBlobStore, walkFiles } = await import('../src/node');
  const base = await mkdtemp(join(tmpdir(), 'research-flags-'));
  try {
    const input = join(base, 'input');
    await mkdir(input);
    await writeFile(join(input, 'a.txt'), 'alpha');
    const { files } = await walkFiles(input, 10);
    expect(files.map((file) => file.name)).toEqual(['a.txt']);

    const root = join(base, 'blobs');
    const blobs = new FileBlobStore(root);
    const unavailable = /O_NOFOLLOW is unavailable/;
    await expect(
      blobs.put('lumen', 'files/a', new Uint8Array([1]))
    ).rejects.toThrow(unavailable);
    await expect(blobs.get('lumen', 'files/a', 1)).rejects.toThrow(unavailable);
    await expect(access(root)).rejects.toThrow();
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});
