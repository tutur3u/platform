/**
 * True when a browser says another site sent this session-minting POST. An
 * attacker's own token would otherwise sign the visitor in to the attacker's
 * account; no cookie is needed for that, so the cookie-based CSRF check does
 * not see it.
 *
 * - Browsers send Sec-Fetch-Site: only the app's own page is accepted.
 * - Older browsers send only Origin. JSON needs a preflight across origins,
 *   and a plain form cannot send it, so a non-JSON body is refused.
 * - Neither header means no browser (a server-side proxy call): accepted.
 */
export function isCrossSiteSessionRequest(headers: Headers): boolean {
  const site = headers.get('sec-fetch-site');
  if (site !== null) return site.trim().toLowerCase() !== 'same-origin';
  if (headers.get('origin') === null) return false;

  const contentType = headers.get('content-type')?.split(';', 1)[0];
  return contentType?.trim().toLowerCase() !== 'application/json';
}
