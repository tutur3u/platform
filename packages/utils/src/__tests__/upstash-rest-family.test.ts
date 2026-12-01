// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ select: vi.fn(), fromEnv: vi.fn() }));
vi.mock('../abuse-guard/select', () => ({
  selectAbuseGuard: (family: string) => mocks.select(family),
}));
vi.mock('@upstash/redis', () => ({
  Redis: { fromEnv: () => mocks.fromEnv() },
}));

import {
  getUpstashRestRedisClient,
  replayLegacyState,
  withLegacyReplayReads,
} from '../upstash-rest';

describe('getUpstashRestRedisClient family routing', () => {
  beforeEach(() => {
    mocks.select.mockReset();
    mocks.fromEnv.mockReset();
    mocks.fromEnv.mockReturnValue({ scan: () => undefined });
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://redis.example.test');
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'synthetic');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('serves an assigned family from the guard store', async () => {
    const client = {
      get: vi.fn(async () => '1700000000'),
      withFairness: vi.fn(),
    };
    client.withFairness.mockReturnValue(client);
    mocks.select.mockReturnValue({ kind: 'durable-object', client });
    const redis = await getUpstashRestRedisClient({
      family: 'replay',
      fairness: { principal: 'test-user', source: 'unknown' },
    });
    await expect(redis?.get('k')).resolves.toBe(1700000000);
    expect(client.withFairness).toHaveBeenCalledWith({
      principal: 'test-user',
      source: 'unknown',
    });
    expect(mocks.fromEnv).not.toHaveBeenCalled();
  });

  it('fails closed when replay or integrity fairness principal is blank', async () => {
    const client = { get: vi.fn(), withFairness: vi.fn() };
    mocks.select.mockReturnValue({ kind: 'durable-object', client });
    await expect(
      getUpstashRestRedisClient({
        family: 'replay',
        fairness: { principal: '   ', source: 'unknown' },
      })
    ).resolves.toBeNull();
    await expect(
      getUpstashRestRedisClient({
        family: 'integrity',
        fairness: { principal: 'user-1', source: ' ' },
      })
    ).resolves.toBeNull();
    expect(client.withFairness).not.toHaveBeenCalled();
  });

  it('reports a switched-off or misconfigured family as unavailable', async () => {
    mocks.select.mockReturnValue({ kind: 'off' });
    await expect(
      getUpstashRestRedisClient({
        family: 'replay',
        fairness: { principal: 'test-user', source: 'unknown' },
      })
    ).resolves.toBeNull();
    expect(mocks.fromEnv).not.toHaveBeenCalled();
  });

  it('keeps Upstash for unassigned families and family-less callers', async () => {
    mocks.select.mockReturnValue({ kind: 'legacy' });
    await expect(
      getUpstashRestRedisClient({
        family: 'replay',
        fairness: { principal: 'test-user', source: 'unknown' },
      })
    ).resolves.not.toBeNull();
    await expect(getUpstashRestRedisClient()).resolves.not.toBeNull();
    expect(mocks.select).toHaveBeenCalledTimes(1);
    expect(mocks.fromEnv).toHaveBeenCalledTimes(2);
  });
});

describe('withLegacyReplayReads', () => {
  function views(legacyValue: string | null) {
    const calls = { set: 0 };
    const view = {
      async get<T = unknown>(_key: string): Promise<T | null> {
        return null;
      },
      async set(
        _key: string,
        _value: unknown,
        _options?: { ex?: number; px?: number; nx?: boolean; xx?: boolean }
      ): Promise<'OK' | null> {
        calls.set += 1;
        return 'OK';
      },
    };
    const legacy = { get: vi.fn(async (_key: string) => legacyValue) };
    return {
      calls,
      legacy,
      wrapped: withLegacyReplayReads(view, legacy as never),
    };
  }

  it('treats a key consumed in the legacy store as replayed', async () => {
    const { calls, wrapped } = views('1');
    await expect(
      wrapped.set('k', '1', { ex: 60, nx: true })
    ).resolves.toBeNull();
    expect(calls.set).toBe(0);
    await expect(wrapped.get('k')).resolves.toBe('1');
  });

  it('claims in the new store when the legacy store has no record', async () => {
    const { calls, wrapped } = views(null);
    await expect(wrapped.set('k', '1', { ex: 60, nx: true })).resolves.toBe(
      'OK'
    );
    expect(calls.set).toBe(1);
  });

  it('fails like the store when the legacy read fails', async () => {
    const { legacy, wrapped } = views(null);
    legacy.get.mockRejectedValueOnce(new Error('legacy down'));
    await expect(wrapped.set('k', '1', { nx: true })).rejects.toThrow(
      'legacy down'
    );
  });

  it('reads through the legacy store only inside the configured window', async () => {
    const client = {
      get: vi.fn(async () => null),
      set: vi.fn(async () => true),
      withFairness: vi.fn(),
    };
    client.withFairness.mockReturnValue(client);
    mocks.select.mockReturnValue({ kind: 'durable-object', client });
    mocks.fromEnv.mockReturnValue({
      scan: () => undefined,
      get: async () => '1',
    });
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://redis.example.test');
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'synthetic');
    vi.stubEnv('ABUSE_GUARD_REPLAY_LEGACY_UNTIL', '2999-01-01T00:00:00Z');
    const redis = await getUpstashRestRedisClient({
      family: 'replay',
      fairness: { principal: 'test-user', source: 'unknown' },
    });
    await expect(
      redis?.set('k', '1', { nx: true, ex: 60 })
    ).resolves.toBeNull();
    vi.stubEnv('ABUSE_GUARD_REPLAY_LEGACY_UNTIL', '2000-01-01T00:00:00Z');
    const after = await getUpstashRestRedisClient({
      family: 'replay',
      fairness: { principal: 'test-user', source: 'unknown' },
    });
    await expect(after?.set('k', '1', { nx: true, ex: 60 })).resolves.toBe(
      'OK'
    );
    vi.unstubAllEnvs();
  });
});

