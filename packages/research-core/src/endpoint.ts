/** Hosts that never leave the machine; plain http is accepted only for these. */
export function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return (
    host === 'localhost' || host === '::1' || /^127(?:\.\d{1,3}){3}$/.test(host)
  );
}

/**
 * Normalizes an inference endpoint base URL, or returns null when it is not
 * one Research may call: https, or http on a loopback host only, with no
 * credentials, query or fragment. A bare `?` or `#` is refused too, because
 * the URL parser drops an empty query or fragment instead of reporting it.
 */
export function inferenceBaseUrl(baseUrl: string): string | null {
  if (/[?#]/.test(baseUrl)) return null;
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return null;
  }
  if (
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && isLoopbackHostname(url.hostname))) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    return null;
  return url.href.replace(/\/$/, '');
}
