import './route-test-support';
import { getUpstashRestRedisClient } from '@tuturuuu/utils/upstash-rest';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { calendarPreferenceGuardOptions } from '@/lib/calendar-preference-guard';
import { guardApiCostAndCsrf } from '@/lib/security/api-request-guard';
import { webProxyRoutePolicies } from '@/lib/proxy-route-policies';
import { POST } from './route';
import {
  mockRegisteredApp,
  mocks,
  registerExchangeTestSetup,
  workspaceId,
} from './route-test-support';

vi.mock('server-only', () => ({}));

const counters = vi.hoisted(() => new Map<string, number>());
const counted = vi.hoisted(() => new Set<string>());
const isBlocked = vi.hoisted(() => vi.fn());

vi.mock('@tuturuuu/utils/api-proxy-rate-limiters', () => ({
  clearApiProxyGuardLimiterCache: () => {},
  forgetRateLimiters: () => {},
  getRateLimiters: async (
    prefix: string,
    profile: import('@tuturuuu/utils/api-proxy-guard').RateLimitProfile
  ) => {
    const windows = { minute: 60_000, hour: 3_600_000, day: 86_400_000 };
    const limiters = (kind: keyof typeof profile) =>
      profile[kind].map(({ limit, window }) => ({
        window,
        limiter: {
          limit: async (id: string) => {
            const now = Date.now();
            const duration = windows[window];
            const start = Math.floor(now / duration) * duration;
            const subject = `${prefix}:${kind}:${window}:${id}`;
            counted.add(subject);
            const key = `${subject}:${start}`;
            const count = (counters.get(key) ?? 0) + 1;
            counters.set(key, count);
            return {
              success: count <= limit,
              remaining: Math.max(limit - count, 0),
              limit,
              reset: start + duration,
            };
          },
        },
      }));
    return { get: limiters('get'), mutate: limiters('mutate') };
  },
}));

vi.mock('@tuturuuu/utils/abuse-protection/edge', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@tuturuuu/utils/abuse-protection/edge')
  >()),
  isIPBlockedEdge: isBlocked,
  readEdgeAbuseProtectionControls: async () => ({
    rateLimitsEnabled: true,
    ipBlockingEnabled: true,
  }),
}));

vi.mock('@tuturuuu/utils/required-mfa-runtime', () => ({
  enforceRequiredMfaRequest: async (
    request: NextRequest,
    _bearer: unknown,
    options?: { onVerifiedSessionActor?: (id: string) => void }
  ) => {
    // Fixture for the MFA guard's verified browser session listener.
    const id = request.cookies.get('fixture-verified-user')?.value;
    if (id) options?.onVerifiedSessionActor?.(id);
    return null;
  },
}));

vi.mock('@/lib/api-cost-identity', () => ({
  resolveApiCostIdentity: async (request: NextRequest) => ({
    userId: request.cookies.get('fixture-verified-user')?.value,
  }),
}));

vi.mock('@tuturuuu/storage-core/security-budget-policy', async (original) => {
  const policy =
    await original<
      typeof import('@tuturuuu/storage-core/security-budget-policy')
    >();
  return {
    ...policy,
    getSecurityBudgetPolicy: async () => policy.FREE_SECURITY_BUDGET_POLICY,
  };
});

vi.mock('@tuturuuu/storage-core/security-budget', () => ({
  isSecurityEgressEnforcementEnabled: () => true,
  reserveSecurityBudget: async (dimensions: [string, number, number][]) => {
    const counts = dimensions.map(([key, delta, limit]) => ({
      key,
      limit,
      count: (counters.get(key) ?? 0) + delta,
    }));
    if (counts.some(({ count, limit }) => count > limit)) return [0, 1];
    for (const { count, key } of counts) counters.set(key, count);
    return [1, 0];
  },
}));

const CALLBACK = '/api/auth/callback';
const RETURN = '/api/v1/auth/cross-app-return';
const EXCHANGE = '/api/v1/auth/app-token/exchange';
const HANDOFFS = [
  '/api/auth/verify-app-token',
  '/api/v1/auth/colab/verify',
  '/api/v1/auth/cross-app-token/verify',
  '/api/v1/auth/cross-app-session/refresh',
  '/api/v1/auth/app-token/userinfo',
  '/api/v1/auth/app-token/introspect',
  '/api/v1/auth/app-token/revoke',
];
const VENUE_IP = '203.0.113.7';
const WORKER = {
  'cf-worker': 'tuturuuu.com',
  'cf-connecting-ip': '104.22.222.49',
  'user-agent': 'venue-worker',
};
const START = Date.UTC(2026, 0, 1);

