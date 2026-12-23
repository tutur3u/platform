import { expect, it, vi } from 'vitest';
import { getTransactionStats } from './finance-transaction-charts';

it('repeats list filters and leaves out empty ones', async () => {
  const fetch = vi.fn().mockImplementation(async () => Response.json({}));

  await getTransactionStats(
    'workspace/id',
    {
      categoryIds: ['c1', 'c2'],
      end: null,
      q: '',
      start: '2026-12-10T00:00:00.000Z',
      userIds: [],
      walletId: 'w1',
    },
    { baseUrl: 'https://finance.example.com', fetch }
  );

  const [input, init] = fetch.mock.calls[0]!;
  const url = new URL(String(input));
  expect(url.pathname).toBe(
    '/api/workspaces/workspace%2Fid/transactions/stats'
  );
  expect([...url.searchParams]).toEqual([
    ['categoryIds', 'c1'],
    ['categoryIds', 'c2'],
    ['start', '2026-12-10T00:00:00.000Z'],
    ['walletId', 'w1'],
  ]);
  expect(init.cache).toBe('no-store');
});
