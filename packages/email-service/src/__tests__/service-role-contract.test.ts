import type { SupabaseClient } from '@tuturuuu/supabase';
import type { Database } from '@tuturuuu/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createEmailService,
  createServiceRoleClient,
  type ServiceRoleSupabaseClient,
} from '../index';
import { BlacklistChecker } from '../protection/blacklist-checker';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ rpc }),
}));

const credentials = {
  type: 'ses' as const,
  region: 'ap-southeast-1',
  accessKeyId: 'test-access-key',
  secretAccessKey: 'test-secret-key',
};
const source = { name: 'Sender', email: 'sender@example.com' };

describe('the explicit factory takes only a service-role client', () => {
  it('accepts the client the admin constructor returns', async () => {
    const client = await createServiceRoleClient();
    expect(() => createEmailService(credentials, source, client)).not.toThrow();
  });

  it('refuses a user client at the type check and at run time', () => {
    const userClient = { rpc } as unknown as SupabaseClient<Database>;
    expect(() =>
      createEmailService(
        credentials,
        source,
        // @ts-expect-error an ordinary client carries no service-role brand
        userClient
      )
    ).toThrow('createServiceRoleClient');
  });

  it('refuses a plain object, even one cast to the brand', () => {
    expect(() =>
      createEmailService(
        credentials,
        source,
        // @ts-expect-error a plain object is not a client
        {}
      )
    ).toThrow('createServiceRoleClient');
    const forged = { rpc } as unknown as ServiceRoleSupabaseClient;
    expect(() => createEmailService(credentials, source, forged)).toThrow(
      'createServiceRoleClient'
    );
  });
});

describe('a suppression lookup without the service role', () => {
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
        { rpc } as unknown as SupabaseClient<Database>,
        '11111111-1111-4111-8111-111111111111'
      )
    ).rejects.toThrow('Email suppression lookup unavailable');
    expect(rpc.mock.calls.map(([name]) => name)).toEqual([
      'email_appeal_block_statuses',
    ]);
  });
});
