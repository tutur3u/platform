import type {
  ProxyRoutePolicy,
  RateLimitProfile,
} from '@tuturuuu/utils/api-proxy-guard';

export const EMAIL_ROUTE_WORKSPACE_PATTERN =
  /^\/api\/v1\/workspaces\/([^/]+)\/(?:users\/[^/]+\/follow-up|user-groups\/[^/]+\/group-checks\/[^/]+\/email)(?:\/|$)/;

export const EMAIL_RATE_LIMIT_OVERRIDE_SECRET_NAMES = [
  'EMAIL_RATE_LIMIT_MINUTE',
  'EMAIL_RATE_LIMIT_HOUR',
  'EMAIL_RATE_LIMIT_DAY',
  'EMAIL_RATE_LIMIT_USER_MINUTE',
  'EMAIL_RATE_LIMIT_USER_HOUR',
  'EMAIL_RATE_LIMIT_RECIPIENT_HOUR',
  'EMAIL_RATE_LIMIT_RECIPIENT_DAY',
  'EMAIL_RATE_LIMIT_IP_MINUTE',
  'EMAIL_RATE_LIMIT_IP_HOUR',
] as const;

const EMAIL_RATE_LIMIT_OVERRIDE_PROXY_RATE_LIMITS = {
  get: [],
  mutate: [
    { window: 'minute', limit: 30, duration: '1 m' },
    { window: 'hour', limit: 120, duration: '1 h' },
    { window: 'day', limit: 600, duration: '1 d' },
  ],
} satisfies RateLimitProfile;

export const EMAIL_RATE_LIMIT_OVERRIDE_ROUTE_POLICY: ProxyRoutePolicy = {
  key: 'email-rate-limit-override',
  matches: (req) => EMAIL_ROUTE_WORKSPACE_PATTERN.test(req.nextUrl.pathname),
  rateLimits: EMAIL_RATE_LIMIT_OVERRIDE_PROXY_RATE_LIMITS,
};

export function resolveConfiguredOrigin(value?: string) {
  if (!value) {
    return null;
  }
  const [firstValue] = value
    .split(/[,\n]/u)
    .map((entry) => entry.trim())
    .filter(Boolean);

  if (!firstValue) {
    return null;
  }
  const normalized = /^[a-z]+:\/\//iu.test(firstValue)
    ? firstValue
    : `https://${firstValue}`;
  try {
    return new URL(normalized).origin;
  } catch {
    return null;
  }
}

export function parsePositiveIntEnv(name: string, fallback: number): number {
  const rawValue = process.env[name];
  if (!rawValue) {
    return fallback;
  }

  const parsed = Number.parseInt(rawValue, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
