import { NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  binding: null as null | Record<string, ReturnType<typeof vi.fn>>,
  canManage: true,
  signedIn: true,
  workspaceFound: true,
  isWorkspaceAdmin: true,
  revoker: null as null | Record<string, ReturnType<typeof vi.fn>>,
  rpc: vi.fn(),
  webBinding: undefined as unknown,
}));

vi.mock('server-only', () => ({}));
// The real pin names real workspaces, so the gate runs against a fixture pin
// for the two-workspace cohort below.
vi.mock(
  '@tuturuuu/utils/workspace-secrets/ai-byok-approval',
  async (original) => {
    const { createHash } = await import('node:crypto');
    return {
      ...(await original<
        typeof import('@tuturuuu/utils/workspace-secrets/ai-byok-approval')
      >()),
      AI_BYOK_APPROVAL: {
        cohortSha256: createHash('sha256')
          .update(
            '39120000-0000-4000-8000-0000000000b1,39120000-0000-4000-8000-0000000000b9'
          )
          .digest('hex'),
        cohortSize: 2,
        expiresAt: '2026-12-12T11:00:00Z',
      },
    };
  }
);
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: async () => {},
}));
vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (handler: (...args: unknown[]) => unknown) =>
    (request: unknown, context?: { params?: unknown }) =>
      mocks.signedIn
        ? handler(request, { user: { id: 'user-1' } }, context?.params ?? {})
        : NextResponse.json({ error: 'unauthorized' }, { status: 401 }),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: async () =>
    mocks.workspaceFound
      ? {
          containsPermission: (name: string) =>
            name === 'manage_workspace_secrets' && mocks.canManage,
          isWorkspaceAdmin: mocks.isWorkspaceAdmin,
          wsId: '39120000-0000-4000-8000-0000000000b1',
        }
      : null,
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
  resolveWebAiKeyRevoker: () => mocks.revoker,
  resolveWebAiProviderBroker: () => mocks.webBinding,
}));

import { aiProviderKeysRoute } from './http';

const KEY = 'sk-fixture-0000000000001234';

function request(method: string, body?: unknown) {
  return new NextRequest(
    'https://example.test/api/v1/workspaces/39120000-0000-4000-8000-0000000000b1/ai-provider-keys',
    {
      body: body === undefined ? undefined : JSON.stringify(body),
      method,
    }
  );
}

const actions = {
  list: () => request('GET'),
  revoke: () => request('DELETE'),
  save: () => request('PUT', { apiKey: KEY, provider: 'openai' }),
  settings: () =>
    request('PATCH', {
      enabledGroups: ['meet'],
      allowPlatformFallback: false,
    }),
  test: () => request('POST'),
};

const params = {
  params: { provider: 'openai', wsId: '39120000-0000-4000-8000-0000000000b1' },
};

