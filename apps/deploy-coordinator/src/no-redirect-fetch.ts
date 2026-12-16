// The Workers runtime (workerd) accepts only `redirect: 'follow'` or
// `'manual'`; `'error'` makes fetch throw before any request is sent. Calls
// that must never follow a redirect use `'manual'` and treat any redirect
// response as a failure, so a moved or spoofed endpoint fails closed.

/** Whether a `redirect: 'manual'` response is a redirect rather than a result. */
export function isRedirectResponse(response: Response): boolean {
  return (
    response.type === 'opaqueredirect' ||
    response.redirected ||
    response.status === 0 ||
    (response.status >= 300 && response.status < 400)
  );
}

/**
 * Fetches without following redirects. Resolves to `null` when the server
 * answered with a redirect; the caller treats that as a failure.
 */
export async function fetchWithoutRedirect(
  fetcher: typeof fetch,
  url: string,
  init: Omit<RequestInit, 'redirect'> = {}
): Promise<Response | null> {
  const response = await fetcher(url, { ...init, redirect: 'manual' });
  return isRedirectResponse(response) ? null : response;
}
