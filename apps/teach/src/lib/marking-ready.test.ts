import { expect, it, vi } from 'vitest';
import { markingReady } from './marking-ready';

it.each([
  ['42P01', false],
  ['PGRST205', false],
  [null, true],
] as const)('detects migration availability for %s', async (code, expected) => {
  const db = {
    schema: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    limit: async () => ({ error: code ? { code } : null }),
  };
  expect(
    await markingReady(db as unknown as Parameters<typeof markingReady>[0])
  ).toBe(expected);
  expect(db.from).toHaveBeenCalledWith('removed_user_group_metrics');
});
