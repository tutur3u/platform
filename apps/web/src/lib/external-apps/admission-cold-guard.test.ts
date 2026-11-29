// @vitest-environment node
import { configureAbuseGuardRuntime } from '@tuturuuu/utils/abuse-guard/select';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('ABUSE_GUARD_BACKEND', '');
  vi.stubEnv('ABUSE_GUARD_FAMILIES', 'ratelimit');
  vi.stubEnv('TUTURUUU_SERVICE_NAME', '');
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  configureAbuseGuardRuntime(null);
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it.each([
  { endpoint: 'live-class', calls: 2, wakeMs: 1200 },
  { endpoint: 'live-class', calls: 2, wakeMs: 2100 },
  { endpoint: 'app-token/exchange', calls: 1, wakeMs: 1200 },
  { endpoint: 'app-token/exchange', calls: 1, wakeMs: 2100 },
] as const)(
  'bounds fail-closed $endpoint admission with a $wakeMs ms store response',
  async ({ endpoint, calls, wakeMs }) => {
    const { admitExternalAppExchange } = await import('./exchange-rate-limit');
    const { admitAccountLinkRequest } =
      await import('@/lib/integrations/upskii/rate-limit');
    vi.useFakeTimers();
    const entered = Promise.withResolvers<void>();
    let started = 0;
    const run = vi.fn(
      () =>
        new Promise<unknown>((resolve) => {
          setTimeout(
            () =>
              resolve({
                v: 1,
                steps: [{ results: [{ op: 'kv.incr', n: 1, ttlMs: 60_000 }] }],
              }),
            wakeMs
          );
          if (++started === calls) entered.resolve();
        })
    );
    configureAbuseGuardRuntime({
      binding: { run },
      families: 'ratelimit',
      pepper: 'p'.repeat(40),
    });
    const source = { appId: 'upskii', ip: '203.0.113.7' };
    const result =
      endpoint === 'live-class'
        ? admitAccountLinkRequest({ ...source, route: 'live-class' })
        : admitExternalAppExchange(source);
    const settled = vi.fn();
    void result.then(settled);
    await entered.promise;
    await vi.advanceTimersByTimeAsync(750);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(Math.min(wakeMs, 2000) - 750);
    expect(settled).toHaveBeenCalledTimes(1);
    const response = await result;
    if (wakeMs > 2000) {
      expect(response?.status).toBe(503);
      expect(response?.headers.get('Retry-After')).toBe('30');
      await expect(response?.json()).resolves.toMatchObject({
        code: 'RATE_LIMIT_UNAVAILABLE',
      });
      await vi.advanceTimersByTimeAsync(wakeMs - 2000);
    } else {
      expect(response).toBeNull();
    }
    expect(run).toHaveBeenCalledTimes(calls);
  }
);
