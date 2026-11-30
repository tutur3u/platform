import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isAbuseGuardWorkerService,
  resolveWebAiProviderBroker,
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
