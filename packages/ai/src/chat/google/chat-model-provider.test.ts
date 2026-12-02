import { createGoogleGenerativeAI } from '@ai-sdk/google';
import type {
  AiProviderBrokerBinding,
  AiProviderResolution,
} from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invalidateAiCredentialCache } from '../../routing/resolve';
import { resolveChatGoogleModel } from './chat-model-provider';

vi.mock('@ai-sdk/google', async (importOriginal) => {
  const sdk = await importOriginal<typeof import('@ai-sdk/google')>();
  return {
    ...sdk,
    createGoogleGenerativeAI: vi.fn(sdk.createGoogleGenerativeAI),
  };
});

const WS = '39120000-0000-4000-8000-0000000000b1';
const ENV_KEY = 'environment-fixture';
const sharedChatModes = [
  ['Mira', true],
  ['Rewise', false],
] as const;

function broker(
  platform: AiProviderResolution['platform']
): AiProviderBrokerBinding {
  return {
    fetch: vi.fn(),
    resolveAiProvider: vi.fn(async () => ({
      resolution: { platform },
      status: 'ok' as const,
    })),
  };
}

beforeEach(() => {
  invalidateAiCredentialCache();
  vi.clearAllMocks();
});

describe('resolveChatGoogleModel', () => {
  it('builds the model on the managed platform key', async () => {
    const result = await resolveChatGoogleModel(
      true,
      WS,
      'google/gemini-x',
      'required',
      {
        broker: broker({ keyRef: 'platform:2', state: 'active' }),
      }
    );
    expect('model' in result && result.model).toMatchObject({
      modelId: 'gemini-x',
    });
    expect(createGoogleGenerativeAI).toHaveBeenCalledWith({
      apiKey: 'tuturuuu-brokered',
      fetch: expect.any(Function),
    });
  });

  it.each(sharedChatModes)(
    'keeps the legacy environment credential for bound %s when unmanaged',
    async (_name, isMira) => {
      const binding = broker({ state: 'unmanaged' });
      const result = await resolveChatGoogleModel(
        isMira,
        WS,
        'gemini-x',
        'legacy-env',
        {
          broker: binding,
          environmentKey: () => ENV_KEY,
        }
      );
      expect('model' in result && result.model).toMatchObject({
        modelId: 'gemini-x',
      });
      expect(binding.resolveAiProvider).toHaveBeenCalledWith({
        group: isMira ? 'mira' : 'chat',
        provider: 'google',
        wsId: WS,
      });
      expect(createGoogleGenerativeAI).toHaveBeenCalledWith({
        apiKey: ENV_KEY,
      });
    }
  );

  it.each(sharedChatModes)(
    'refuses %s under the required policy when the bound provider is unmanaged',
    async (_name, isMira) => {
      const binding = broker({ state: 'unmanaged' });
      const result = await resolveChatGoogleModel(
        isMira,
        WS,
        'gemini-x',
        'required',
        { broker: binding, environmentKey: () => ENV_KEY }
      );
      if (!('response' in result)) throw new Error('expected a refusal');
      expect(result.response.status).toBe(503);
      await expect(result.response.json()).resolves.toEqual({
        code: 'provider_not_configured',
        error: 'AI provider unavailable',
        fix: 'contact_admin',
      });
      expect(binding.fetch).not.toHaveBeenCalled();
      expect(createGoogleGenerativeAI).not.toHaveBeenCalled();
    }
  );

  it.each(sharedChatModes)(
    'uses the legacy SDK environment path for %s only when unbound',
    async (_name, isMira) => {
      const result = await resolveChatGoogleModel(
        isMira,
        WS,
        'gemini-x',
        'legacy-env',
        {
          broker: null,
          environmentKey: () => undefined,
        }
      );
      expect('model' in result && result.model).toMatchObject({
        modelId: 'gemini-x',
      });
      expect(createGoogleGenerativeAI).toHaveBeenCalledWith();
    }
  );

  it.each([null, { resolveAiProvider: vi.fn() }])(
    'refuses an absent or malformed binding under the required policy (%j)',
    async (binding) => {
      const result = await resolveChatGoogleModel(
        true,
        WS,
        'gemini-x',
        'required',
        { broker: binding, environmentKey: () => ENV_KEY }
      );
      if (!('response' in result)) throw new Error('expected a refusal');
      expect(result.response.status).toBe(503);
      await expect(result.response.json()).resolves.toMatchObject({
        code: 'provider_not_configured',
      });
      expect(createGoogleGenerativeAI).not.toHaveBeenCalled();
    }
  );

  it('refuses a malformed binding even under the legacy policy', async () => {
    const result = await resolveChatGoogleModel(
      false,
      WS,
      'gemini-x',
      'legacy-env',
      { broker: { fetch: vi.fn() }, environmentKey: () => ENV_KEY }
    );
    expect('response' in result && result.response.status).toBe(503);
    expect(createGoogleGenerativeAI).not.toHaveBeenCalled();
  });

  it.each(['throws', 'non-OK', 'unknown', 'unavailable'] as const)(
    'refuses when a configured broker returns %s even if the env key is set',
    async (outcome) => {
      const binding = broker({ state: 'unavailable' });
      const resolve = vi.mocked(binding.resolveAiProvider);
      if (outcome === 'throws') {
        resolve.mockRejectedValueOnce(new Error('fixture broker failure'));
      } else if (outcome === 'non-OK') {
        resolve.mockResolvedValueOnce({ status: 'unavailable' });
      } else if (outcome === 'unknown') {
        resolve.mockResolvedValueOnce({
          resolution: {
            platform: { state: 'unknown' },
          } as unknown as AiProviderResolution,
          status: 'ok',
        });
      }
      const result = await resolveChatGoogleModel(
        false,
        WS,
        'gemini-x',
        'legacy-env',
        {
          broker: binding,
          environmentKey: () => ENV_KEY,
        }
      );
      if (!('response' in result)) throw new Error('expected a refusal');
      expect(result.response.status).toBe(503);
      await expect(result.response.json()).resolves.toMatchObject({
        code: 'provider_unavailable',
        fix: 'retry',
      });
      expect(createGoogleGenerativeAI).not.toHaveBeenCalled();
    }
  );
});
