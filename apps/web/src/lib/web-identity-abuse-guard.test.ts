import { allowsLegacyAiProvider } from '@tuturuuu/ai/routing/legacy-provider-policy';
import { resolveAiCredential } from '@tuturuuu/ai/routing/resolve';
import { getWorkspaceSecretsBinding } from '@tuturuuu/utils/workspace-secrets/runtime';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assertWebLegacyAiProviderAllowed,
  configureWebIdentityAbuseGuard,
  isAbuseGuardWorkerService,
  withWebAiProviderPolicy,
  resolveWebAiProviderBroker,
  resolveWebChatAiProviderBroker,
  webAiProviderBrokerPolicy,
} from './web-identity-abuse-guard';

const context = vi.hoisted(() => vi.fn());
vi.mock('@opennextjs/cloudflare/cloudflare-context', () => ({
  getCloudflareContext: context,
}));

afterEach(() => {
  context.mockReset();
  vi.unstubAllEnvs();
});

describe('isAbuseGuardWorkerService', () => {
  it('admits the API identity and vinext Workers', () => {
    expect(isAbuseGuardWorkerService('web-api-identity')).toBe(true);
    expect(isAbuseGuardWorkerService('web-vinext')).toBe(true);
    expect(isAbuseGuardWorkerService('web-vinext-api-core')).toBe(true);
  });

  it('keeps other runtimes on their configured store', () => {
    expect(isAbuseGuardWorkerService(undefined)).toBe(false);
    expect(isAbuseGuardWorkerService('web')).toBe(false);
    expect(isAbuseGuardWorkerService('web-vinextish')).toBe(false);
  });
});

describe('resolveWebAiProviderBroker', () => {
  it('preserves the difference between an absent binding and a malformed binding', () => {
    vi.stubEnv('TUTURUUU_SERVICE_NAME', 'web-vinext-api-core');
    const malformed = { fetch: vi.fn() };
    context
      .mockReturnValueOnce({ env: {} })
      .mockReturnValueOnce({ env: { WORKSPACE_SECRETS: malformed } });
    expect(resolveWebAiProviderBroker()).toBeNull();
    expect(resolveWebAiProviderBroker()).toBe(malformed);
  });

  it('cannot turn a failed worker context read into legacy environment mode', () => {
    vi.stubEnv('TUTURUUU_SERVICE_NAME', 'web-vinext-api-core');
    context.mockImplementation(() => {
      throw new Error('worker context unavailable');
    });
    expect(resolveWebAiProviderBroker()).toEqual({});
  });
});

describe('webAiProviderBrokerPolicy', () => {
  it.each([
    [undefined, 'legacy-env'],
    ['false', 'legacy-env'],
    ['true', 'required'],
  ] as const)(
    'selects the explicit policy for the Web flag %s',
    (flag, policy) => {
      vi.stubEnv('AI_BYOK_ENABLED', flag);
      expect(webAiProviderBrokerPolicy()).toBe(policy);
    }
  );
  it('requires the broker even when only the Worker flag is on and the binding is missing', async () => {
    vi.stubEnv('AI_BYOK_ENABLED', 'false');
    context.mockReturnValue({ env: { AI_BYOK_ENABLED: 'true' } });
    const environmentKey = vi.fn(() => 'env');
    expect(webAiProviderBrokerPolicy()).toBe('required');
    await expect(
      resolveAiCredential(
        { feature: 'mira_chat', payerWsId: 'workspace', provider: 'google' },
        webAiProviderBrokerPolicy(),
        { broker: resolveWebChatAiProviderBroker(), environmentKey }
      )
    ).resolves.toMatchObject({
      ok: false,
      refusal: { code: 'provider_not_configured' },
    });
    expect(environmentKey).not.toHaveBeenCalled();
  });

  it('fails closed when a Web Worker cannot read its context', () => {
    vi.stubEnv('TUTURUUU_SERVICE_NAME', 'web-vinext-api-core');
    context.mockImplementation(() => {
      throw new Error('worker context unavailable');
    });
    expect(webAiProviderBrokerPolicy()).toBe('required');
  });
});

