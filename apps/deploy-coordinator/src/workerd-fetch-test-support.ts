// Wraps a test fetch so it rejects request options the Workers runtime
// (workerd) rejects: its fetch accepts only `redirect: 'follow'` or `'manual'`
// and throws a TypeError for `'error'` before sending anything.
export function workerdFetch(
  inner: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
): typeof fetch & { redirectModes: Array<string | undefined> } {
  const redirectModes: Array<string | undefined> = [];
  const fetcher = async (input: RequestInfo | URL, init?: RequestInit) => {
    redirectModes.push(init?.redirect);
    if (
      init?.redirect !== undefined &&
      init.redirect !== 'follow' &&
      init.redirect !== 'manual'
    ) {
      throw new TypeError(
        `Invalid redirect value, must be one of "follow" or "manual" ("error" won't be implemented since it does not make sense at the edge; use "manual" and check the response status code).`
      );
    }
    return inner(input, init);
  };
  return Object.assign(fetcher as typeof fetch, { redirectModes });
}

/** A response shaped like workerd's answer to a manual-mode redirect. */
export function opaqueRedirect(): Response {
  const response = new Response(null, { status: 200 });
  Object.defineProperties(response, {
    type: { value: 'opaqueredirect' },
    status: { value: 0 },
    ok: { value: false },
  });
  return response;
}
