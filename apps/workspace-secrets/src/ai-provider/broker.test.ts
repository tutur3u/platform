import { passThrough } from './dispatch';
import {
  AI_BROKER_DISPATCH_HEADER,
  AI_BROKER_HEADERS,
} from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb } from '../db';
import * as platformRegistry from '../platform-provider/admin-registry';
import { brokerFetch, resolveAiProvider } from './broker';
import { providerUrl } from './dispatch';
import {
  saveWorkspaceAiProviderKey,
  testWorkspaceAiProviderKey,
} from './manage';
import {
  env,
  fakeDb,
  KEY,
  payloadRow,
  rolloutTestTime,
  SECRET,
  USER,
  WS,
} from './broker-test-fixtures';

vi.mock(
  '@tuturuuu/utils/workspace-secrets/ai-byok-approval',
  async (original) => ({
    ...(await original<
      typeof import('@tuturuuu/utils/workspace-secrets/ai-byok-approval')
    >()),
    AI_BYOK_APPROVAL: (await import('./broker-test-fixtures'))
      .byokApprovalFixture,
  })
);

beforeEach(() => vi.spyOn(Date, 'now').mockReturnValue(rolloutTestTime));
afterEach(() => vi.restoreAllMocks());

function brokerRequest(
  headers: Record<string, string>,
  url = 'https://api.openai.com/v1/chat/completions'
) {
  return new Request(url, {
    body: '{}',
    headers: {
      authorization: 'Bearer caller-supplied',
      [AI_BROKER_HEADERS.provider]: 'openai',
      [AI_BROKER_HEADERS.actor]: USER,
      [AI_BROKER_HEADERS.feature]: 'chat',
      [AI_BROKER_HEADERS.group]: 'chat',
      [AI_BROKER_HEADERS.source]: 'workspace',
      [AI_BROKER_HEADERS.keyRef]: `${SECRET}:2`,
      [AI_BROKER_HEADERS.wsId]: WS,
      ...headers,
    },
    method: 'POST',
  });
}

describe('providerUrl', () => {
  it('admits only inference endpoints on the fixed origin', () => {
    expect(
      providerUrl('openai', 'https://api.openai.com/v1/responses')
    ).not.toBeNull();
    expect(
      providerUrl(
        'google',
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-x:streamGenerateContent?alt=sse'
      )
    ).not.toBeNull();
    expect(
      providerUrl('anthropic', 'https://api.anthropic.com/v1/messages')
    ).not.toBeNull();
    expect(
      providerUrl('openai', 'https://evil.example/v1/responses')
    ).toBeNull();
    expect(
      providerUrl('openai', 'https://api.openai.com/v1/files/file-1/content')
    ).toBeNull();
    expect(
      providerUrl('openai', 'https://api.openai.com/v1/batches')
    ).toBeNull();
    expect(
      providerUrl('openai', 'https://api.openai.com/v1/responses', 'DELETE')
    ).toBeNull();
    expect(
      providerUrl(
        'google',
        'https://generativelanguage.googleapis.com/v1beta/files'
      )
    ).toBeNull();
    // Dot segments are normalized before matching, so they cannot escape.
    expect(
      providerUrl('openai', 'https://api.openai.com/v1/responses/../files')
    ).toBeNull();
    expect(
      providerUrl(
        'google',
        'https://generativelanguage.googleapis.com/v1beta/models/m:generateContent?key=x'
      )
    ).toBeNull();
  });
});