function request(
  path: string,
  headers: Record<string, string> = {},
  body?: Record<string, unknown>
) {
  return new NextRequest(`https://tuturuuu.com${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      'cf-connecting-ip': VENUE_IP,
      ...(body
        ? { 'content-type': 'application/json', origin: 'https://tuturuuu.com' }
        : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

function exchangeRequest(headers = WORKER, secret = 'fixture-app-secret') {
  return request(EXCHANGE, headers, {
    appId: 'yoola',
    appSecret: secret,
    requestedScopes: ['external-projects:read'],
    token: 'fixture-handoff',
    workspaceId,
  });
}

async function ingress(req: NextRequest) {
  return (await guardApiCostAndCsrf(req, 'https://tuturuuu.com')) ?? proxy(req);
}

async function proxy(req: NextRequest) {
  const { guardApiProxyRequest } =
    await import('@tuturuuu/utils/api-proxy-guard');
  return guardApiProxyRequest(req, {
    additionalRoutePolicies: webProxyRoutePolicies(false),
    ...calendarPreferenceGuardOptions(req),
  });
}

describe('Web venue OAuth rate limiting', () => {
  registerExchangeTestSetup();

  beforeEach(async () => {
    vi.resetModules();
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('TRUSTED_PROXY', 'cloudflare');
    vi.stubEnv('API_PROXY_EDGE_TRUST_ENABLED', '0');
    vi.stubEnv('API_PROXY_SESSION_ACTOR_ENABLED', '1');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(START);
    counters.clear();
    counted.clear();
    isBlocked.mockReset().mockResolvedValue(null);
    mockRegisteredApp();
    const redis = (await getUpstashRestRedisClient())!;
    vi.mocked(redis.incrRateWindow).mockImplementation(
      async (key, duration) => {
        const start = Math.floor(Date.now() / duration) * duration;
        const partition = `${key}:${start}`;
        const n = (counters.get(partition) ?? 0) + 1;
        counters.set(partition, n);
        return { n, ttlMs: start + duration - Date.now() };
      }
    );
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('admits 1,000 visitors in ten minutes through OAuth and same-zone exchange', async () => {
    const unexpected: string[] = [];
    for (let visitor = 0; visitor < 1000; visitor++) {
      vi.setSystemTime(START + visitor * 600);
      for (const req of [
        request(CALLBACK),
        request('/api/v1/auth/login-view'),
        request(
          RETURN,
          { cookie: `fixture-verified-user=voter-${visitor}` },
          {}
        ),
        ...HANDOFFS.map((path) => request(path, WORKER, {})),
      ]) {
        const refusal = await ingress(req);
        if (refusal)
          unexpected.push(`${req.nextUrl.pathname}: ${refusal.status}`);
      }
      const exchange = exchangeRequest();
      const result = (await ingress(exchange)) ?? (await POST(exchange));
      if (result.status !== 200) unexpected.push(`exchange: ${result.status}`);
    }
    expect(unexpected).toEqual([]);
    const userBuckets = [...counted].filter((key) =>
      key.startsWith(
        'proxy:web:api:cross-app-return:authenticated:mutate:minute:user:'
      )
    );
    expect(userBuckets).toHaveLength(1000);
    expect(counted).toContain(
      'proxy:web:api:oauth-callback:anonymous:get:minute:ip:203.0.113.7'
    );
    expect(counted).toContain(
      'proxy:web:api:app-token-exchange:anonymous:mutate:minute:ip:unknown'
    );
  });

  it('bounds ingress even when Worker source, user agent, and credentials vary', async () => {
    const attempts = [];
    for (let i = 0; i <= 1200; i++) {
      const headers = {
        ...WORKER,
        'cf-connecting-ip': `2001:db8::${i.toString(16)}`,
        'x-forwarded-for': `2001:db8:1::${i.toString(16)}`,
        'x-tuturuuu-origin-auth': 'forged',
        'user-agent': `fixture-${i}`,
        cookie: `fixture-verified-user=voter-${i}`,
      };
      const req = exchangeRequest(headers, `invalid-${i}`);
      attempts.push((await proxy(req))?.status ?? null);
    }
    expect(attempts.indexOf(429)).toBe(1200);
    expect(counted).toContain(
      'proxy:web:api:app-token-exchange:anonymous:mutate:minute:ip:unknown'
    );
  });

  it('still checks the existing external Worker-zone block for exchange', async () => {
    isBlocked.mockImplementation(async (subject: string) =>
      subject === 'worker:blocked.example'
        ? { expiresAt: new Date(START + 60_000) }
        : null
    );
    const req = exchangeRequest({ ...WORKER, 'cf-worker': 'blocked.example' });
    const refusal = await proxy(req);
    expect(refusal?.status).toBe(429);
    expect(refusal?.headers.get('X-RateLimit-Policy')).toBe('proxy-ip-block');
  });

  it.each([
    { path: CALLBACK, allowed: 600 },
    { path: '/api/v1/another-read', allowed: 60 },
  ])(
    'rejects an over-budget burst on $path despite forged forwarding headers',
    async ({ path, allowed }) => {
      const attempts = [];
      for (let i = 0; i <= allowed; i++) {
        const forged = `2001:db8::${i.toString(16)}`;
        const response = await proxy(
          request(path, {
            'x-forwarded-for': forged,
            'x-real-ip': forged,
            'x-vercel-forwarded-for': forged,
          })
        );
        attempts.push(response?.status ?? null);
      }
      expect(attempts.indexOf(429)).toBe(allowed);
    }
  );

  it('keeps the handler admission and failure ceilings behind the proxy', async () => {
    for (let i = 0; i <= 600; i++) {
      const req = exchangeRequest();
      const response = (await proxy(req)) ?? (await POST(req));
      expect(response.status).toBe(i < 600 ? 200 : 429);
      if (response.status === 429)
        expect(response.headers.get('X-RateLimit-Limit')).toBe('600');
    }
    mocks.verifyExternalAppSecret.mockResolvedValue({
      ok: false,
      error: 'Invalid app credentials',
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (let i = 0; i <= 30; i++) {
      const req = exchangeRequest(
        { ...WORKER, 'cf-connecting-ip': `2001:db8::${i.toString(16)}` },
        `invalid-${i}`
      );
      const response = (await proxy(req)) ?? (await POST(req));
      expect(response.status).toBe(i < 30 ? 401 : 429);
    }
  });
});
