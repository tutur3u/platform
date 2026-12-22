import { LumenError } from '../errors';

export type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/**
 * Options every request that carries a secret is sent with: no redirects, so a
 * credential is never replayed elsewhere, and no request dumping, even if
 * BUN_CONFIG_VERBOSE_FETCH is set in the environment.
 */
export function secureInit(init: RequestInit = {}) {
  return { ...init, redirect: 'error' as const, verbose: false };
}

/**
 * A `fetch` that can only reach HTTPS hosts the caller allows. Of a failed
 * response only the status survives: error bodies can repeat the credential that
 * was sent, so they are dropped before any library can keep or log them.
 */
export function pinnedFetch(isAllowedHost: (host: string) => boolean, base: Fetch = fetch): Fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.protocol !== 'https:' || url.username || url.password || !isAllowedHost(url.host)) {
      throw new LumenError('blocked_host', 502, 'Refused to connect to an unexpected address');
    }
    let response: Response;
    try {
      response = await base(input, secureInit(init));
    } catch (error) {
      // Only the kind of failure is kept: a message can quote the request.
      const failure = new Error('Network request failed');
      if (error instanceof Error) failure.name = error.name;
      throw failure;
    }
    if (response.ok) return response;
    const retryAfter = response.headers.get('retry-after');
    return new Response(null, {
      status: response.status,
      headers: retryAfter && /^\d{1,6}$/.test(retryAfter) ? { 'retry-after': retryAfter } : {},
    });
  };
}
