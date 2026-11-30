import { NextRequest } from 'next/server';
import { afterEach, expect, it, vi } from 'vitest';
import { guestAdmissionProxyPolicies } from './guest-admission-proxy-policies';

const store = vi.hoisted(() => ({ hitWindows: vi.fn() }));

vi.mock('../../../../packages/utils/src/abuse-guard/select', () => ({
  selectAbuseGuard: () => ({
    kind: 'durable-object',
    client: store,
  }),
}));

vi.mock(
  '../../../../packages/utils/src/abuse-protection/edge',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('../../../../packages/utils/src/abuse-protection/edge')
    >()),
    isIPBlockedEdge: async () => null,
    readEdgeAbuseProtectionControls: async () => ({
      ipBlockingEnabled: true,
      rateLimitsEnabled: true,
    }),
  })
);

vi.mock('../../../../packages/utils/src/required-mfa-runtime', () => ({
  enforceRequiredMfaRequest: async () => null,
}));

vi.mock('../../../../packages/utils/src/offline-download-guard', () => ({
  guardOfflineDownloadRequest: async () => null,
}));

vi.mock('../../../../packages/utils/src/request-emoji-limit', () => ({
  validateRequestEmojiLimit: async () => null,
}));

type Subject = {
  partition: string;
  windows: { key: string; limit: number; windowMs: number }[];
};

afterEach(() => {
  vi.unstubAllEnvs();
  store.hitWindows.mockReset();
});

async function admission() {
  vi.resetModules();
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('TRUSTED_PROXY', 'cloudflare');
  const { guardApiProxyRequest } =
    await import('../../../../packages/utils/src/api-proxy-guard');
  const counts = new Map<string, number>();
  store.hitWindows.mockImplementation(async (subjects: Subject[]) => {
    const resetAt = Date.now() + 60_000;
    const windows = subjects[0]!.windows.map(({ key, limit }) => {
      const bucket = `${subjects[0]!.partition}:${key}`;
      const count = (counts.get(bucket) ?? 0) + 1;
      counts.set(bucket, count);
      return {
        remaining: Math.max(0, limit - count),
        denied: count > limit,
        resetAt,
      };
    });
    return {
      ok: windows.every(({ denied }) => !denied),
      subjectIndex: 0,
      windows,
      resetAt,
    };
  });

  return (
    path: string,
    method = 'POST',
    headers: Record<string, string> = {}
  ) =>
    guardApiProxyRequest(
      new NextRequest(`https://meet.tuturuuu.com${path}`, {
        method,
        headers: {
          'CF-Connecting-IP': '192.0.2.70',
          ...headers,
        },
      }),
      {
        prefixBase: 'proxy:meet:test',
        additionalRoutePolicies: guestAdmissionProxyPolicies,
      }
    );
}

const join = '/api/meet-call/workshop-room/guest';

it('admits 70 two-step joins and returns the real guard 429 on request 201', async () => {
  const send = await admission();
  for (let phase = 0; phase < 2; phase++) {
    const burst = await Promise.all(
      Array.from({ length: 70 }, () => send(join))
    );
    expect(burst).toEqual(Array(70).fill(null));
  }
  const retries = await Promise.all(
    Array.from({ length: 60 }, () => send(join))
  );
  expect(retries).toEqual(Array(60).fill(null));
  const denied = await send(join);
  expect(denied?.status).toBe(429);
  expect(denied?.headers.get('X-RateLimit-Limit')).toBe('200');
  expect(denied?.headers.get('X-RateLimit-Window')).toBe('minute');
  const joinSubjects: Subject[] = store.hitWindows.mock.lastCall?.[0];
  expect(joinSubjects[0]?.windows.map(({ limit }) => limit)).toEqual([
    200, 800, 2400,
  ]);
  for (const path of [join + '/human-check', join + '/human-check/verify']) {
    expect(await send(path)).toBeNull();
    const subjects: Subject[] = store.hitWindows.mock.lastCall?.[0];
    expect(subjects[0]?.windows.map(({ limit }) => limit)).toEqual([
      100, 400, 1200,
    ]);
  }
});

it('keeps close paths and method overrides on their ordinary real guard budgets', async () => {
  const send = await admission();
  for (const path of [
    join + '/',
    '/api/meet-call/workshop-room/Guest',
    '/api/meet-call/workshop-room%2Fguest',
    '/api/meet-call/workshop-room/%67uest',
    join + '/qa-session',
  ]) {
    expect(await send(path)).toBeNull();
    const subjects: Subject[] = store.hitWindows.mock.lastCall?.[0];
    expect(subjects[0]?.windows[0]?.limit).toBe(30);
  }
  expect(
    await send(join, 'GET', { 'X-HTTP-Method-Override': 'POST' })
  ).toBeNull();
  expect(
    (store.hitWindows.mock.lastCall?.[0] as Subject[])[0]?.windows[0]?.limit
  ).toBe(60);
  expect(
    await send(join, 'POST', { 'X-HTTP-Method-Override': 'GET' })
  ).toBeNull();
  expect(
    (store.hitWindows.mock.lastCall?.[0] as Subject[])[0]?.windows[0]?.limit
  ).toBe(200);

  const ordinary = await Promise.all(
    Array.from({ length: 25 }, () => send(join + '/qa-session'))
  );
  expect(ordinary).toEqual(Array(25).fill(null));
  const denied = await send(join + '/qa-session');
  expect(denied?.status).toBe(429);
  expect(denied?.headers.get('X-RateLimit-Limit')).toBe('30');
});

it('shares the join bucket after URL normalization and ignores forwarded-IP churn', async () => {
  const send = await admission();
  expect(
    await send('/api/meet-call/workshop-room/old/../guest', 'POST', {
      'X-Forwarded-For': '198.51.100.1',
    })
  ).toBeNull();
  const first = store.hitWindows.mock.lastCall?.[0] as Subject[];
  expect(first[0]?.windows[0]?.limit).toBe(200);
  expect(
    await send(join, 'POST', {
      'X-Forwarded-For': '198.51.100.2',
    })
  ).toBeNull();
  const second = store.hitWindows.mock.lastCall?.[0] as Subject[];
  expect(second[0]?.partition).toBe(first[0]?.partition);
  expect(
    await send(join, 'POST', {
      'CF-Connecting-IP': '192.0.2.71',
      'X-Forwarded-For': '198.51.100.2',
    })
  ).toBeNull();
  const third = store.hitWindows.mock.lastCall?.[0] as Subject[];
  expect(third[0]?.partition).not.toBe(first[0]?.partition);
});
