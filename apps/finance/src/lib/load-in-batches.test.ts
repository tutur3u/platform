import { expect, it, vi } from 'vitest';
import { loadInBatches } from './load-in-batches';

const ids = Array.from({ length: 2001 }, (_, index) => `${index}`);

it('keeps every row in order without passing the row limit', async () => {
  const load = vi.fn(async (batch: string[]) => ({ data: batch, error: null }));

  await expect(loadInBatches(ids, load)).resolves.toEqual({
    data: ids,
    error: null,
  });
  expect(load.mock.calls.map(([batch]) => batch.length)).toEqual([
    1000, 1000, 1,
  ]);
});

it('returns no rows when one call fails', async () => {
  const error = { code: '57014' };
  const load = async (batch: string[]) =>
    batch[0] === '1000' ? { data: null, error } : { data: batch, error: null };

  await expect(loadInBatches(ids, load)).resolves.toEqual({
    data: null,
    error,
  });
});
