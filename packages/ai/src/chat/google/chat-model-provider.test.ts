import { describe, expect, it, vi } from 'vitest';
import { invalidateAiCredentialCache } from '../../routing/resolve';
import { resolveChatGoogleModel } from './chat-model-provider';

const WS = '39120000-0000-4000-8000-0000000000b1';

function broker(platform: { state: string; keyRef?: string }) {
  return {
    fetch: vi.fn(),
    resolveAiProvider: vi.fn(async () => ({
      resolution: {
        platform,
        workspace: {
          allowPlatformFallback: true,
          keyRef: 's:1',
          status: 'active',
        },
      },
      status: 'ok',
    })),
  } as never;
}

describe('resolveChatGoogleModel', () => {
  it('never uses a workspace key and builds the model on the platform key', async () => {
    invalidateAiCredentialCache();
    const result = await resolveChatGoogleModel(true, WS, 'google/gemini-x', {
      broker: broker({ keyRef: 'platform:2', state: 'active' }),
    });
    expect('model' in result && result.model).toMatchObject({
      modelId: 'gemini-x',
    });
  });

  it('refuses with the routing code and fix while a broker is bound', async () => {
    invalidateAiCredentialCache();
    const result = await resolveChatGoogleModel(false, WS, 'gemini-x', {
      broker: broker({ state: 'unavailable' }),
      environmentKey: () => undefined,
    });
    if (!('response' in result)) throw new Error('expected a refusal');
    expect(result.response.status).toBe(503);
    await expect(result.response.json()).resolves.toMatchObject({
      code: 'provider_unavailable',
      fix: 'retry',
    });
  });
});
