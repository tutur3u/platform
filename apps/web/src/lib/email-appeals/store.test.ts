import { describe, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ rpc }),
}));

import { createAppealStore } from './store';

describe('appeal store errors', () => {
  it('reports a stale provider check as an unavailable transport', async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { message: 'email_appeal_provider_status_stale', code: 'P0001' },
    });
    const store = await createAppealStore();
    await expect(
      store.request({
        wsId: '11111111-1111-4111-8111-111111111111',
        actorId: '22222222-2222-4222-8222-222222222222',
        email: 'blocked@example.com',
        reason: 'The mailbox has been repaired.',
        tokenHash: 'a'.repeat(64),
      })
    ).rejects.toMatchObject({ code: 'transport_unavailable' });
  });
});
