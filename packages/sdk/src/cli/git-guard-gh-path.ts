const API = 'https://api.github.com/';

/**
 * The decoded path a `gh api` endpoint reaches on api.github.com, without
 * query and outer slashes. `null` when it goes to another host, `undefined`
 * when the address cannot be read. Like gh, an endpoint with `://` is a full
 * address and everything else is a path.
 */
export function githubApiPath(endpoint: string) {
  // URL drops or turns these where gh does not, so no reading is safe.
  if (/[\p{Cc}\\]/u.test(endpoint)) return undefined;
  try {
    const url = new URL(
      endpoint.includes('://') ? endpoint : API + endpoint.replace(/^\/+/u, '')
    );
    const host = url.hostname.toLowerCase().replace(/\.$/u, '');
    if (host !== 'api.github.com') return null;
    return decodeURIComponent(url.pathname)
      .replace(/^\/+/u, '')
      .replace(/\/+$/u, '');
  } catch {
    return undefined;
  }
}
