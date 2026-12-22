import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { describe, expect, it, vi } from 'vitest';
import { providerSeriesRpc } from './store';

vi.mock('@/lib/workspace-encryption', () => ({
  decryptEventFromStorage: vi.fn(),
  encryptEventForStorage: vi.fn(),
  getWorkspaceKey: vi.fn(),
}));

describe('provider series errors', () => {
  it.each([
    ['40001', 409, '40001'],
    ['PT409', 409, '40001'],
    ['23505', 409, '23505'],
    ['42501', 403, '42501'],
    ['XX000', 500, 'XX000'],
  ])('answers database code %s with %s and %s', async (code, status, sent) => {
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: { code, message: 'Operation changed' },
    });
    await expect(
      providerSeriesRpc(
        {
          supabase: { rpc } as unknown as TypedSupabaseClient,
          wsId: 'workspace',
          actorId: 'actor',
        },
        'claim',
        {}
      )
    ).rejects.toMatchObject({
      message: 'Operation changed',
      status,
      code: sent,
    });
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