describe('Web chat credential routing', () => {
  it.each([
    ['false', 'unmanaged'],
    ['true', 'unmanaged'],
    ['false', 'unavailable'],
    ['true', 'unavailable'],
  ] as const)(
    'honors flag %s when the bound provider is %s',
    async (flag, state) => {
      vi.stubEnv('TUTURUUU_SERVICE_NAME', 'web-vinext-api-core');
      vi.stubEnv('AI_BYOK_ENABLED', flag);
      const resolveAiProvider =
        state === 'unmanaged'
          ? vi.fn().mockResolvedValue({
              status: 'ok',
              resolution: { platform: { state } },
            })
          : vi.fn().mockRejectedValue(new Error('broker unavailable'));
      context.mockReturnValue({
        env: { WORKSPACE_SECRETS: { fetch: vi.fn(), resolveAiProvider } },
      });
      const environmentKey = vi.fn(() => 'fixture');
      const result = await resolveAiCredential(
        { feature: 'mira_chat', payerWsId: 'workspace', provider: 'google' },
        webAiProviderBrokerPolicy(),
        {
          broker: resolveWebChatAiProviderBroker(),
          environmentKey,
        }
      );
      if (flag === 'false') {
        expect(result).toMatchObject({
          ok: true,
          source: 'environment',
          billing: 'credits',
        });
        expect(resolveAiProvider).not.toHaveBeenCalled();
        expect(environmentKey).toHaveBeenCalledOnce();
      } else {
        expect(result).toMatchObject({
          ok: false,
          refusal: { code: 'provider_not_configured' },
        });
        expect(resolveAiProvider).toHaveBeenCalledOnce();
        expect(environmentKey).not.toHaveBeenCalled();
      }
    }
  );
});

it('carries the Worker flag into nested model and tool calls', async () => {
  vi.stubEnv('AI_BYOK_ENABLED', undefined);
  context.mockReturnValueOnce({ env: { AI_BYOK_ENABLED: 'true' } });
  const run = withWebAiProviderPolicy(async () => {
    await Promise.resolve();
    return allowsLegacyAiProvider('legacy-env');
  });

  await expect(run()).resolves.toBe(false);
  expect(allowsLegacyAiProvider()).toBe(true);
});

it('refuses a Web legacy provider when only the Worker flag is set', () => {
  vi.stubEnv('AI_BYOK_ENABLED', undefined);
  context.mockReturnValue({ env: { AI_BYOK_ENABLED: 'true' } });
  expect(assertWebLegacyAiProviderAllowed).toThrow(
    expect.objectContaining({ code: 'provider_not_configured', status: 503 })
  );
});

describe('configureWebIdentityAbuseGuard', () => {
  const binding = { fetch: vi.fn(), resolveAiProvider: vi.fn() };
  const install = (env: Record<string, unknown>) => {
    vi.stubEnv('TUTURUUU_SERVICE_NAME', 'web-vinext-api-core');
    context.mockReturnValue({ env: { WORKSPACE_SECRETS: binding, ...env } });
    configureWebIdentityAbuseGuard();
  };

  it.each([[{}], [{ ADMIN_AI_PROVIDERS_ENABLED: 'false' }]])(
    'keeps the credential helpers off the always-bound Worker while no flag is on',
    (env) => {
      install(env);
      expect(getWorkspaceSecretsBinding()).toBeNull();
      // Key revocation still reaches the binding.
      expect(resolveWebAiProviderBroker()).toBe(binding);
      expect(resolveWebChatAiProviderBroker()).toBeNull();
    }
  );

  it.each([
    [{ AI_BYOK_ENABLED: 'true' }],
    [{ ADMIN_AI_PROVIDERS_ENABLED: 'true' }],
  ])('installs the binding for credential helpers when a flag is on', (env) => {
    install(env);
    expect(getWorkspaceSecretsBinding()).toBe(binding);
  });
});