describe('brokerFetch', () => {
  it('adds the workspace key, drops caller credentials and routing headers', async () => {
    const row = await payloadRow();
    const { calls, db } = fakeDb({
      get_workspace_ai_provider_key_payload: () => [row],
    });
    const upstream = vi.fn(async (request: Request) => {
      expect(request.headers.get('authorization')).toBe(`Bearer ${KEY}`);
      expect(request.headers.get(AI_BROKER_HEADERS.wsId)).toBeNull();
      expect(request.headers.get(AI_BROKER_HEADERS.actor)).toBeNull();
      expect(request.headers.get(AI_BROKER_DISPATCH_HEADER)).toBeNull();
      expect(request.redirect).toBe('manual');
      return new Response('{"ok":true}', {
        headers: { [AI_BROKER_DISPATCH_HEADER]: 'uncertain' },
      });
    });
    const response = await brokerFetch(
      { db, env, upstream: upstream as never },
      'web',
      brokerRequest({ [AI_BROKER_DISPATCH_HEADER]: 'not_sent' })
    );
    expect(response.status).toBe(200);
    expect(response.headers.has(AI_BROKER_DISPATCH_HEADER)).toBe(false);
    expect(upstream).toHaveBeenCalledOnce();
    expect(calls.at(-1)).toMatchObject({
      name: 'admit_workspace_ai_provider_key_use',
      args: {
        p_ws_id: WS,
        p_secret_id: SECRET,
        p_value_rev: 2,
        p_actor_user_id: USER,
        p_feature: 'chat',
      },
    });
    expect(JSON.stringify(calls)).not.toContain(KEY);
  });

  it.each([
    ['key_changed', 409],
    ['rate_limited', 429],
  ])(
    'stops before provider dispatch when use admission returns %s',
    async (result, status) => {
      const row = await payloadRow();
      const { db } = fakeDb({
        get_workspace_ai_provider_key_payload: () => [row],
        admit_workspace_ai_provider_key_use: () => result,
      });
      const upstream = vi.fn();
      const response = await brokerFetch(
        { db, env, upstream },
        'web',
        brokerRequest({})
      );
      expect(response.status).toBe(status);
      expect(response.headers.get(AI_BROKER_DISPATCH_HEADER)).toBe('not_sent');
      expect(upstream).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['transport after send', 'uncertain'],
    ['credential lookup before send', 'not_sent'],
  ] as const)(
    'marks a failed %s without exposing upstream details',
    async (stage, dispatch) => {
      const row = await payloadRow();
      const error = new Error('synthetic upstream diagnostic');
      const { db } = fakeDb({
        get_workspace_ai_provider_key_payload: () => {
          if (stage === 'credential lookup before send') throw error;
          return [row];
        },
      });
      const upstream = vi.fn().mockRejectedValue(error);
      const log = vi
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);
      try {
        const response = await brokerFetch(
          { db, env, upstream },
          'web',
          brokerRequest({})
        );
        expect(response.status).toBe(502);
        expect(response.headers.get(AI_BROKER_DISPATCH_HEADER)).toBe(dispatch);
        expect(await response.json()).toEqual({
          code: 'provider_unavailable',
          dispatch,
        });
        expect(upstream).toHaveBeenCalledTimes(
          dispatch === 'uncertain' ? 1 : 0
        );
        expect(log).toHaveBeenCalledExactlyOnceWith(
          'ai_provider_dispatch_failed',
          { dispatch }
        );
      } finally {
        log.mockRestore();
      }
    }
  );

  it('refuses a replaced key instead of serving the new one', async () => {
    const row = await payloadRow();
    const { db } = fakeDb({
      get_workspace_ai_provider_key_payload: () => [{ ...row, value_rev: 3 }],
    });
    const upstream = vi.fn();
    const response = await brokerFetch(
      { db, env, upstream: upstream as never },
      'web',
      brokerRequest({})
    );
    expect(response.status).toBe(409);
    expect(response.headers.get(AI_BROKER_DISPATCH_HEADER)).toBe('not_sent');
    expect(upstream).not.toHaveBeenCalled();
  });

  it('refuses a group the key is not enabled for and a caller outside its allowlist', async () => {
    const row = await payloadRow('active', ['meet']);
    const { db } = fakeDb({
      get_workspace_ai_provider_key_payload: () => [row],
    });
    const upstream = vi.fn();
    expect(
      (
        await brokerFetch(
          { db, env, upstream: upstream as never },
          'web',
          brokerRequest({})
        )
      ).status
    ).toBe(409);
    expect(
      (
        await brokerFetch(
          { db, env, upstream: upstream as never },
          'storage',
          brokerRequest({})
        )
      ).status
    ).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each(['success', 'rejected'] as const)(
    'deduplicates concurrent 403 probes by key revision (%s)',
    async (verdict) => {
      const row = await payloadRow();
      let admitted = false;
      const { calls, db } = fakeDb({
        begin_workspace_ai_provider_key_test: () => {
          if (admitted) return false;
          admitted = true;
          return true;
        },
        get_workspace_ai_provider_key_payload: () => [row],
        set_workspace_ai_provider_key_status: () => null,
      });
      const verify = vi.fn(async () => verdict);
      const upstream = vi.fn(async () => new Response('{}', { status: 403 }));
      const request = () =>
        brokerFetch(
          { db, env, upstream: upstream as never, verify },
          'web',
          brokerRequest({})
        );
      const responses = await Promise.all([request(), request()]);
      expect(responses.map((response) => response.status)).toEqual([403, 403]);
      expect(verify).toHaveBeenCalledOnce();
      expect(
        calls.filter(
          ({ name }) => name === 'begin_workspace_ai_provider_key_test'
        )
      ).toEqual(
        Array.from({ length: 2 }, () => ({
          name: 'begin_workspace_ai_provider_key_test',
          args: {
            p_actor_user_id: null,
            p_expected_rev: 2,
            p_expected_secret_id: SECRET,
            p_provider: 'openai',
            p_ws_id: WS,
          },
        }))
      );
      expect(
        calls.filter(
          ({ name }) => name === 'set_workspace_ai_provider_key_status'
        )
      ).toHaveLength(verdict === 'rejected' ? 1 : 0);
    }
  );

  it('marks the workspace key invalid when the provider refuses it', async () => {
    const row = await payloadRow();
    const { calls, db } = fakeDb({
      get_workspace_ai_provider_key_payload: () => [row],
      set_workspace_ai_provider_key_status: () => null,
    });
    const upstream = vi.fn(async () => new Response('{}', { status: 401 }));
    const response = await brokerFetch(
      { db, env, upstream: upstream as never },
      'web',
      brokerRequest({})
    );
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({
      code: 'provider_auth_failed',
      dispatch: 'rejected_no_charge',
    });
    expect(response.headers.get(AI_BROKER_DISPATCH_HEADER)).toBe(
      'rejected_no_charge'
    );
    expect(calls.at(-1)).toMatchObject({
      args: { p_error_class: 'auth', p_status: 'invalid', p_value_rev: 2 },
      name: 'set_workspace_ai_provider_key_status',
    });
  });

  it('serves no workspace key while BYOK is off', async () => {
    const { db } = fakeDb({});
    const upstream = vi.fn();
    const response = await brokerFetch(
      {
        db,
        env: { ...env, AI_BYOK_ENABLED: 'false' },
        upstream: upstream as never,
      },
      'web',
      brokerRequest({})
    );
    expect(response.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('refuses platform dispatch without a runtime registry', async () => {
    const { db } = fakeDb({});
    const response = await brokerFetch(
      { db, env },
      'web',
      brokerRequest({
        [AI_BROKER_HEADERS.source]: 'platform',
        [AI_BROKER_HEADERS.keyRef]: 'platform:1',
      })
    );
    expect(response.status).toBe(409);
  });
});

describe('resolveAiProvider', () => {
  it.each(['PGRST202', '42P01', '42883'])(
    'resolves without workspace credentials when their schema is absent (%s)',
    async (code) => {
      const db = createDb(
        {
          SUPABASE_URL: 'https://fixture.test',
          SUPABASE_SECRET_KEY: 'fixture',
        },
        async () =>
          Response.json({ code, message: 'synthetic body' }, { status: 404 })
      );
      await expect(
        resolveAiProvider({ db, env }, 'meet', {
          group: 'meet',
          provider: 'google',
          wsId: WS,
          workspaceKeys: true,
        })
      ).resolves.toEqual({
        status: 'ok',
        resolution: { platform: { state: 'unavailable' }, workspace: null },
      });
    }
  );
  it('reports the workspace key only for enabled groups, and reports missing platform setup', async () => {
    const meta = {
      allow_platform_fallback: false,
      enabled_groups: ['chat'],
      secret_id: SECRET,
      status: 'active',
      value_rev: 2,
    };
    const { db } = fakeDb({ get_workspace_ai_provider_key: () => [meta] });
    const deps = { db, env };
    await expect(
      resolveAiProvider(deps, 'web', {
        group: 'chat',
        provider: 'openai',
        wsId: WS,
        workspaceKeys: true,
      })
    ).resolves.toEqual({
      resolution: {
        platform: { state: 'unavailable' },
        workspace: {
          allowPlatformFallback: false,
          keyRef: `${SECRET}:2`,
          status: 'active',
        },
      },
      status: 'ok',
    });
    await expect(
      resolveAiProvider(deps, 'web', {
        group: 'meet',
        provider: 'openai',
        wsId: WS,
        workspaceKeys: true,
      })
    ).resolves.toMatchObject({ resolution: { workspace: null } });
    await expect(
      resolveAiProvider(deps, 'meet', {
        group: 'chat',
        provider: 'openai',
        wsId: WS,
        workspaceKeys: true,
      })
    ).resolves.toEqual({ status: 'forbidden' });
  });
});

describe('saveWorkspaceAiProviderKey', () => {
  const input = {
    actorUserId: USER,
    apiKey: KEY,
    provider: 'openai' as const,
    requestId: '39120000-0000-4000-8000-0000000000e1',
    wsId: WS,
  };

  it('stores nothing when the provider rejects the key', async () => {
    const { calls, db } = fakeDb({
      begin_workspace_ai_provider_key_save: () => true,
      get_workspace_secret_credential: () => [],
    });
    const result = await saveWorkspaceAiProviderKey(
      { db, env, verify: async () => 'rejected' },
      input
    );
    expect(result).toEqual({ errorClass: 'auth', status: 'key_rejected' });
    expect(calls.map(({ name }) => name)).toEqual([
      'begin_workspace_ai_provider_key_save',
      'get_workspace_secret_credential',
    ]);
  });

  it('spends admission before validation and makes no provider call when it is denied', async () => {
    const verify = vi.fn(async () => 'rejected' as const);
    let quota = 1;
    const { calls, db } = fakeDb({
      begin_workspace_ai_provider_key_save: () => quota-- > 0,
      get_workspace_secret_credential: () => [],
    });
    await expect(
      saveWorkspaceAiProviderKey({ db, env, verify }, input)
    ).resolves.toMatchObject({ status: 'key_rejected' });
    await expect(
      saveWorkspaceAiProviderKey(
        { db, env, verify },
        {
          ...input,
          requestId: '39120000-0000-4000-8000-0000000000e3',
        }
      )
    ).resolves.toEqual({ status: 'rate_limited' });
    expect(verify).toHaveBeenCalledOnce();
    expect(calls.map(({ name }) => name)).toEqual([
      'begin_workspace_ai_provider_key_save',
      'get_workspace_secret_credential',
      'begin_workspace_ai_provider_key_save',
    ]);
  });

  it('seals, writes and records a validated key, returning only last4', async () => {
    const { calls, db } = fakeDb({
      begin_workspace_ai_provider_key_save: () => true,
      get_workspace_secret_credential: () => [],
      put_workspace_ai_provider_key: (args) => [
        { secret_id: args.p_secret_id, status: 'ok', value_rev: 0 },
      ],
    });
    const result = await saveWorkspaceAiProviderKey(
      { db, env, verify: async () => 'success' },
      input
    );
    expect(result).toMatchObject({ last4: '0001', status: 'ok' });
    expect(JSON.stringify(result)).not.toContain(KEY);
    expect(calls.map(({ name }) => name)).toEqual([
      'begin_workspace_ai_provider_key_save',
      'get_workspace_secret_credential',
      'put_workspace_ai_provider_key',
    ]);
    expect(JSON.stringify(calls)).not.toContain(KEY);
    expect(calls.at(-1)).toMatchObject({
      args: {
        p_expected_rev: null,
        p_actor_user_id: USER,
        p_provider: 'openai',
      },
      name: 'put_workspace_ai_provider_key',
    });
  });

  it('fences overlapping saves at the revision read before provider validation', async () => {
    let revision = 2;
    const { calls, db } = fakeDb({
      begin_workspace_ai_provider_key_save: () => true,
      get_workspace_secret_credential: () => [
        { secret_id: SECRET, value_rev: revision },
      ],
      put_workspace_ai_provider_key: (args) => {
        if (args.p_expected_rev !== revision) {
          return [
            { secret_id: SECRET, status: 'conflict', value_rev: revision },
          ];
        }
        revision += 1;
        return [{ secret_id: SECRET, status: 'ok', value_rev: revision }];
      },
    });
    let startValidation!: () => void;
    const validationStarted = new Promise<void>((resolve) => {
      startValidation = resolve;
    });
    let finishValidation!: (value: 'success') => void;
    const validationFinished = new Promise<'success'>((resolve) => {
      finishValidation = resolve;
    });
    const slow = saveWorkspaceAiProviderKey(
      {
        db,
        env,
        verify: () => {
          startValidation();
          return validationFinished;
        },
      },
      input
    );
    await validationStarted;
    try {
      await expect(
        saveWorkspaceAiProviderKey(
          { db, env, verify: async () => 'success' },
          { ...input, requestId: '39120000-0000-4000-8000-0000000000e2' }
        )
      ).resolves.toMatchObject({ status: 'ok' });
    } finally {
      finishValidation('success');
    }
    await expect(slow).resolves.toEqual({ status: 'unavailable' });
    expect(
      calls
        .filter(({ name }) => name === 'put_workspace_ai_provider_key')
        .map(({ args }) => args.p_expected_rev)
    ).toEqual([2, 2]);
    expect(revision).toBe(3);
  });
});

it.each([
  [400, 'provider_request_rejected', 'rejected_no_charge'],
  [401, 'provider_auth_failed', 'rejected_no_charge'],
  [403, 'provider_auth_failed', 'rejected_no_charge'],
  [404, 'provider_request_rejected', 'uncertain'],
  [409, 'provider_request_rejected', 'uncertain'],
  [429, 'provider_rate_limited', 'uncertain'],
  [503, 'provider_unavailable', 'uncertain'],
] as const)(
  'returns a broker-owned error envelope for upstream %i',
  async (status, code, dispatch) => {
    const result = passThrough(
      new Response('sensitive upstream diagnostic', {
        status,
        headers: {
          'x-provider-diagnostic': 'sensitive',
          'retry-after': '900',
          [AI_BROKER_DISPATCH_HEADER]:
            status === 429 ? 'rejected_no_charge' : 'not_sent',
        },
      })
    );
    expect(result.status).toBe(status);
    expect(await result.json()).toEqual({ code, dispatch });
    const dispatchHeader = result.headers.get(AI_BROKER_DISPATCH_HEADER);
    expect(dispatchHeader).toBe(dispatch);
    if (status === 429) expect(dispatchHeader).not.toBe('rejected_no_charge');
    expect(result.headers.has('x-provider-diagnostic')).toBe(false);
    expect(result.headers.get('retry-after')).toBe(
      status === 429 || status === 503 ? '120' : null
    );
  }
);

it('does not launch a key probe when the database already admitted its revision', async () => {
  const verify = vi.fn();
  const { calls, db } = fakeDb({
    get_workspace_ai_provider_key: () => [
      {
        secret_id: SECRET,
        value_rev: 2,
        enabled_groups: ['chat'],
        status: 'active',
      },
    ],
    begin_workspace_ai_provider_key_test: () => false,
  });
  await expect(
    testWorkspaceAiProviderKey(
      { db, env, verify },
      { actorUserId: USER, wsId: WS, provider: 'openai' }
    )
  ).resolves.toEqual({ status: 'rate_limited' });
  expect(verify).not.toHaveBeenCalled();
  expect(calls.at(-1)).toMatchObject({
    name: 'begin_workspace_ai_provider_key_test',
    args: { p_expected_rev: 2, p_ws_id: WS, p_provider: 'openai' },
  });
});

it.each([
  {},
  { PLATFORM_PROVIDER_ENVIRONMENT: 'production' },
  { PLATFORM_PROVIDER_RUNTIME_DB: { connectionString: 'fixture' } },
  {
    PLATFORM_PROVIDER_RUNTIME_DB: { connectionString: 'fixture' },
    PLATFORM_PROVIDER_ENVIRONMENT: 'unknown',
  },
])(
  'refuses resolution when the registry configuration is missing or invalid',
  async (env) => {
    await expect(
      resolveAiProvider({ db: fakeDb({}).db, env }, 'meet', {
        wsId: WS,
        provider: 'google',
        group: 'meet',
      })
    ).resolves.toEqual({
      status: 'ok',
      resolution: { platform: { state: 'unavailable' } },
    });
  }
);

it('reports unmanaged only when the configured registry confirms it', async () => {
  const registry = vi
    .spyOn(platformRegistry, 'withRegistry')
    .mockResolvedValue({
      state: 'unmigrated',
      epoch: '1',
    });
  try {
    await expect(
      resolveAiProvider(
        {
          db: fakeDb({}).db,
          env: {
            PLATFORM_PROVIDER_ENVIRONMENT: 'production',
            PLATFORM_PROVIDER_RUNTIME_DB: { connectionString: 'fixture' },
          },
        },
        'meet',
        { wsId: WS, provider: 'google', group: 'meet' }
      )
    ).resolves.toEqual({
      status: 'ok',
      resolution: { platform: { state: 'unmanaged' } },
    });
    expect(registry).toHaveBeenCalled();
  } finally {
    registry.mockRestore();
  }
});
