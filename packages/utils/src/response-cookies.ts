type CookieWrite = {
  name: string;
  value: string;
  sameSite?: 'lax' | 'none' | 'strict' | boolean;
};

type ResponseWithCookies<TCookie extends CookieWrite> = {
  headers: Headers;
  cookies: { set(cookie: TCookie): unknown };
};

function setCookieName(header: string) {
  return header.slice(0, header.indexOf('=')).trim();
}

/**
 * Sets `cookies` on a Next.js response without losing `Set-Cookie` headers
 * that were appended to `response.headers` directly.
 *
 * Next.js keeps its own map of response cookies and rebuilds every
 * `Set-Cookie` header from it on each `response.cookies.set`. A header copied
 * from another response is not in that map, so the next write drops it. A
 * renewed session travels that way, and losing it leaves the browser with a
 * refresh token that was already used.
 *
 * Each cookie replaces every earlier header of the same name.
 */
export function setResponseCookies<
  TCookie extends CookieWrite,
  TResponse extends ResponseWithCookies<TCookie>,
>(response: TResponse, cookies: readonly TCookie[]): TResponse {
  if (cookies.length === 0) return response;

  const names = new Set(cookies.map((cookie) => cookie.name));
  const kept = response.headers
    .getSetCookie()
    .filter((header) => !names.has(setCookieName(header)));
  for (const cookie of cookies) response.cookies.set(cookie);
  const written = response.headers
    .getSetCookie()
    .filter((header) => names.has(setCookieName(header)));

  response.headers.delete('set-cookie');
  for (const header of [...kept, ...written])
    response.headers.append('set-cookie', header);
  return response;
}
