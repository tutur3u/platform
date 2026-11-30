import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockCreateAdminClient, mockCreateClient } = vi.hoisted(() => ({
  mockCreateAdminClient: vi.fn(),
  mockCreateClient: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mockCreateAdminClient,
  createClient: mockCreateClient,
}));

import { verifyHasSecrets, verifySecret } from '../workspace-helper';
import { readWorkspaceSecretValues } from '../workspace-secrets/read';

const FLAG = { forceAdmin: true, name: 'ENABLE_FEE_LOCK', value: 'true' };

describe('workspace secret checks', () => {
  beforeEach(() => vi.clearAllMocks());

  it('fails closed on an empty workspace id without reading any secrets', async () => {
    for (const wsId of ['', '   ']) {
      await expect(verifySecret({ wsId, ...FLAG })).resolves.toBe(false);
      await expect(verifyHasSecrets(wsId, ['ENABLE_FEE_LOCK'])).resolves.toBe(
        false
      );
    }
    expect(mockCreateAdminClient).not.toHaveBeenCalled();
    expect(mockCreateClient).not.toHaveBeenCalled();
  });

  it('still reads the workspace-scoped secret for a real workspace id', async () => {
    const eq = vi.fn().mockReturnThis();
    const order = vi.fn().mockResolvedValue({
      data: [{ name: 'ENABLE_FEE_LOCK', value: 'true' }],
      error: null,
    });
    mockCreateAdminClient.mockResolvedValue({
      from: vi.fn(() => ({ select: vi.fn(() => ({ eq, order })) })),
    });
    const wsId = '00000000-0000-4000-8000-0000000fe010';
    await expect(verifySecret({ wsId, ...FLAG })).resolves.toBe(true);
    expect(eq).toHaveBeenCalledWith('ws_id', wsId);
  });
});

describe('scoped workspace secret values', () => {
  const workspaceId = '00000000-0000-4000-8000-0000000fe010';
  const names = ['DRIVE_STORAGE_PROVIDER'] as const;

  function mockReader(result: { data: unknown; error: unknown }) {
    const order = vi.fn().mockResolvedValue(result);
    const inFilter = vi.fn(() => ({ order }));
    const eq = vi.fn(() => ({ in: inFilter }));
    const select = vi.fn(() => ({ eq }));
    const from = vi.fn(() => ({ select }));
    return {
      client: { from } as unknown as TypedSupabaseClient,
      from,
      select,
      eq,
      inFilter,
      order,
    };
  }

  it('projects only values for the explicit workspace and names, newest first', async () => {
    const rows = [{ name: names[0], value: 'supabase' }];
    const query = mockReader({ data: rows, error: null });

    await expect(
      readWorkspaceSecretValues(query.client, workspaceId, names)
    ).resolves.toEqual(rows);
    expect(query.from).toHaveBeenCalledWith('workspace_secrets');
    expect(query.select).toHaveBeenCalledWith('name, value');
    expect(query.eq).toHaveBeenCalledWith('ws_id', workspaceId);
    expect(query.inFilter).toHaveBeenCalledWith('name', names);
    expect(query.order).toHaveBeenCalledWith('created_at', {
      ascending: false,
    });
  });

  it('fails closed for an empty scope and propagates a database error', async () => {
    const error = new Error('read failed');
    const query = mockReader({ data: null, error });

    await expect(
      readWorkspaceSecretValues(query.client, ' ', names)
    ).rejects.toThrow();
    await expect(
      readWorkspaceSecretValues(query.client, workspaceId, [])
    ).resolves.toEqual([]);
    expect(query.from).not.toHaveBeenCalled();
    await expect(
      readWorkspaceSecretValues(query.client, workspaceId, names)
    ).rejects.toBe(error);
  });
});
