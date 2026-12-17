import type { LiveServingPlatform } from '../tech-stack.ts';

const SHA = /^[a-f0-9]{40}$/;
const CF_ACCESS_LOGIN =
  /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com\/cdn-cgi\/access\/login\//i;
const GATEWAY_FAMILY = /^[a-z0-9-]{1,48}$/;

const APP_NAME_ALIASES: Readonly<Record<string, readonly string[]>> = {
  admin: ['admin', 'infrastructure'],
  'docs-app': ['docs-app', 'docs'],
  hive: ['hive', 'worlds'],
  mind: ['mind', 'worlds'],
  rewise: ['rewise', 'web'],
  storefront: ['storefront', 'store'],
};

export type SingleProbeClassification = {
  platform: LiveServingPlatform;
  commit: string | null;
  builtAt: string | null;
  status: number | null;
  gatewayFamily: string | null;
};

export function validIso(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function matchesExpectedApp(appName: string, expectedApp: string): boolean {
  const normalized = appName.trim().toLowerCase();
  if (!normalized) return true;
  if (normalized === expectedApp) return true;
  const aliases = APP_NAME_ALIASES[expectedApp];
  return Boolean(aliases?.includes(normalized));
}

function unreachable(status: number | null): SingleProbeClassification {
  return {
    platform: 'unreachable',
    commit: null,
    builtAt: null,
    status,
    gatewayFamily: null,
  };
}

/**
 * Classify one `/api/build-info` (or apex root for marketing) response into
 * `{ platform, commit, builtAt }`. Never returns headers, tokens, or raw body.
 */
export function classifyStackBuildInfo(
  status: number,
  headers: Headers,
  body: string,
  expectedApp: string,
  isApexPath: boolean
): SingleProbeClassification {
  const isJson = (headers.get('content-type') ?? '')
    .toLowerCase()
    .includes('json');
  let commit: string | null = null;
  let builtAt: string | null = null;
  let appName: string | null = null;
  if (isJson && body.length > 0) {
    try {
      const parsed = JSON.parse(body) as Record<string, unknown> | null;
      if (parsed && typeof parsed === 'object') {
        const rawCommit = parsed.commitHash ?? parsed.commit;
        if (typeof rawCommit === 'string' && SHA.test(rawCommit)) {
          commit = rawCommit;
        }
        builtAt = validIso(parsed.builtAt);
        if (typeof parsed.appName === 'string' && parsed.appName.trim()) {
          appName = parsed.appName.trim();
        }
      }
    } catch {
      commit = null;
      builtAt = null;
      appName = null;
    }
  }
  const rawFamily = headers.get('x-gateway-family')?.trim() ?? '';
  const gatewayFamily = GATEWAY_FAMILY.test(rawFamily) ? rawFamily : null;
  const isCloudflare =
    (headers.get('server') ?? '').trim().toLowerCase() === 'cloudflare';
  const hasVercel = Boolean(headers.get('x-vercel-id')?.trim());

  // Marketing is served at the apex root via GATEWAY_MARKETING_GROUPS: a 200
  // Cloudflare response without a Web OpenNext gateway family confirms the
  // apex root target; commit/builtAt are borrowed from marketing.tuturuuu.com.
  if (isApexPath && expectedApp === 'marketing') {
    if (hasVercel) {
      return {
        platform: 'vercel',
        commit: null,
        builtAt: null,
        status,
        gatewayFamily: null,
      };
    }
    if (gatewayFamily) return unreachable(status);
    if (status === 200 && isCloudflare) {
      return {
        platform: 'workers',
        commit: null,
        builtAt: null,
        status,
        gatewayFamily: null,
      };
    }
    return unreachable(status);
  }

  // On an apex mount path, a response from Web's gateway family means the app
  // is not mounted on that path yet, except for Web itself and /mira (rewise),
  // which Web intentionally serves with 200 JSON build-info.
  const webServesTarget =
    expectedApp === 'web' ||
    (expectedApp === 'rewise' && status === 200 && isJson);
  if (isApexPath && !webServesTarget && gatewayFamily) {
    return unreachable(status);
  }
  if (appName && !matchesExpectedApp(appName, expectedApp)) {
    // Subdomain Workers that proxy /api/build-info to Web still prove they run
    // on Cloudflare Workers, while their own commit remains unverified.
    if (
      !isApexPath &&
      !hasVercel &&
      isCloudflare &&
      status === 200 &&
      appName.toLowerCase() === 'web'
    ) {
      return {
        platform: 'workers',
        commit: null,
        builtAt: null,
        status,
        gatewayFamily: null,
      };
    }
    return unreachable(status);
  }
  if (hasVercel) {
    if (isApexPath && expectedApp !== 'web' && status !== 200) {
      return unreachable(status);
    }
    return {
      platform: 'vercel',
      commit,
      builtAt,
      status,
      gatewayFamily: null,
    };
  }
  if (status === 200 && isCloudflare && isJson) {
    return {
      platform: 'workers',
      commit,
      builtAt,
      status,
      gatewayFamily: webServesTarget ? gatewayFamily : null,
    };
  }
  const workerVersion = headers.get('x-tuturuuu-worker-version')?.trim() ?? '';
  const runtime = headers.get('x-tuturuuu-runtime')?.trim() ?? '';
  const guardReason = headers.get('x-tuturuuu-guard-reason')?.trim() ?? '';
  const gatewayCache = headers.get('x-gateway-cache')?.trim() ?? '';
  const location = headers.get('location')?.trim() ?? '';
  if (
    status === 401 &&
    isCloudflare &&
    (Boolean(workerVersion) ||
      runtime === 'native' ||
      Boolean(guardReason) ||
      gatewayCache === 'MOUNT')
  ) {
    return {
      platform: 'workers',
      commit: null,
      builtAt: null,
      status,
      gatewayFamily: null,
    };
  }
  if (
    status === 302 &&
    isCloudflare &&
    CF_ACCESS_LOGIN.test(location) &&
    (!isApexPath || gatewayCache === 'MOUNT')
  ) {
    return {
      platform: 'workers',
      commit: null,
      builtAt: null,
      status,
      gatewayFamily: null,
    };
  }
  if (
    !isApexPath &&
    status === 503 &&
    isCloudflare &&
    Boolean(headers.get('x-hive-maintenance')?.trim())
  ) {
    return {
      platform: 'workers',
      commit: null,
      builtAt: null,
      status,
      gatewayFamily: null,
    };
  }
  return unreachable(status);
}

/**
 * Classify one Web gateway family probe response (`x-gateway-family` +
 * `x-tuturuuu-build`, plus optional `/api/build-info` JSON body). Fails closed
 * when the gateway family header disagrees with `expectedFamily` or when
 * header and body commits conflict.
 */
export function classifyWebFamilyProbe(
  status: number,
  headers: Headers,
  body: string,
  expectedFamily: string
): SingleProbeClassification {
  const hasVercel = Boolean(headers.get('x-vercel-id')?.trim());
  if (hasVercel) {
    return {
      platform: 'vercel',
      commit: null,
      builtAt: null,
      status,
      gatewayFamily: null,
    };
  }
  const isCloudflare =
    (headers.get('server') ?? '').trim().toLowerCase() === 'cloudflare';
  const rawFamily = headers.get('x-gateway-family')?.trim() ?? '';
  if (
    !isCloudflare ||
    !GATEWAY_FAMILY.test(rawFamily) ||
    rawFamily !== expectedFamily ||
    status < 200 ||
    status >= 500
  ) {
    return unreachable(status);
  }
  const rawHeaderCommit = headers.get('x-tuturuuu-build')?.trim() ?? '';
  const headerCommit = SHA.test(rawHeaderCommit) ? rawHeaderCommit : null;

  const isJson = (headers.get('content-type') ?? '')
    .toLowerCase()
    .includes('json');
  let jsonCommit: string | null = null;
  let builtAt: string | null = null;
  if (status === 200 && isJson && body.length > 0) {
    try {
      const parsed = JSON.parse(body) as Record<string, unknown> | null;
      if (parsed && typeof parsed === 'object') {
        const appName =
          typeof parsed.appName === 'string' ? parsed.appName.trim() : '';
        if (appName && !matchesExpectedApp(appName, 'web')) {
          return unreachable(status);
        }
        const rawCommit = parsed.commitHash ?? parsed.commit;
        if (typeof rawCommit === 'string' && SHA.test(rawCommit)) {
          jsonCommit = rawCommit;
        }
        builtAt = validIso(parsed.builtAt);
      }
    } catch {
      jsonCommit = null;
      builtAt = null;
    }
  }

  const commit =
    headerCommit && jsonCommit && headerCommit !== jsonCommit
      ? null
      : (headerCommit ?? jsonCommit);
  return {
    platform: 'workers',
    commit,
    builtAt,
    status,
    gatewayFamily: expectedFamily,
  };
}
