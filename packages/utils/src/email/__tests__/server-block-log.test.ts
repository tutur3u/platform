import { afterEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ rpc }),
}));

import { checkEmailInfrastructureBlocked } from '../server';

describe('blocked email log', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    [
      'blacklist',
      { check_email_blocked: true, check_email_bounce_status: [] },
      'Email is blacklisted',
    ],
    [
      'bounce',
      {
        check_email_blocked: false,
        check_email_bounce_status: [{ is_blocked: true }],
      },
      'Email blocked due to bounces/complaints',
    ],
  ])('says why without the address (%s)', async (blockType, data, reason) => {
    const log = vi.spyOn(console, 'log').mockReturnValue(undefined);
    rpc.mockImplementation(async (name: keyof typeof data) => ({
      data: data[name],
      error: null,
    }));

    expect(
      await checkEmailInfrastructureBlocked('Person@Example.com')
    ).toMatchObject({ blockType, isBlocked: true });
    expect(log.mock.calls).toEqual([[`[EmailInfrastructureCheck] ${reason}`]]);
  });
});
