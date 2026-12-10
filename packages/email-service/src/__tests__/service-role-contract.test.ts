import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServiceRoleSupabaseClient } from '../index';
import { BlacklistChecker } from '../protection/blacklist-checker';

describe('workspace sends require a service-role client', () => {
  const rpc = vi.fn();
  const client = { rpc } as unknown as ServiceRoleSupabaseClient;

  beforeEach(() => {
    rpc.mockReset().mockResolvedValue({
      data: null,
      error: {
        code: '42501',
        message: 'permission denied for function email_appeal_block_statuses',
      },
    });
  });

  it('fails closed, without the legacy lookup, when the client may not call the appeal RPC', async () => {
    await expect(
      new BlacklistChecker().checkEmails(
        ['someone@example.com'],
        client,
        '11111111-1111-4111-8111-111111111111'
      )
    ).rejects.toThrow('Email suppression lookup unavailable');
    expect(rpc.mock.calls.map(([name]) => name)).toEqual([
      'email_appeal_block_statuses',
    ]);
  });
});
