import { verifyLiveSession } from '@tuturuuu/meet-core/features/live-assistant/token';

export interface ParleyLiveConnectMounts {
  readonly rootHosts: readonly string[];
  readonly mountHosts: readonly string[];
  readonly basePath?: string;
}

export interface ParleyLiveDurableObjectId {
  toString(): string;
  readonly name?: string;
}

export interface ParleyLiveDurableObjectStub {
  fetch(
    input: string,
    init?: {
      method?: string;
      headers?: Record<string, string>;
    }
  ): Promise<unknown>;
}

export interface ParleyLiveDurableObjectNamespace {
  idFromName(name: string): ParleyLiveDurableObjectId;
  get(id: ParleyLiveDurableObjectId): ParleyLiveDurableObjectStub;
}

export interface ParleyLiveConnectEnv {
  MEET_LIVE?: ParleyLiveDurableObjectNamespace;
  MEET_REALTIME_TOKEN_SECRET?: string;
}

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' } as const;

/**
 * Resolves the app-relative path for an admitted Parley host or apex mount.
 * Returns `null` for unadmitted hosts or non-matching mount prefixes so unknown
 * hosts can never reach the `/live-connect` upgrade boundary.
 */
export function resolveAdmittedParleyPath(
  url: URL,
  mounts: ParleyLiveConnectMounts
): string | null {
  const host = url.hostname.toLowerCase();
  if (mounts.rootHosts.some((candidate) => candidate.toLowerCase() === host)) {
    return url.pathname;
  }
  const basePath = (mounts.basePath ?? '/parley').replace(/\/+$/u, '');
  if (
    basePath &&
    mounts.mountHosts.some((candidate) => candidate.toLowerCase() === host)
  ) {
    if (url.pathname === basePath) return '/';
    if (url.pathname.startsWith(`${basePath}/`)) {
      return url.pathname.slice(basePath.length);
    }
  }
  return null;
}

/**
 * Intercepts authenticated Parley Live WebSocket upgrades on `/live-connect`
 * (and `/parley/live-connect` when mounted on `tuturuuu.com`) before the Start
 * bridge handler runs. Returns `null` for all other paths or unadmitted hosts.
 */
export function handleParleyLiveConnect(
  request: Request,
  env: ParleyLiveConnectEnv,
  mounts: ParleyLiveConnectMounts
): Promise<Response> | Response | null {
  const url = new URL(request.url);
  const path = resolveAdmittedParleyPath(url, mounts);
  if (path !== '/live-connect') return null;

  if (
    request.method !== 'GET' ||
    request.headers.get('Origin') !== url.origin ||
    request.headers.get('Upgrade')?.toLowerCase() !== 'websocket'
  ) {
    return new Response('Forbidden', {
      status: 403,
      headers: NO_STORE_HEADERS,
    });
  }

  const protocols =
    request.headers
      .get('Sec-WebSocket-Protocol')
      ?.split(',')
      .map((value) => value.trim())
      .filter(Boolean) ?? [];
  if (!protocols.includes('meet-live')) {
    return new Response('Invalid protocol', {
      status: 400,
      headers: NO_STORE_HEADERS,
    });
  }

  const token =
    protocols.find((value) => value.startsWith('auth.'))?.slice(5) ?? '';
  const secret = env.MEET_REALTIME_TOKEN_SECRET?.trim() ?? '';
  if (!token || !secret) {
    return new Response('Unauthorized', {
      status: 401,
      headers: NO_STORE_HEADERS,
    });
  }

  const claims = verifyLiveSession(token, secret);
  if (claims?.app !== 'parley' || !claims.sessionId) {
    return new Response('Unauthorized', {
      status: 401,
      headers: NO_STORE_HEADERS,
    });
  }

  if (!env.MEET_LIVE) {
    return new Response('Service Unavailable', {
      status: 503,
      headers: NO_STORE_HEADERS,
    });
  }

  const forwardedHeaders: Record<string, string> = {};
  request.headers.forEach((value, name) => {
    const lower = name.toLowerCase();
    if (lower === 'cookie' || lower === 'authorization') return;
    forwardedHeaders[lower] = value;
  });
  return env.MEET_LIVE.get(env.MEET_LIVE.idFromName(claims.sessionId)).fetch(
    request.url,
    {
      method: 'GET',
      headers: forwardedHeaders,
    }
  ) as Promise<Response>;
}
