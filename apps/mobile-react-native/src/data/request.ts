const TIMEOUT_MS = 20_000;

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export type RawResponse = { status: number; headers: Headers; body: string };

/** The platform could not be reached, or did not answer in time. */
export class OfflineError extends Error {
  constructor() {
    super('offline');
    this.name = 'OfflineError';
  }
}

/**
 * The same limits as a `fetch` for the auth client, whose own requests have no
 * timeout and would otherwise wait forever on a stalled connection.
 */
export function boundedFetch(fetcher: Fetch): typeof fetch {
  return async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const { status, headers, body } = await send(fetcher, url, init ?? {});
    return new Response(body === '' ? null : body, { status, headers });
  };
}

/**
 * Sends one request and reads its whole body within the timeout. Cookies are
 * never sent or stored: the platform rejects native requests that carry them.
 */
export async function send(
  fetcher: Fetch,
  url: string,
  init: RequestInit
): Promise<RawResponse> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    const response = await fetcher(url, {
      ...init,
      credentials: 'omit',
      signal: abort.signal,
    });
    return {
      status: response.status,
      headers: response.headers,
      body: await response.text(),
    };
  } catch {
    throw new OfflineError();
  } finally {
    clearTimeout(timer);
  }
}
