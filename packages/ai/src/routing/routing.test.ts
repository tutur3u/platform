import {
  AI_BROKER_HEADERS,
  AI_BROKER_REFUSAL_HEADER,
  type AiProviderBrokerBinding,
  type AiProviderResolution,
} from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AiFallbackExhaustedError,
  classifyAiProviderFailure,
  runWithAiFallback,
} from './fallback';
import {
  type AiCredentialResult,
  invalidateAiCredentialCache,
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

afterEach(() => invalidateAiCredentialCache());

describe('resolveAiCredential', () => {
  const request = {
    feature: 'meet_room_chat',
    payerWsId: WS,
    provider: 'google',
  } as const;

  it('uses the environment key without a broker, and refuses without one', async () => {
    await expect(
      resolveAiCredential(request, {
        broker: null,
        environmentKey: () => 'env-fixture',
      })
    ).resolves.toMatchObject({
      billing: 'credits',
      ok: true,
      source: 'environment',
    });
    await expect(
      resolveAiCredential(request, {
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

  it('prefers an active workspace key and routes requests through the broker', async () => {
    const { binding, fetch } = broker({
      platform: { keyRef: 'platform:4', state: 'active' },
      workspace: {
        allowPlatformFallback: true,
        keyRef: 's:1',
        status: 'active',
      },
    });
    const result = await resolveAiCredential(request, {
      broker: binding,
      environmentKey: () => 'env',
    });
    expect(result).toMatchObject({
      billing: 'byok',
      keyRef: 's:1',
      ok: true,
      source: 'workspace',
    });
    if (!result.ok) throw new Error('unreachable');
    expect(result.providerOptions.apiKey).not.toBe('env');
    const response = await result.providerOptions.fetch!(
      'https://generativelanguage.googleapis.com/v1beta/models/m:generateContent',
      { body: '{}', method: 'POST' }
    );
    await expect(response.json()).resolves.toEqual({
      group: 'meet',
      keyRef: 's:1',
      source: 'workspace',
      url: 'https://generativelanguage.googleapis.com/v1beta/models/m:generateContent',
    });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('falls back to platform keys for an invalid workspace key and reports the issue', async () => {
    const { binding } = broker({
      platform: { keyRef: 'platform:4', state: 'active' },
      workspace: {
        allowPlatformFallback: true,
        keyRef: 's:1',
        status: 'invalid',
      },
    });
    await expect(
      resolveAiCredential(request, { broker: binding })
    ).resolves.toMatchObject({
      billing: 'credits',
      ok: true,
      source: 'platform',
      workspaceKeyIssue: {
        code: 'provider_key_invalid',
        fix: 'fix_workspace_key',
      },
    });
  });

  it('refuses when the workspace disallows platform fallback', async () => {
    const { binding } = broker({
      platform: { keyRef: 'platform:4', state: 'active' },
      workspace: {
        allowPlatformFallback: false,
        keyRef: 's:1',
        status: 'invalid',
      },
    });
    await expect(
      resolveAiCredential(request, { broker: binding })
    ).resolves.toEqual({
      ok: false,
      refusal: {
        code: 'provider_key_invalid',
        fix: 'fix_workspace_key',
        provider: 'google',
      },
    });
  });

  it('keeps the environment key for an unmanaged provider and offers BYOK otherwise', async () => {
    const unmanaged = broker({
      platform: { state: 'unmanaged' },
      workspace: null,
    });
    await expect(
      resolveAiCredential(request, {
        broker: unmanaged.binding,
        environmentKey: () => 'env',
      })
    ).resolves.toMatchObject({ ok: true, source: 'environment' });
    invalidateAiCredentialCache();
    await expect(
      resolveAiCredential(request, {
        broker: unmanaged.binding,
        environmentKey: () => undefined,
      })
    ).resolves.toMatchObject({
      refusal: { code: 'provider_not_configured', fix: 'add_workspace_key' },
    });
    invalidateAiCredentialCache();
    const down = broker({
      platform: { state: 'unavailable' },
      workspace: null,
    });
    await expect(
      resolveAiCredential(request, { broker: down.binding })
    ).resolves.toMatchObject({
      refusal: { code: 'provider_unavailable', fix: 'retry' },
    });
  });

  it('skips workspace keys for features that cannot bill them yet', async () => {
    const { binding } = broker({
      platform: { keyRef: 'platform:4', state: 'active' },
      workspace: {
        allowPlatformFallback: false,
        keyRef: 's:1',
        status: 'active',
      },
    });
    await expect(
      resolveAiCredential(
        { ...request, workspaceKeys: false },
        { broker: binding }
      )
    ).resolves.toMatchObject({
      billing: 'credits',
      ok: true,
      source: 'platform',
    });
    invalidateAiCredentialCache();
    const down = broker(null);
    await expect(
      resolveAiCredential(
        { ...request, workspaceKeys: false },
        { broker: down.binding, environmentKey: () => 'env' }
      )
    ).resolves.toMatchObject({ ok: true, source: 'environment' });
    invalidateAiCredentialCache();
    await expect(
      resolveAiCredential(request, {
        broker: down.binding,
        environmentKey: () => 'env',
      })
    ).resolves.toMatchObject({ refusal: { code: 'provider_unavailable' } });
  });

  it('requires a bound broker to resolve platform-only Meet calls', async () => {
    const unavailable = broker(null);
    const unmanaged = broker({
      platform: { state: 'unmanaged' },
      workspace: null,
    });
    const input = { ...request, workspaceKeys: false };
    const deps = { requireBrokerResolution: true, environmentKey: () => 'env' };
    await expect(
      resolveAiCredential(input, { ...deps, broker: unavailable.binding })
    ).resolves.toMatchObject({
      refusal: { code: 'provider_unavailable', fix: 'retry' },
    });
    await expect(
      resolveAiCredential(input, { ...deps, broker: unmanaged.binding })
    ).resolves.toMatchObject({ ok: true, source: 'environment' });
  });

  it('caches resolutions briefly per workspace, provider and group', async () => {
    const { binding } = broker({
      platform: { keyRef: 'platform:1', state: 'active' },
      workspace: null,
    });
    let now = 0;
    const deps = { broker: binding, now: () => now };
    await resolveAiCredential(request, deps);
    await resolveAiCredential(request, deps);
    expect(binding.resolveAiProvider).toHaveBeenCalledOnce();
    await resolveAiCredential({ ...request, feature: 'chat' }, deps);
    expect(binding.resolveAiProvider).toHaveBeenCalledTimes(2);
    now = 5_000;
    await resolveAiCredential(request, deps);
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
  const ok = (
    source: 'workspace' | 'platform',
    keyRef: string
  ): AiCredentialResult => ({
    billing: source === 'workspace' ? 'byok' : 'credits',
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

  it('reports a refused workspace key even when the fallback succeeds', async () => {
    const resolve = vi
      .fn()
      .mockResolvedValueOnce(ok('workspace', 's:1'))
      .mockResolvedValueOnce(ok('platform', 'platform:1'));
    const rejectedKey = { statusCode: 401 };
    const attempt = vi
      .fn()
      .mockRejectedValueOnce(rejectedKey)
      .mockResolvedValueOnce('ok');
    const result = await runWithAiFallback(
      candidates,
      {
        ...base,
        resolve,
        isRetryEligible: (failure) => failure === rejectedKey,
      },
      attempt
    );
    expect(result.used.source).toBe('platform');
    expect(result.workspaceKeyIssue).toEqual({
      code: 'provider_key_invalid',
      fix: 'fix_workspace_key',
      provider: 'google',
    });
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
