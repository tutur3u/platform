import { passThrough } from './dispatch';
import {
  AI_BROKER_DISPATCH_HEADER,
  AI_BROKER_HEADERS,
} from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import { describe, expect, it, vi } from 'vitest';
import { brokerFetch, resolveAiProvider } from './broker';
import { providerUrl } from './dispatch';
import * as platformRegistry from '../platform-provider/admin-registry';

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

const WS = '39120000-0000-4000-8000-0000000000b1';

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
      resolveAiProvider({ env }, 'meet', {
        wsId: WS,
        provider: 'google',
        group: 'meet',
      })
    ).resolves.toEqual({
      status: 'ok',
      resolution: { workspace: null, platform: { state: 'unavailable' } },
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
      resolution: { workspace: null, platform: { state: 'unmanaged' } },
    });
    expect(registry).toHaveBeenCalled();
  } finally {
    registry.mockRestore();
  }
});

it('refuses a workspace key before dispatch while workspace key storage is absent', async () => {
  const upstream = vi.fn();
  const response = await brokerFetch(
    { env: {}, upstream },
    'meet',
    new Request(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini:generateContent',
      {
        method: 'POST',
        body: '{}',
        headers: {
          [AI_BROKER_HEADERS.provider]: 'google',
          [AI_BROKER_HEADERS.group]: 'meet',
          [AI_BROKER_HEADERS.keyRef]: 'workspace:fixture',
          [AI_BROKER_HEADERS.source]: 'workspace',
          [AI_BROKER_HEADERS.wsId]: WS,
        },
      }
    )
  );
  expect(response.status).toBe(400);
  expect(response.headers.get(AI_BROKER_DISPATCH_HEADER)).toBe('not_sent');
  expect(upstream).not.toHaveBeenCalled();
});
