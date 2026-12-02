import {
  AI_BROKER_HEADERS,
  AI_BROKER_REFUSAL_HEADER,
  type AiProviderBrokerBinding,
  type AiProviderResolution,
  type AiProviderFetchInit,
} from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AiFallbackExhaustedError,
  classifyAiProviderFailure,
  runWithAiFallback,
} from './fallback';
import {
  type AiCredentialResult,
  type AiProviderBrokerPolicy,
  invalidateAiCredentialCache,
  createBrokeredFetch,
  resolveAiCredential,
} from './resolve';

const WS = '39120000-0000-4000-8000-0000000000b1';

function broker(resolution: AiProviderResolution | null) {
  const fetch = vi.fn(async (request: Request) => {
    return new Response(
      JSON.stringify({
        group: request.headers.get(AI_BROKER_HEADERS.group),
        keyRef: request.headers.get(AI_BROKER_HEADERS.keyRef),
        source: request.headers.get(AI_BROKER_HEADERS.source),
        url: request.url,
      })
    );
  });
  const binding: AiProviderBrokerBinding = {
    fetch,
    resolveAiProvider: vi.fn(async () =>
      resolution
        ? { resolution, status: 'ok' as const }
        : { status: 'unavailable' as const }
    ),
  };
  return { binding, fetch };
}

afterEach(() => {
  invalidateAiCredentialCache();
  vi.useRealTimers();
});

it('uses the fenced RPC for Meet and refuses a broker without it', async () => {
  const { binding, fetch } = broker(null);
  const routed = createBrokeredFetch(binding, {
    feature: 'meet_private_chat',
    group: 'meet',
    keyRef: 'platform:1',
    provider: 'google',
    source: 'platform',
    wsId: WS,
  });
  const check = vi.fn(async () => true);
  const options: AiProviderFetchInit = {
    method: 'POST',
    body: '{}',
    providerSendFence: { deadline: Date.now() + 10_000, check },
  };
  const url =
    'https://generativelanguage.googleapis.com/v1beta/models/x:generateContent';
  await expect(routed(url, options)).rejects.toThrow('send fence unavailable');
  expect(fetch).not.toHaveBeenCalled();

  binding.fetchWithMeetFence = vi.fn(async (_request, fence) => {
    expect(await fence.check()).toBe(true);
    return new Response('{}');
  });
  await expect(routed(url, options)).resolves.toBeInstanceOf(Response);
  expect(binding.fetchWithMeetFence).toHaveBeenCalledOnce();
  expect(check).toHaveBeenCalledOnce();
  expect(fetch).not.toHaveBeenCalled();
});

