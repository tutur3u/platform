/**
 * `@tuturuuu/satellite/i18n` locale data, safe in every environment. It has
 * no client directive, so in a React Server Components graph `routing`,
 * `supportedLocales` and `defaultLocale` stay real values instead of client
 * references (server code such as `i18n/request.ts` reads them).
 */
export const defaultLocale = 'en' as const;
export const supportedLocales = ['en', 'vi'] as const;
export type Locale = (typeof supportedLocales)[number];
/**
 * Satellite URLs carry no locale segment; the locale cookie selects it.
 * Proxies that pass `routing` to the next-intl middleware redirect a
 * prefixed path to its unprefixed address.
 */
export const routing = {
  locales: supportedLocales,
  defaultLocale,
  localePrefix: 'never' as const,
  // The middleware would build a Link header from X-Forwarded-Host.
  alternateLinks: false,
};

const isLocale = (value: string): value is Locale =>
  (supportedLocales as readonly string[]).includes(value);

// A leading run of slashes, backslashes or controls after the first slash.
const NETWORK_PATH = /^\/[\u0000-\u0020]*[/\\][\u0000-\u0020/\\]*/u;

/** `href` without a leading locale segment, never as a network-path reference. */
export function unprefixedPath(href: string) {
  const rest = href.replace(/^\/(?:en|vi)(?=[/?#]|$)/u, '');
  const path = rest.startsWith('/') ? rest : `/${rest}`;
  return path.replace(NETWORK_PATH, '/');
}

/**
 * The address of an app path in `locale`, or `null` for a path that is not
 * app-relative. Paths in the current locale are unprefixed. A path in
 * another supported locale keeps that locale's prefix once; it must load as
 * a document so the proxy switches the locale cookie and redirects to the
 * unprefixed address.
 */
export function localizedPath(href: string, locale: string, current?: string) {
  if (!href.startsWith('/') || NETWORK_PATH.test(href)) return null;
  const path = unprefixedPath(href);
  if (current === undefined || locale === current || !isLocale(locale))
    return { path, switchesLocale: false };
  const suffix =
    path === '/' ? '' : /^\/[?#]/u.test(path) ? path.slice(1) : path;
  return { path: `/${locale}${suffix}`, switchesLocale: true };
}

/** `localizedPath` as an href; other hrefs pass through unchanged. */
export function localize(href: string, locale: string, current?: string) {
  return localizedPath(href, locale, current)?.path ?? href;
}
