import type { Fetch } from '../data/request';

/** Renewing a session, the second step and this device's sign-out. */
const allowed = [
  /^\/token\?grant_type=refresh_token$/,
  /^\/factors\/[\w-]+\/(?:challenge|verify)$/,
  /^\/logout\?scope=local$/,
];

/**
 * Lets the auth client reach its provider for those requests only. Everything
 * else, including the sign-in itself, belongs to the platform API.
 */
export function providerFetch(authUrl: string, fetcher: Fetch): Fetch {
  return async (url, init) => {
    const path = url.startsWith(authUrl) ? url.slice(authUrl.length) : '';
    if (
      init.method !== 'POST' ||
      !allowed.some((pattern) => pattern.test(path))
    ) {
      throw new Error('This request must go through the platform API');
    }
    return fetcher(url, init);
  };
}