describe('resolveAiCredential', () => {
  const request = {
    feature: 'meet_room_chat',
    payerWsId: WS,
    provider: 'google',
  } as const;

  it('uses the environment key without a broker, and refuses without one', async () => {
    await expect(
      resolveAiCredential(request, 'legacy-env', {
        broker: null,
        environmentKey: () => 'env-fixture',
      })
    ).resolves.toMatchObject({
      billing: 'credits',
      ok: true,
      source: 'environment',
    });
    await expect(
      resolveAiCredential(request, 'legacy-env', {
        broker: null,
        environmentKey: () => undefined,
      })
    ).resolves.toEqual({
      ok: false,
      refusal: {
        code: 'provider_not_configured',
        fix: 'contact_admin',
        provider: 'google',
      },
    });
  });

  it('resolves the managed platform key and dispatches through the broker', async () => {
    const { binding, fetch } = broker({
      platform: { keyRef: 'platform:4', state: 'active' },
    });
    const result = await resolveAiCredential(request, 'legacy-env', {
      broker: binding,
      environmentKey: () => 'env',
    });
    expect(result).toMatchObject({
      billing: 'credits',
      keyRef: 'platform:4',
      ok: true,
      source: 'platform',
    });
    if (!result.ok) throw new Error('unreachable');
    expect(result.providerOptions.apiKey).not.toBe('env');
    const response = await result.providerOptions.fetch!(
      'https://generativelanguage.googleapis.com/v1beta/models/m:generateContent',
      { body: '{}', method: 'POST' }
    );
    await expect(response.json()).resolves.toEqual({
      group: 'meet',
      keyRef: 'platform:4',
      source: 'platform',
      url: 'https://generativelanguage.googleapis.com/v1beta/models/m:generateContent',
    });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('keeps the environment key for an unmanaged provider and refuses when its environment key is missing', async () => {
    const unmanaged = broker({
      platform: { state: 'unmanaged' },
    });
    await expect(
      resolveAiCredential(request, 'legacy-env', {
        broker: unmanaged.binding,
        environmentKey: () => 'env',
      })
    ).resolves.toMatchObject({ ok: true, source: 'environment' });
    invalidateAiCredentialCache();
    await expect(
      resolveAiCredential(request, 'legacy-env', {
        broker: unmanaged.binding,
        environmentKey: () => undefined,
      })
    ).resolves.toMatchObject({
      refusal: { code: 'provider_not_configured', fix: 'contact_admin' },
    });
    invalidateAiCredentialCache();
    const down = broker({
      platform: { state: 'unavailable' },
    });
    await expect(
      resolveAiCredential(request, 'legacy-env', { broker: down.binding })
    ).resolves.toMatchObject({
      refusal: { code: 'provider_unavailable', fix: 'retry' },
    });
  });

  it('requires a managed broker for platform-only calls under the required policy', async () => {
    const environmentKey = vi.fn(() => 'env');
    for (const binding of [
      null,
      broker(null).binding,
      broker({ platform: { state: 'unmanaged' } }).binding,
      broker({
        platform: { state: 'unavailable' },
      }).binding,
    ]) {
      await expect(
        resolveAiCredential(request, 'required', {
          broker: binding,
          environmentKey,
        })
      ).resolves.toMatchObject({
        ok: false,
        refusal: { code: 'provider_not_configured' },
      });
    }
    expect(environmentKey).not.toHaveBeenCalled();
  });

  it.each([undefined, 'automatic', 3])(
    'refuses omitted, invalid or mistyped runtime policies (%j)',
    async (invalidPolicy) => {
      const { binding } = broker({ platform: { state: 'unmanaged' } });
      const environmentKey = vi.fn(() => 'env');
      await expect(
        resolveAiCredential(
          request,
          invalidPolicy as unknown as AiProviderBrokerPolicy,
          { broker: binding, environmentKey }
        )
      ).resolves.toMatchObject({
        ok: false,
        refusal: { code: 'provider_not_configured' },
      });
      expect(binding.resolveAiProvider).not.toHaveBeenCalled();
      expect(environmentKey).not.toHaveBeenCalled();
    }
  );

  it('requires fresh unmanaged confirmation on every bound legacy environment resolution', async () => {
    const { binding } = broker({ platform: { state: 'unmanaged' } });
    const deps = {
      broker: binding,
      environmentKey: () => 'env',
      now: () => 1,
    };
    await expect(
      resolveAiCredential(request, 'legacy-env', deps)
    ).resolves.toMatchObject({ ok: true, source: 'environment' });
    vi.mocked(binding.resolveAiProvider).mockRejectedValueOnce(
      new Error('broker unavailable')
    );
    await expect(
      resolveAiCredential(request, 'legacy-env', deps)
    ).resolves.toMatchObject({
      ok: false,
      refusal: { code: 'provider_unavailable', fix: 'retry' },
    });
    expect(binding.resolveAiProvider).toHaveBeenCalledTimes(2);
  });

  it.each(['required', 'legacy-env'] as const)(
    'refuses workspace-key requests with an absent, unmanaged or failing broker (%s)',
    async (policy) => {
      const unmanaged = broker({
        platform: { state: 'unmanaged' },
        workspace: {
          allowPlatformFallback: true,
          keyRef: 'fixture:2',
          status: 'active',
        },
      });
      const failing = broker(null);
      vi.mocked(failing.binding.resolveAiProvider).mockRejectedValueOnce(
        new Error('broker unavailable')
      );
      const input = { ...request, workspaceKeys: true };
      const environmentKey = vi.fn(() => 'env');
      for (const binding of [null, unmanaged.binding]) {
        await expect(
          resolveAiCredential(input, policy, {
            broker: binding,
            environmentKey,
          })
        ).resolves.toEqual({
          ok: false,
          refusal: {
            code: 'provider_not_configured',
            fix: 'contact_admin',
            provider: 'google',
          },
        });
      }
      await expect(
        resolveAiCredential(input, policy, {
          broker: failing.binding,
          environmentKey,
        })
      ).resolves.toMatchObject({
        ok: false,
        refusal: {
          code:
            policy === 'required'
              ? 'provider_not_configured'
              : 'provider_unavailable',
        },
      });
      expect(environmentKey).not.toHaveBeenCalled();
      expect(unmanaged.fetch).not.toHaveBeenCalled();
      expect(failing.fetch).not.toHaveBeenCalled();
    }
  );

  it('opts into workspace billing without changing the platform credit path', async () => {
    const { binding, fetch } = broker({
      platform: { keyRef: 'platform:4', state: 'active' },
      workspace: {
        allowPlatformFallback: true,
        keyRef: 'fixture:2',
        status: 'active',
      },
    });
    const feature = 'chat' as const;
    const deps = { broker: binding };
    await expect(
      resolveAiCredential({ ...request, feature }, 'required', deps)
    ).resolves.toMatchObject({ billing: 'credits', source: 'platform' });
    const run = await runWithAiFallback(
      [{ provider: 'google', modelId: 'google/gemini' }],
      {
        brokerPolicy: 'required',
        feature,
        payerWsId: WS,
        workspaceKeys: true,
        outputStarted: () => false,
        resolve: (input) => resolveAiCredential(input, 'required', deps),
        log: () => {},
      },
      async ({ credential }) => {
        await credential.providerOptions.fetch?.(
          'https://generativelanguage.googleapis.com/v1beta/models/m:generateContent',
          { body: '{}', method: 'POST' }
        );
        return 'answer';
      }
    );
    expect(run).toMatchObject({
      result: 'answer',
      used: { billing: 'byok', source: 'workspace', keyRef: 'fixture:2' },
    });
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[0]?.[0].headers.get(AI_BROKER_HEADERS.source)).toBe(
      'workspace'
    );
    expect(fetch.mock.calls[0]?.[0].headers.get(AI_BROKER_HEADERS.wsId)).toBe(
      WS
    );
    expect(binding.resolveAiProvider).toHaveBeenCalledTimes(2);
  });

  it('keeps strict resolution closed with BYOK opted in when the registry is unavailable', async () => {
    const { binding } = broker({
      platform: { state: 'unavailable' },
      workspace: {
        allowPlatformFallback: true,
        keyRef: 'fixture:2',
        status: 'active',
      },
    });
    await expect(
      resolveAiCredential({ ...request, workspaceKeys: true }, 'required', {
        broker: binding,
        environmentKey: () => 'env',
      })
    ).resolves.toMatchObject({
      ok: false,
      refusal: { code: 'provider_not_configured' },
    });
  });

  it.each([true, false])(
    'honors the workspace platform-fallback setting when its key is invalid (%s)',
    async (allowPlatformFallback) => {
      const { binding } = broker({
        platform: { keyRef: 'platform:4', state: 'active' },
        workspace: {
          allowPlatformFallback,
          keyRef: 'fixture:2',
          status: 'invalid',
        },
      });
      const result = await resolveAiCredential(
        { ...request, workspaceKeys: true },
        'required',
        { broker: binding }
      );
      if (allowPlatformFallback) {
        expect(result).toMatchObject({
          ok: true,
          source: 'platform',
          billing: 'credits',
          workspaceKeyIssue: { code: 'provider_key_invalid' },
        });
      } else {
        expect(result).toMatchObject({
          ok: false,
          refusal: { code: 'provider_key_invalid' },
        });
      }
    }
  );

  it('refuses an unresponsive broker without checking the environment', async () => {
    vi.useFakeTimers();
    const { binding } = broker(null);
    vi.mocked(binding.resolveAiProvider).mockImplementation(
      () => new Promise(() => {})
    );
    const environmentKey = vi.fn(() => 'env');
    const pending = resolveAiCredential(request, 'required', {
      broker: binding,
      environmentKey,
    });
    const refusal = expect(pending).resolves.toMatchObject({
      ok: false,
      refusal: { code: 'provider_not_configured' },
    });
    await vi.advanceTimersByTimeAsync(5_000);
    await refusal;
    expect(environmentKey).not.toHaveBeenCalled();
  });

  it('aborts a broker fetch that stalls before returning response headers', async () => {
    vi.useFakeTimers();
    const { binding, fetch } = broker({
      platform: { keyRef: 'platform:1', state: 'active' },
    });
    fetch.mockImplementation(() => new Promise(() => {}));
    const result = await resolveAiCredential(request, 'required', {
      broker: binding,
    });
    if (!result.ok || !result.providerOptions.fetch)
      throw new Error('missing brokered fetch');
    const pending = result.providerOptions.fetch(
      'https://generativelanguage.googleapis.com/v1beta/models'
    );
    const timeout = expect(pending).rejects.toMatchObject({
      name: 'TimeoutError',
    });
    await vi.advanceTimersByTimeAsync(45_000);
    await timeout;
    expect(fetch.mock.calls[0]?.[0].signal.aborted).toBe(true);
  });

  it.each([
    { platform: { state: 'active', keyRef: '' } },
    {
      platform: { state: 'active', keyRef: 'platform:1' },
      workspace: { keyRef: 42, status: 'active', allowPlatformFallback: true },
    },
  ])(
    'refuses malformed active resolutions and does not cache them',
    async (resolution) => {
      const { binding } = broker({
        platform: { keyRef: 'platform:1', state: 'active' },
      });
      vi.mocked(binding.resolveAiProvider).mockResolvedValueOnce({
        status: 'ok',
        resolution: resolution as AiProviderResolution,
      });
      const optedIn = { ...request, workspaceKeys: true };
      const deps = { broker: binding };
      await expect(
        resolveAiCredential(optedIn, 'required', deps)
      ).resolves.toMatchObject({
        ok: false,
        refusal: { code: 'provider_not_configured' },
      });
      await expect(
        resolveAiCredential(optedIn, 'required', deps)
      ).resolves.toMatchObject({
        ok: true,
        source: 'platform',
      });
      expect(binding.resolveAiProvider).toHaveBeenCalledTimes(2);
    }
  );

  it('caches resolutions briefly per workspace, provider and group', async () => {
    const { binding } = broker({
      platform: { keyRef: 'platform:1', state: 'active' },
    });
    let now = 0;
    const deps = { broker: binding, now: () => now };
    await resolveAiCredential(request, 'legacy-env', deps);
    await resolveAiCredential(request, 'legacy-env', deps);
    expect(binding.resolveAiProvider).toHaveBeenCalledOnce();
    await resolveAiCredential(
      { ...request, feature: 'chat' },
      'legacy-env',
      deps
    );
    expect(binding.resolveAiProvider).toHaveBeenCalledTimes(2);
    now = 5_000;
    await resolveAiCredential(request, 'legacy-env', deps);
    expect(binding.resolveAiProvider).toHaveBeenCalledTimes(3);
  });
});

describe('classifyAiProviderFailure', () => {
  it('maps provider and broker failures', () => {
    expect(classifyAiProviderFailure({ statusCode: 429 })).toBe('rate_limited');
    expect(classifyAiProviderFailure({ statusCode: 401 })).toBe('auth');
    expect(classifyAiProviderFailure({ statusCode: 503 })).toBe('unavailable');
    expect(classifyAiProviderFailure({ statusCode: 400 })).toBe('fatal');
    expect(classifyAiProviderFailure({ lastError: { statusCode: 429 } })).toBe(
      'rate_limited'
    );
    expect(classifyAiProviderFailure(new TypeError('fetch failed'))).toBe(
      'unavailable'
    );
    expect(
      classifyAiProviderFailure(
        new Response('{}', {
          headers: { [AI_BROKER_REFUSAL_HEADER]: 'key_changed' },
          status: 409,
        })
      )
    ).toBe('unavailable');
    expect(
      classifyAiProviderFailure(new DOMException('aborted', 'AbortError'))
    ).toBe('fatal');
  });
});

describe('runWithAiFallback', () => {
  const ok = (source: 'platform', keyRef: string): AiCredentialResult => ({
    billing: 'credits',
    keyRef,
    ok: true,
    provider: 'google',
    providerOptions: { apiKey: 'brokered' },
    source,
  });
  const candidates = [
    { modelId: 'gemini-a', provider: 'google' },
    { modelId: 'gpt-b', provider: 'openai' },
    { modelId: 'claude-c', provider: 'anthropic' },
  ] as const;
  const base = {
    brokerPolicy: 'required',
    feature: 'meet_room_chat',
    log: () => {},
    outputStarted: () => false,
    payerWsId: WS,
  } as const;

  it('uses a fresh attempt suffix after a confirmed pre-dispatch failure', async () => {
    const safeFailure = { statusCode: 502 };
    const attempt = vi
      .fn()
      .mockRejectedValueOnce(safeFailure)
      .mockResolvedValueOnce('answer');
    const result = await runWithAiFallback(
      candidates,
      {
        ...base,
        isRetryEligible: (failure) => failure === safeFailure,
        resolve: async () => ok('platform', 'platform:1'),
      },
      attempt
    );
    expect(result.result).toBe('answer');
    expect(result.used).toMatchObject({ modelId: 'gpt-b', provider: 'openai' });
    expect(
      attempt.mock.calls.map(([context]) => context.idempotencySuffix)
    ).toEqual(['attempt-0', 'attempt-1']);
    expect(result.attempts.map((entry) => entry.outcome)).toEqual([
      'unavailable',
      'success',
    ]);
  });

  it('stops at two eligible candidates by default', async () => {
    const safeFailure = { statusCode: 503 };
    const attempt = vi.fn().mockRejectedValue(safeFailure);
    await expect(
      runWithAiFallback(
        candidates,
        {
          ...base,
          isRetryEligible: (failure) => failure === safeFailure,
          resolve: async () => ok('platform', 'p'),
        },
        attempt
      )
    ).rejects.toBeInstanceOf(AiFallbackExhaustedError);
    expect(attempt).toHaveBeenCalledTimes(2);
  });

  it.each([
    { statusCode: 502 },
    { statusCode: 429 },
    new TypeError('synthetic connection failure'),
    new DOMException('synthetic timeout', 'TimeoutError'),
  ])('does not retry an unconfirmed dispatch (%s)', async (failure) => {
    const attempt = vi.fn().mockRejectedValue(failure);
    await expect(
      runWithAiFallback(
        candidates,
        { ...base, resolve: async () => ok('platform', 'p') },
        attempt
      )
    ).rejects.toBe(failure);
    expect(attempt).toHaveBeenCalledOnce();
  });

  it('never falls back after output started or on a fatal failure', async () => {
    const attempt = vi.fn().mockRejectedValue({ statusCode: 503 });
    await expect(
      runWithAiFallback(
        candidates,
        {
          ...base,
          outputStarted: () => true,
          isRetryEligible: () => true,
          resolve: async () => ok('platform', 'p'),
        },
        attempt
      )
    ).rejects.toEqual({ statusCode: 503 });
    expect(attempt).toHaveBeenCalledOnce();
    const fatal = vi.fn().mockRejectedValue({ statusCode: 400 });
    await expect(
      runWithAiFallback(
        candidates,
        { ...base, resolve: async () => ok('platform', 'p') },
        fatal
      )
    ).rejects.toEqual({ statusCode: 400 });
    expect(fatal).toHaveBeenCalledOnce();
  });

  it('logs every attempt with references only', async () => {
    const log = vi.fn();
    await runWithAiFallback(
      candidates,
      { ...base, log, resolve: async () => ok('platform', 'platform:2') },
      async () => 'ok'
    );
    expect(log).toHaveBeenCalledWith({
      attempt: 0,
      feature: 'meet_room_chat',
      keyRef: 'platform:2',
      modelId: 'gemini-a',
      outcome: 'success',
      provider: 'google',
      source: 'platform',
    });
  });
});
