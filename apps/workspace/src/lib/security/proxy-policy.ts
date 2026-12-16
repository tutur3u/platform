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

export const SCANNER_PATH_PATTERN =
  /(wp-admin|wp-login\.php|xmlrpc\.php|phpmyadmin|adminer|\.env|\.git|boaform|server-status|cgi-bin|vendor\/phpunit|actuator|jenkins|hudson|\/shell|\/debug)/i;

export const RATE_LIMIT_DIAGNOSTIC_HEADER_NAMES = [
  'Retry-After',
  'X-Proxy-Block-Reason',
  'X-RateLimit-Caller-Class',
  'X-RateLimit-Limit',
  'X-RateLimit-Policy',
  'X-RateLimit-Remaining',
  'X-RateLimit-Reset',
  'X-RateLimit-Window',
  'X-Request-Id',
  'X-Vercel-Id',
  'CF-Ray',
] as const;

export const STAFF_RATE_LIMIT_WARNING = 'staff-debug-bypass';
export const STAFF_RATE_LIMIT_DEBUG_BYPASS = 'tuturuuu-staff';

export const CACHEABLE_AUTH_SHELL_PATHS = new Set(['/add-account', '/login']);
export const AUTH_SHELL_BROWSER_CACHE_CONTROL =
  'public, max-age=0, must-revalidate';
export const AUTH_SHELL_CDN_CACHE_CONTROL =
  'public, max-age=86400, stale-while-revalidate=604800';

export function prependLocalePrefix(
  path: string,
  localePrefix: string
): string {
  if (!localePrefix) {
    return path;
  }

  return path === '/' ? localePrefix : `${localePrefix}${path}`;
}

export const OFFLINE_FALLBACK_PATH = '/~offline';
export const BROWSER_STATE_RECOVERY_PATH = '/~recover-browser-state';
export const RESERVED_ROOT_SEGMENT_PREFIX = '~';
export const BLOCKED_ROOT_SEGMENT_PREFIX = '.';

export function isInternalTasksEntryPath({
  hasLocaleInPath,
  pathSegments,
  internalSlug,
}: {
  hasLocaleInPath: boolean;
  pathSegments: string[];
  internalSlug: string;
}) {
  const workspaceIndex = hasLocaleInPath ? 1 : 0;
  const workspaceSlug = pathSegments[workspaceIndex]?.toLowerCase();

  return (
    workspaceSlug === internalSlug &&
    pathSegments[workspaceIndex + 1] === 'tasks' &&
    pathSegments.length === workspaceIndex + 2
  );
}