beforeEach(() => {
  mocks.canManage = true;
  mocks.signedIn = true;
  mocks.workspaceFound = true;
  mocks.isWorkspaceAdmin = true;
  mocks.webBinding = undefined;
  mocks.rpc.mockReset().mockResolvedValue({ data: [], error: null });
  mocks.binding = {
    revokeAiProviderKey: vi.fn(async () => ({ status: 'ok' })),
    saveAiProviderKey: vi.fn(async () => ({
      keyRef: 'ref',
      last4: '1234',
      status: 'ok',
    })),
    testAiProviderKey: vi.fn(async () => ({ latencyMs: 3, status: 'ok' })),
  };
  // Its own spy, so a call through the general binding cannot pass as removal.
  mocks.revoker = {
    revokeAiProviderKey: vi.fn(async () => ({ status: 'ok' })),
  };
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-01T08:00:00Z'));
  vi.stubEnv('AI_BYOK_ENABLED', 'true');
  vi.stubEnv(
    'AI_BYOK_WORKSPACE_ALLOWLIST',
    '39120000-0000-4000-8000-0000000000b1,39120000-0000-4000-8000-0000000000b9'
  );
  vi.stubEnv('AI_BYOK_ALLOWLIST_EXPIRES_AT', '2026-12-07T17:00:00Z');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('ai provider keys route', () => {
  it.each(['disabled', '', '39120000-0000-4000-8000-0000000000b2'])(
    'hides workspace keys and refuses a save outside the rollout cohort',
    async (cohort) => {
      if (cohort === 'disabled') vi.stubEnv('AI_BYOK_ENABLED', 'false');
      else vi.stubEnv('AI_BYOK_WORKSPACE_ALLOWLIST', cohort);
      const response = await aiProviderKeysRoute('list')(
        actions.list(),
        params
      );
      await expect(response.json()).resolves.toEqual({
        available: false,
        keys: [],
        events: [],
        removalAvailable: true,
      });
      expect(
        (await aiProviderKeysRoute('save')(actions.save(), params)).status
      ).toBe(503);
      expect(mocks.rpc).not.toHaveBeenCalled();
      expect(mocks.binding?.saveAiProviderKey).not.toHaveBeenCalled();
    }
  );

  // The grant is unexpired at the mocked clock and every list names this
  // workspace, so only the cohort pin can refuse it.
  it.each([
    [
      'the approved size with another member',
      '39120000-0000-4000-8000-0000000000b1,39120000-0000-4000-8000-0000000000b2',
    ],
    ['one workspace', '39120000-0000-4000-8000-0000000000b1'],
    [
      'three workspaces',
      '39120000-0000-4000-8000-0000000000b1,39120000-0000-4000-8000-0000000000b9,39120000-0000-4000-8000-0000000000b2',
    ],
  ])('refuses an allowlist that holds %s', async (_, allowlist) => {
    vi.stubEnv('AI_BYOK_WORKSPACE_ALLOWLIST', allowlist);
    const list = await aiProviderKeysRoute('list')(actions.list(), params);
    await expect(list.json()).resolves.toEqual({
      available: false,
      events: [],
      keys: [],
      removalAvailable: true,
    });
    for (const action of ['save', 'settings', 'test'] as const) {
      const response = await aiProviderKeysRoute(action)(
        actions[action](),
        params
      );
      expect(response.status).toBe(503);
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.binding?.saveAiProviderKey).not.toHaveBeenCalled();
    expect(mocks.binding?.testAiProviderKey).not.toHaveBeenCalled();
  });

  it('lists provider keys and updates settings through the client RPC receiver', async () => {
    const list = await aiProviderKeysRoute('list')(request('GET'), {
      params: { wsId: '39120000-0000-4000-8000-0000000000b1' },
    });
    expect(list.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith('list_workspace_ai_provider_keys', {
      p_ws_id: '39120000-0000-4000-8000-0000000000b1',
    });

    mocks.rpc.mockResolvedValueOnce({ data: true, error: null });
    const settings = await aiProviderKeysRoute('settings')(
      request('PATCH', {
        enabledGroups: ['meet'],
        allowPlatformFallback: false,
      }),
      {
        params: {
          wsId: '39120000-0000-4000-8000-0000000000b1',
          provider: 'openai',
        },
      }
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
      { params: { wsId: '39120000-0000-4000-8000-0000000000b1' } }
    );
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: 'not_found' });
    expect(mocks.binding?.saveAiProviderKey).not.toHaveBeenCalled();
  });

  it.each(['list', 'save', 'settings', 'test', 'revoke'] as const)(
    'denies %s to a non-admin with manage_workspace_secrets',
    async (action) => {
      mocks.isWorkspaceAdmin = false;
      const response = await aiProviderKeysRoute(action)(
        actions[action](),
        params
      );
      expect(response.status).toBe(404);
      await expect(response.json()).resolves.toEqual({ error: 'not_found' });
      expect(mocks.rpc).not.toHaveBeenCalled();
      for (const method of [
        ...Object.values(mocks.binding ?? {}),
        ...Object.values(mocks.revoker ?? {}),
      ]) {
        expect(method).not.toHaveBeenCalled();
      }
    }
  );

  it.each(['signedIn', 'workspaceFound'] as const)(
    'returns the same 404 when %s is false',
    async (gate) => {
      mocks[gate] = false;
      const response = await aiProviderKeysRoute('list')(
        actions.list(),
        params
      );
      expect(response.status).toBe(404);
      await expect(response.json()).resolves.toEqual({ error: 'not_found' });
      expect(mocks.rpc).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['list', 200],
    ['save', 201],
    ['settings', 200],
    ['test', 200],
    ['revoke', 200],
  ] as const)('allows %s for a workspace admin', async (action, status) => {
    if (action === 'settings')
      mocks.rpc.mockResolvedValueOnce({ data: true, error: null });
    const response = await aiProviderKeysRoute(action)(
      actions[action](),
      params
    );
    expect(response.status).toBe(status);
  });

  it.each(['PGRST202', 'PGRST205', '42P01', '42883'])(
    'returns an unavailable list when the database reports %s',
    async (code) => {
      mocks.rpc.mockResolvedValueOnce({ data: null, error: { code } });
      const response = await aiProviderKeysRoute('list')(
        actions.list(),
        params
      );
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({
        available: false,
        events: [],
        keys: [],
        removalAvailable: true,
      });
    }
  );

  it('returns unavailable when the Worker has no provider-key binding', async () => {
    vi.stubEnv('AI_BYOK_ENABLED', undefined);
    mocks.revoker = null;
    mocks.webBinding = null;
    const list = await aiProviderKeysRoute('list')(actions.list(), params);
    expect(list.status).toBe(200);
    await expect(list.json()).resolves.toEqual({
      available: false,
      events: [],
      keys: [],
      removalAvailable: false,
    });

    for (const action of ['save', 'settings', 'test', 'revoke'] as const) {
      const response = await aiProviderKeysRoute(action)(
        actions[action](),
        params
      );
      expect(response.status).toBe(503);
      await expect(response.json()).resolves.toEqual({
        error: 'byok_unavailable',
      });
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('surfaces a real list database failure alongside an absent RPC', async () => {
    mocks.rpc
      .mockResolvedValueOnce({ data: null, error: { code: 'PGRST202' } })
      .mockResolvedValueOnce({ data: null, error: { code: '57014' } });
    const response = await aiProviderKeysRoute('list')(actions.list(), params);
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      error: 'ai_provider_keys_unavailable',
    });
  });

  it.each([
    ['save', 'saveAiProviderKey'],
    ['test', 'testAiProviderKey'],
    ['revoke', 'revokeAiProviderKey'],
    ['settings', null],
  ] as const)(
    'makes %s retryable during the app-first rollout',
    async (action, workerMethod) => {
      const worker = action === 'revoke' ? mocks.revoker : mocks.binding;
      if (workerMethod)
        worker?.[workerMethod]?.mockResolvedValueOnce({
          status: 'unavailable',
        });
      else
        mocks.rpc.mockResolvedValueOnce({
          data: null,
          error: { code: 'PGRST205' },
        });

      const response = await aiProviderKeysRoute(action)(
        actions[action](),
        params
      );
      expect(response.status).toBe(503);
      expect(response.headers.get('Retry-After')).toBe('30');
      await expect(response.json()).resolves.toEqual({
        error: 'byok_unavailable',
      });
    }
  );

  it('hands the key to the secrets Worker and answers with last4 only', async () => {
    const response = await aiProviderKeysRoute('save')(
      request('PUT', { apiKey: KEY, provider: 'openai' }),
      { params: { wsId: '39120000-0000-4000-8000-0000000000b1' } }
    );
    expect(response.status).toBe(201);
    const text = await response.text();
    expect(text).not.toContain(KEY);
    expect(JSON.parse(text)).toEqual({ last4: '1234' });
    expect(mocks.binding?.saveAiProviderKey).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: 'user-1',
        apiKey: KEY,
        wsId: '39120000-0000-4000-8000-0000000000b1',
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
        { params: { wsId: '39120000-0000-4000-8000-0000000000b1' } }
      );
    expect((await save()).status).toBe(201);
    mocks.binding = configuredBinding;
    mocks.webBinding = null;
    expect((await save()).status).toBe(503);
    expect(configuredBinding?.saveAiProviderKey).toHaveBeenCalledOnce();
  });

  it('names an absent key only to a caller who passed authorization', async () => {
    vi.stubEnv('AI_BYOK_ENABLED', 'false');
    mocks.revoker?.revokeAiProviderKey?.mockResolvedValue({
      status: 'not_found',
    });
    const revoke = () =>
      aiProviderKeysRoute('revoke')(actions.revoke(), params);

    const absent = await revoke();
    expect(absent.status).toBe(404);
    await expect(absent.json()).resolves.toEqual({
      code: 'ai_provider_key_not_stored',
      error: 'not_found',
    });

    for (const gate of [
      'isWorkspaceAdmin',
      'canManage',
      'workspaceFound',
      'signedIn',
    ] as const) {
      mocks[gate] = false;
      const denied = await revoke();
      expect(denied.status).toBe(404);
      await expect(denied.json()).resolves.toEqual({ error: 'not_found' });
      mocks[gate] = true;
    }
  });

  it('refuses everything but removal while BYOK is off', async () => {
    vi.stubEnv('AI_BYOK_ENABLED', 'false');
    // As emitted with both flags off: no general binding, only the revoker.
    mocks.binding = null;
    mocks.webBinding = null;
    for (const action of ['save', 'settings', 'test'] as const) {
      const response = await aiProviderKeysRoute(action)(
        actions[action](),
        params
      );
      expect(response.status).toBe(503);
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
    const revoke = await aiProviderKeysRoute('revoke')(
      actions.revoke(),
      params
    );
    expect(revoke.status).toBe(200);
    await expect(revoke.json()).resolves.toEqual({ ok: true });
    expect(mocks.revoker?.revokeAiProviderKey).toHaveBeenCalledExactlyOnceWith({
      actorKind: 'user',
      actorUserId: 'user-1',
      provider: 'openai',
      wsId: '39120000-0000-4000-8000-0000000000b1',
    });
  });

  it('removes a key through the revoke binding only when both bindings exist', async () => {
    const response = await aiProviderKeysRoute('revoke')(
      actions.revoke(),
      params
    );

    expect(response.status).toBe(200);
    expect(mocks.revoker?.revokeAiProviderKey).toHaveBeenCalledExactlyOnceWith({
      actorKind: 'user',
      actorUserId: 'user-1',
      provider: 'openai',
      wsId: '39120000-0000-4000-8000-0000000000b1',
    });
    expect(mocks.binding?.revokeAiProviderKey).not.toHaveBeenCalled();
  });

  it('refuses removal without the revoke binding and never falls back to the general one', async () => {
    vi.stubEnv('AI_BYOK_ENABLED', 'false');
    mocks.revoker = null;
    mocks.webBinding = mocks.binding;

    const response = await aiProviderKeysRoute('revoke')(
      actions.revoke(),
      params
    );

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      error: 'byok_unavailable',
    });
    expect(mocks.binding?.revokeAiProviderKey).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'lists removal as available only with the revoke binding (%s)',
    async (bound) => {
      vi.stubEnv('AI_BYOK_ENABLED', 'false');
      const revokerRevoke = mocks.revoker?.revokeAiProviderKey;
      if (!bound) mocks.revoker = null;

      const response = await aiProviderKeysRoute('list')(
        actions.list(),
        params
      );

      await expect(response.json()).resolves.toEqual({
        available: false,
        events: [],
        keys: [],
        removalAvailable: bound,
      });
      // Answered without reading or touching any stored key.
      expect(mocks.rpc).not.toHaveBeenCalled();
      expect(mocks.binding?.revokeAiProviderKey).not.toHaveBeenCalled();
      expect(revokerRevoke).not.toHaveBeenCalled();
    }
  );

  it('logs only the action when the secrets Worker call throws', async () => {
    const logs = (['debug', 'error', 'info', 'log', 'warn'] as const).map(
      (level) => vi.spyOn(console, level).mockImplementation(() => {})
    );
    mocks.binding?.saveAiProviderKey?.mockRejectedValueOnce(
      new Error(`rpc failed for ${KEY}`)
    );

    const response = await aiProviderKeysRoute('save')(actions.save(), params);

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      error: 'ai_provider_keys_unavailable',
    });
    expect(logs.flatMap((spy) => spy.mock.calls)).toEqual([
      ['ai-provider-keys: request failed', { action: 'save' }],
    ]);
  });

  it('returns the broker save-admission refusal without scanning audit events', async () => {
    mocks.binding?.saveAiProviderKey?.mockResolvedValueOnce({
      status: 'rate_limited',
    });
    const response = await aiProviderKeysRoute('save')(
      request('PUT', { apiKey: KEY, provider: 'openai' }),
      { params: { wsId: '39120000-0000-4000-8000-0000000000b1' } }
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
      params: { wsId: '39120000-0000-4000-8000-0000000000b1' },
    });
    await expect(response.json()).resolves.toMatchObject({
      available: true,
      removalAvailable: true,
      keys: [{ enabledGroups: ['chat'], last4: '1234', provider: 'openai' }],
    });
  });
});
