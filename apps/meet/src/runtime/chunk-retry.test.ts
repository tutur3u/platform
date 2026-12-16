import { describe, expect, it, vi } from 'vitest';
import {
  CHUNK_RELOAD_WINDOW_MS,
  type ChunkPage,
  createChunkLoader,
  loadChunk,
  reloadOnceForNewBuild,
} from './chunk-retry';

const chunkError = () =>
  new TypeError(
    'Failed to fetch dynamically imported module: https://tuturuuu.com/meet/assets/dayjs.min-BOb0gYt3.js'
  );

describe('loadChunk', () => {
  it('retries a failed download with backoff and returns the module', async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(chunkError())
      .mockRejectedValueOnce(chunkError())
      .mockResolvedValue('module');
    const sleep = vi.fn(async () => {});
    await expect(loadChunk(load, [300, 1000], sleep)).resolves.toBe('module');
    expect(load).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls).toEqual([[300], [1000]]);
  });

  it('gives up after the last delay with the download error', async () => {
    const load = vi.fn().mockRejectedValue(chunkError());
    await expect(loadChunk(load, [1], async () => {})).rejects.toThrow(
      /dynamically imported module/u
    );
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('does not retry an error that is not a download failure', async () => {
    const load = vi.fn().mockRejectedValue(new Error('render bug'));
    await expect(loadChunk(load, [1, 1], async () => {})).rejects.toThrow(
      'render bug'
    );
    expect(load).toHaveBeenCalledTimes(1);
  });
});

describe('reloadOnceForNewBuild', () => {
  function storage(initial?: string) {
    const values = new Map<string, string>();
    if (initial) values.set('meet:chunk-reload-at', initial);
    return {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
    };
  }

  it('reloads once, then shows the error instead of looping', () => {
    const store = storage();
    const reload = vi.fn();
    expect(reloadOnceForNewBuild(store, reload, 1_000_000)).toBe(true);
    expect(reloadOnceForNewBuild(store, reload, 1_000_500)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('allows another reload after the window', () => {
    const reload = vi.fn();
    const store = storage('1000000');
    expect(
      reloadOnceForNewBuild(store, reload, 1_000_000 + CHUNK_RELOAD_WINDOW_MS)
    ).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('never reloads when storage cannot record it', () => {
    const reload = vi.fn();
    const blocked = {
      getItem: () => null,
      setItem: () => {
        throw new Error('SecurityError');
      },
    };
    expect(reloadOnceForNewBuild(blocked, reload, 1)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('createChunkLoader', () => {
  function memory() {
    const values = new Map<string, string>();
    return {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
    };
  }
  function page(storage: ChunkPage['storage'] = () => memory()): ChunkPage {
    return { reloading: false, storage, reload: vi.fn(), now: () => 5_000_000 };
  }
  const settled = (promise: Promise<unknown>) =>
    Promise.race([
      promise.then(
        () => 'resolved',
        () => 'rejected'
      ),
      new Promise((resolve) => setTimeout(() => resolve('pending'), 20)),
    ]);

  it('loads once on the server, without retries', async () => {
    const load = vi.fn().mockRejectedValue(chunkError());
    await expect(createChunkLoader(load, null)()).rejects.toThrow();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('reloads once and keeps sibling chunks waiting for that reload', async () => {
    const target = page();
    const load = vi.fn().mockRejectedValue(chunkError());
    const first = createChunkLoader(load, target, [], async () => {});
    const sibling = createChunkLoader(load, target, [], async () => {});
    expect(await settled(first())).toBe('pending');
    expect(await settled(sibling())).toBe('pending');
    expect(target.reload).toHaveBeenCalledTimes(1);
  });

  it('surfaces the download error when storage is unavailable', async () => {
    const target = page(() => null);
    const load = vi.fn().mockRejectedValue(chunkError());
    await expect(
      createChunkLoader(load, target, [], async () => {})()
    ).rejects.toThrow(/dynamically imported module/u);
    expect(target.reload).not.toHaveBeenCalled();
  });

  it('never reloads for an error that is not a download failure', async () => {
    const target = page();
    const load = vi.fn().mockRejectedValue(new Error('render bug'));
    await expect(
      createChunkLoader(load, target, [1], async () => {})()
    ).rejects.toThrow('render bug');
    expect(target.reload).not.toHaveBeenCalled();
  });
});
