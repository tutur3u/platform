import { resolveAppCredentialClientIp } from './abuse-protection/client-ip';
import type { ProxyRoutePolicy, RateLimitConfig } from './api-proxy-guard';
import { SHARED_EGRESS_AGGREGATE_MULTIPLIER } from './api-proxy-limiter-subjects';
import { parsePositiveIntEnv } from './positive-int-env';

const OAUTH_READ_LIMITS: RateLimitConfig[] = [
  { window: 'minute', duration: '1 m', limit: 600 },
  { window: 'hour', duration: '1 h', limit: 3600 },
  { window: 'day', duration: '1 d', limit: 15_000 },
];

// These endpoints consume a handoff or rotate a signed session. Preserve the
// direct per-source ceilings and use only the existing 20x egress ceiling for
// shared addresses where every satellite can present the same headers.
const HANDOFF_POSTS = [
  '/api/auth/verify-app-token',
  '/api/v1/auth/colab/verify',
  '/api/v1/auth/cross-app-token/verify',
  '/api/v1/auth/cross-app-session/refresh',
];

function appCredentialPolicy(
  operation: string,
  multiplier: number,
  allowRead = false
): ProxyRoutePolicy {
  const path = `/api/v1/auth/app-token/${operation}`;
  // Limit malformed bodies and rotating credentials before the handlers'
  // tighter fail-closed per-app limits. The budgets are per operation.
  const limits: RateLimitConfig[] = [
    { window: 'minute', duration: '1 m', limit: 240 * multiplier },
    { window: 'hour', duration: '1 h', limit: 2400 * multiplier },
    { window: 'day', duration: '1 d', limit: 8000 * multiplier },
  ];
  return {
    key: `app-token-${operation}`,
    matches: (req) =>
      (req.method === 'POST' ||
        (allowRead && (req.method === 'GET' || req.method === 'HEAD'))) &&
      req.nextUrl.pathname.replace(/\/$/u, '') === path,
    resolveRateLimitIp: resolveAppCredentialClientIp,
    rateLimits: { get: allowRead ? limits : [], mutate: limits },
  };
}

export const AUTH_PROXY_ROUTE_POLICIES: ProxyRoutePolicy[] = [
  {
    key: 'oauth-callback',
    matches: (req) =>
      (req.method === 'GET' || req.method === 'HEAD') &&
      /^\/api\/auth\/callback\/?$/u.test(req.nextUrl.pathname),
    sharedEgressAggregate: 1,
    rateLimits: {
      get: OAUTH_READ_LIMITS,
      mutate: [],
    },
  },
  {
    key: 'login-view',
    matches: (req) =>
      (req.method === 'GET' || req.method === 'HEAD') &&
      /^\/api\/v1\/auth\/login-view\/?$/u.test(req.nextUrl.pathname),
    sharedEgressAggregate: 1,
    rateLimits: { get: OAUTH_READ_LIMITS, mutate: [] },
  },
  {
    key: 'cross-app-return',
    matches: (req) =>
      /^\/api\/v1\/auth\/cross-app-return\/?$/u.test(req.nextUrl.pathname),
    sharedEgressAggregate: 1,
    rateLimits: {
      get: OAUTH_READ_LIMITS,
      mutate: [
        {
          window: 'minute',
          duration: '1 m',
          limit: parsePositiveIntEnv(
            'API_PROXY_CROSS_APP_RETURN_LIMIT_MINUTE',
            180
          ),
        },
        {
          window: 'hour',
          duration: '1 h',
          limit: parsePositiveIntEnv(
            'API_PROXY_CROSS_APP_RETURN_LIMIT_HOUR',
            2000
          ),
        },
        {
          window: 'day',
          duration: '1 d',
          limit: parsePositiveIntEnv(
            'API_PROXY_CROSS_APP_RETURN_LIMIT_DAY',
            10_000
          ),
        },
      ],
    },
  },
  ...HANDOFF_POSTS.map((path): ProxyRoutePolicy => ({
    key: `auth-handoff:${path}`,
    matches: (req) =>
      req.method === 'POST' &&
      req.nextUrl.pathname.replace(/\/$/u, '') === path,
    sharedEgressAggregate: SHARED_EGRESS_AGGREGATE_MULTIPLIER,
    rateLimits: {
      get: [],
      mutate: [
        { window: 'minute', duration: '1 m', limit: 30 },
        { window: 'hour', duration: '1 h', limit: 120 },
        { window: 'day', duration: '1 d', limit: 600 },
      ],
    },
  })),
  appCredentialPolicy('exchange', 5),
  appCredentialPolicy('userinfo', 5, true),
  appCredentialPolicy('introspect', 5),
  appCredentialPolicy('revoke', 1),
];
