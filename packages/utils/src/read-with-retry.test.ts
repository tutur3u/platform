import { describe, expect, it, vi } from 'vitest';
import { readWithRetry } from './read-with-retry';

const failed = { data: null, error: { message: 'timeout' } };
const found = { data: 'row', error: null };

describe('readWithRetry', () => {
  it('reads once when the read works', async () => {
    const read = vi.fn(async () => found);
    await expect(readWithRetry(read)).resolves.toBe(found);
    expect(read).toHaveBeenCalledOnce();
  });

  it('reads once more after a failure', async () => {
    const read = vi
      .fn<() => Promise<typeof found | typeof failed>>()
      .mockResolvedValueOnce(failed)
      .mockResolvedValueOnce(found);
    await expect(readWithRetry(read)).resolves.toBe(found);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('returns the second failure', async () => {
    const read = vi.fn(async () => failed);
    await expect(readWithRetry(read)).resolves.toBe(failed);
    expect(read).toHaveBeenCalledTimes(2);
  });
});