describe('replay legacy migration state', () => {
  const now = Date.parse('2026-10-26T00:00:00Z');

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  function withCredentials(url = 'https://redis.example.test', token = 'x') {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', url);
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', token);
  }

  it('is disabled without a deadline or after it passes', () => {
    withCredentials();
    vi.stubEnv('ABUSE_GUARD_REPLAY_LEGACY_UNTIL', '');
    expect(replayLegacyState(now)).toBe('disabled');
    vi.stubEnv('ABUSE_GUARD_REPLAY_LEGACY_UNTIL', '2026-01-01T00:00:00Z');
    expect(replayLegacyState(now)).toBe('disabled');
  });

  it('is active only with a future deadline and both credentials', () => {
    withCredentials();
    vi.stubEnv('ABUSE_GUARD_REPLAY_LEGACY_UNTIL', '2027-01-24T00:00:00Z');
    expect(replayLegacyState(now)).toBe('active');
  });

  it.each([
    ['missing token', () => withCredentials('https://redis.example.test', '')],
    ['missing URL', () => withCredentials('', 'x')],
    ['blank URL', () => withCredentials('   ', 'x')],
  ])('is invalid for a future deadline with a %s', (_, setup) => {
    setup();
    vi.stubEnv('ABUSE_GUARD_REPLAY_LEGACY_UNTIL', '2027-01-24T00:00:00Z');
    expect(replayLegacyState(now)).toBe('invalid');
  });

  it.each(['tomorrow', '   ', '2027-01-24', '2027-13-45T00:00:00Z', '1e12'])(
    'is invalid for the malformed deadline %j',
    (deadline) => {
      withCredentials();
      vi.stubEnv('ABUSE_GUARD_REPLAY_LEGACY_UNTIL', deadline);
      expect(replayLegacyState(now)).toBe('invalid');
    }
  );

  it('reports the replay store unavailable for an invalid migration', async () => {
    mocks.select.mockReturnValue({
      kind: 'durable-object',
      client: {
        get: vi.fn(),
        set: vi.fn(),
        withFairness() {
          return this;
        },
      },
    });
    withCredentials('https://redis.example.test', '');
    vi.stubEnv('ABUSE_GUARD_REPLAY_LEGACY_UNTIL', '2999-01-01T00:00:00Z');
    await expect(
      getUpstashRestRedisClient({
        family: 'replay',
        fairness: { principal: 'test-user', source: 'unknown' },
      })
    ).resolves.toBeNull();
  });
});
