import type { InventoryCostProfile } from '@tuturuuu/internal-api/inventory';
import { expect, it, vi } from 'vitest';
import { loadAllCostProfiles } from './cost-profile-loader';

const profiles = (count: number) =>
  Array.from(
    { length: count },
    (_, index) => ({ id: `profile-${index + 1}` }) as InventoryCostProfile
  );

const ids = (list: InventoryCostProfile[]) => list.map(({ id }) => id);

function server(all: InventoryCostProfile[]) {
  return vi.fn(
    async (_wsId: string, query: { page?: number; pageSize?: number }) => {
      const { page = 1, pageSize = 50 } = query;
      return {
        count: all.length,
        data: all.slice((page - 1) * pageSize, page * pageSize),
      };
    }
  );
}

it('reads 230 profiles in three requests', async () => {
  const all = profiles(230);
  const listProfiles = server(all);

  const loaded = await loadAllCostProfiles({ listProfiles, wsId: 'ws-1' });

  expect(ids(loaded)).toEqual(ids(all));
  expect(listProfiles.mock.calls).toEqual([
    ['ws-1', { page: 1, pageSize: 100 }],
    ['ws-1', { page: 2, pageSize: 100 }],
    ['ws-1', { page: 3, pageSize: 100 }],
  ]);
});

it.each([0, 1, 100])('reads %i profiles in one request', async (count) => {
  const listProfiles = server(profiles(count));

  const loaded = await loadAllCostProfiles({ listProfiles, wsId: 'ws-1' });

  expect(loaded).toHaveLength(count);
  expect(listProfiles).toHaveBeenCalledTimes(1);
});

it('drops a row that repeats after a profile was added between pages', async () => {
  const [first, second, third, fourth] = profiles(4);
  const listProfiles = vi
    .fn()
    .mockResolvedValueOnce({ count: 4, data: [first, second] })
    .mockResolvedValueOnce({ count: 5, data: [second, third] })
    .mockResolvedValueOnce({ count: 5, data: [fourth] });

  const loaded = await loadAllCostProfiles({
    listProfiles,
    pageSize: 2,
    wsId: 'ws-1',
  });

  expect(ids(loaded)).toEqual([
    'profile-1',
    'profile-2',
    'profile-3',
    'profile-4',
  ]);
  expect(listProfiles).toHaveBeenCalledTimes(3);
});

it('stops on a short page even when the count is higher', async () => {
  const listProfiles = vi.fn(async () => ({ count: 500, data: profiles(3) }));

  const loaded = await loadAllCostProfiles({ listProfiles, wsId: 'ws-1' });

  expect(loaded).toHaveLength(3);
  expect(listProfiles).toHaveBeenCalledTimes(1);
});

it('fails as a whole when a later page fails', async () => {
  const listProfiles = vi
    .fn()
    .mockResolvedValueOnce({ count: 230, data: profiles(100) })
    .mockRejectedValueOnce(new Error('offline'));

  await expect(
    loadAllCostProfiles({ listProfiles, wsId: 'ws-1' })
  ).rejects.toThrow('offline');
  expect(listProfiles).toHaveBeenCalledTimes(2);
});
