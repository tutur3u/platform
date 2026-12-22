import { LumenError } from '../errors';
import { type Fetch, secureInit } from '../net/pinned-fetch';

/**
 * A `fetch` that only reaches the configured local server: the same origin, under the
 * base URL's path or Ollama's own `/api/` routes. No redirects are followed, and of a
 * failed response only the status is kept.
 */
export function localFetch(baseURL: string, base: Fetch = fetch): Fetch {
  const root = new URL(baseURL);
  const prefix = root.pathname.replace(/\/+$/, '');
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const allowedPath = url.pathname === prefix || url.pathname.startsWith(`${prefix}/`) || url.pathname.startsWith('/api/');
    if (url.origin !== root.origin || url.username || url.password || !allowedPath) {
      throw new LumenError('blocked_host', 502, 'Refused to connect to an unexpected address');
    }
    let response: Response;
    try {
      response = await base(input, secureInit(init));
    } catch (error) {
      const failure = new Error('Network request failed');
      if (error instanceof Error) failure.name = error.name;
      throw failure;
    }
    if (response.ok) return response;
    return new Response(null, { status: response.status });
  };
}
