import type { NextConfig } from 'next';
import { modifyRouteRegex } from 'next/dist/lib/redirect-status';
import { getPathMatch } from 'next/dist/shared/lib/router/utils/path-match';
import { matchHas } from 'next/dist/shared/lib/router/utils/prepare-destination';

/**
 * The headers a config sends for one path. Next applies every matching rule in
 * order before the route handler runs; a later rule overwrites an earlier
 * rule's key, and a handler cannot replace a header the config already set.
 */
export async function finalHeadersOf(
  config: NextConfig,
  pathname: string,
  cookie?: string
) {
  const rules = (await config.headers?.()) ?? [];
  const headers = new Map<string, string>();

  for (const rule of rules) {
    // Mirrors buildCustomRoute in next/dist/server/lib/router-utils/filesystem.js.
    const match = getPathMatch(rule.source, {
      regexModifier: (regex) => modifyRouteRegex(regex),
      removeUnnamedParams: true,
      sensitive: false,
      strict: true,
    });
    if (match(pathname) === false) continue;
    const request = { headers: cookie ? { cookie } : {} };
    if (
      (rule.has || rule.missing) &&
      !matchHas(request as never, {}, rule.has, rule.missing)
    ) {
      continue;
    }

    for (const { key, value } of rule.headers) {
      headers.set(key.toLowerCase(), value);
    }
  }

  return headers;
}
