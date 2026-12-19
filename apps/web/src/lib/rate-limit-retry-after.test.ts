// @vitest-environment node
import { expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({ count: 0, ttlMs: 42_000 }));
vi.mock('@tuturuuu/utils/upstash-rest', () => ({
  hasUpstashRestEnv: () => true,
  getUpstashRestRedisClient: async () => ({
    incrRateWindow: async () => ({ n: ++store.count, ttlMs: store.ttlMs }),
  }),
}));
vi.mock('@tuturuuu/utils/abuse-guard/select', () => ({
  isAbuseGuardFamilyAssigned: () => false,
}));
vi.mock('./web-identity-abuse-guard', () => ({
  configureWebIdentityAbuseGuard: () => undefined,
}));

import { checkRateLimit } from './rate-limit';

it('tells a rate-limited caller when to retry (GH-1677)', async () => {
  const config = { windowMs: 60_000, maxRequests: 1 };
  const allowed = await checkRateLimit('session:user:mutate:caller', config);
  if (!('allowed' in allowed)) throw new Error('Expected the first call in');
  expect(allowed.headers).not.toHaveProperty('Retry-After');

  const response = await checkRateLimit('session:user:mutate:caller', config);
  if ('allowed' in response) throw new Error('Expected the quota to reject');
  expect(response.status).toBe(429);
  const retryAfter = response.headers.get('retry-after');
  expect(retryAfter).toMatch(/^[1-9]\d*$/u);
  // The store's window has 42 s left, so the wait is that long, not longer.
  expect(Number(retryAfter)).toBeGreaterThanOrEqual(41);
  expect(Number(retryAfter)).toBeLessThanOrEqual(43);
  expect(response.headers.get('x-ratelimit-limit')).toBe('1');
  expect(response.headers.get('x-ratelimit-remaining')).toBe('0');
});
