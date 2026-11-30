import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  binding: null as null | Record<string, ReturnType<typeof vi.fn>>,
  canManage: true,
  rpc: vi.fn(),
  webBinding: undefined as unknown,
}));

vi.mock('server-only', () => ({}));
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: async () => {},
}));
vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (handler: (...args: unknown[]) => unknown) =>
    (request: unknown, context?: { params?: unknown }) =>
      handler(request, { user: { id: 'user-1' } }, context?.params ?? {}),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: async () => ({
    containsPermission: (name: string) =>
      name === 'manage_workspace_secrets' && mocks.canManage,
    wsId: 'ws-1',
  }),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    rest: { rpc: mocks.rpc },
    rpc(
      this: { rest: { rpc: typeof mocks.rpc } },
      name: string,
      args: unknown
    ) {
      return this.rest.rpc(name, args);
    },
  }),
}));
vi.mock('@tuturuuu/utils/workspace-secrets/runtime', () => ({
  getWorkspaceSecretsBinding: () => mocks.binding,
}));
vi.mock('@/lib/web-identity-abuse-guard', () => ({
  resolveWebAiProviderBroker: () => mocks.webBinding,
}));

import { aiProviderKeysRoute } from './http';

const KEY = 'sk-fixture-0000000000001234';

function request(method: string, body?: unknown) {
  return new NextRequest(
    'https://example.test/api/v1/workspaces/ws-1/ai-provider-keys',
    {
      body: body === undefined ? undefined : JSON.stringify(body),
      method,
    }
  );
}

beforeEach(() => {
  mocks.canManage = true;
  mocks.webBinding = undefined;
  mocks.rpc.mockReset().mockResolvedValue({ data: [], error: null });
  mocks.binding = {
    revokeAiProviderKey: vi.fn(async () => ({ status: 'ok' })),
    saveAiProviderKey: vi.fn(async () => ({
      keyRef: 'ref',
      last4: '1234',
      status: 'ok',
    })),
    testAiProviderKey: vi.fn(),
  };
  process.env.AI_BYOK_ENABLED = 'true';
});

describe('ai provider keys route', () => {
  it('lists provider keys and updates settings through the client RPC receiver', async () => {
    const list = await aiProviderKeysRoute('list')(request('GET'), {
      params: { wsId: 'ws-1' },
    });
    expect(list.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('list_workspace_ai_provider_keys', {
      p_ws_id: 'ws-1',
    });

    mocks.rpc.mockResolvedValueOnce({ data: true, error: null });
    const settings = await aiProviderKeysRoute('settings')(
      request('PATCH', {
        enabledGroups: ['meet'],
        allowPlatformFallback: false,
      }),
      { params: { wsId: 'ws-1', provider: 'openai' } }
    );
    expect(settings.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith(
      'update_workspace_ai_provider_key_settings',
      expect.objectContaining({
        p_provider: 'openai',
        p_enabled_groups: ['meet'],
        p_allow_platform_fallback: false,
      })
    );
  });

  it('refuses members without manage_workspace_secrets', async () => {
    mocks.canManage = false;
    const response = await aiProviderKeysRoute('save')(
      request('PUT', { apiKey: KEY, provider: 'openai' }),
      { params: { wsId: 'ws-1' } }
    );
    expect(response.status).toBe(403);
    expect(mocks.binding?.saveAiProviderKey).not.toHaveBeenCalled();
  });

  it('hands the key to the secrets Worker and answers with last4 only', async () => {
    const response = await aiProviderKeysRoute('save')(
      request('PUT', { apiKey: KEY, provider: 'openai' }),
      { params: { wsId: 'ws-1' } }
    );
    expect(response.status).toBe(201);
    const text = await response.text();
    expect(text).not.toContain(KEY);
    expect(JSON.parse(text)).toEqual({ last4: '1234' });
    expect(mocks.binding?.saveAiProviderKey).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: 'user-1',
        apiKey: KEY,
        wsId: 'ws-1',
      })
    );
  });

  it('reads the Worker binding directly and refuses if the expected binding is absent', async () => {
    const configuredBinding = mocks.binding;
    mocks.binding = null;
    mocks.webBinding = configuredBinding;
    const save = () =>
      aiProviderKeysRoute('save')(
        request('PUT', { apiKey: KEY, provider: 'openai' }),
        { params: { wsId: 'ws-1' } }
      );
    expect((await save()).status).toBe(201);
    mocks.binding = configuredBinding;
    mocks.webBinding = null;
    expect((await save()).status).toBe(503);
    expect(configuredBinding?.saveAiProviderKey).toHaveBeenCalledOnce();
  });

  it('refuses saves while BYOK is off but still allows removal', async () => {
    process.env.AI_BYOK_ENABLED = 'false';
    const save = await aiProviderKeysRoute('save')(
      request('PUT', { apiKey: KEY, provider: 'openai' }),
      { params: { wsId: 'ws-1' } }
    );
    expect(save.status).toBe(503);
    const revoke = await aiProviderKeysRoute('revoke')(request('DELETE'), {
      params: { provider: 'openai', wsId: 'ws-1' },
    });
    expect(revoke.status).toBe(200);
  });

  it('returns the broker save-admission refusal without scanning audit events', async () => {
    mocks.binding?.saveAiProviderKey?.mockResolvedValueOnce({
      status: 'rate_limited',
    });
    const response = await aiProviderKeysRoute('save')(
      request('PUT', { apiKey: KEY, provider: 'openai' }),
      { params: { wsId: 'ws-1' } }
    );
    expect(response.status).toBe(429);
    await expect(response.json()).resolves.toEqual({ error: 'rate_limited' });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('lists metadata with availability', async () => {
    mocks.rpc.mockImplementation(async (name: string) =>
      name === 'list_workspace_ai_provider_keys'
        ? {
            data: [
              {
                allow_platform_fallback: true,
                enabled_groups: ['chat'],
                last4: '1234',
                provider: 'openai',
                status: 'active',
              },
            ],
            error: null,
          }
        : { data: [], error: null }
    );
    const response = await aiProviderKeysRoute('list')(request('GET'), {
      params: { wsId: 'ws-1' },
    });
    await expect(response.json()).resolves.toMatchObject({
      available: true,
      keys: [{ enabledGroups: ['chat'], last4: '1234', provider: 'openai' }],
    });
  });
});
