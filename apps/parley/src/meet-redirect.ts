/**
 * Where each Parley page lives in Meet, for retiring the standalone app.
 * Room codes and meeting ids carry over unchanged because both apps address
 * the same meetings; the locale prefix and the query string carry over too.
 */

const LOCALES = new Set(['en', 'vi']);
/** Authentication callbacks and APIs keep working until the Worker retires. */
const KEPT = new Set(['api', 'login', 'verify-token', 'access-denied']);
const SEGMENT = /^[A-Za-z0-9_-]{1,128}$/u;

/** Whether the Parley proxy sends pages to Meet; off unless set to `on`. */
export function parleyMeetRedirectEnabled(
  value: string | undefined = process.env.PARLEY_MEET_REDIRECT
) {
  return value?.trim().toLowerCase() === 'on';
}

/** The Meet path for a Parley page path, or null when it stays on Parley. */
export function parleyMeetPath(pathname: string): string | null {
  const parts = pathname.split('/').filter(Boolean);
  const locale = parts[0] && LOCALES.has(parts[0]) ? parts.shift() : undefined;
  const prefix = locale ? `/${locale}` : '';
  const [first, second, third, ...rest] = parts;
  if (first && KEPT.has(first)) return null;
  // Files (`robots.txt`, `_next` chunks) are not pages.
  if (first?.startsWith('_') || parts.at(-1)?.includes('.')) return null;
  const target = ((): string => {
    if (first === 'r' && second && SEGMENT.test(second)) {
      if (third === undefined) return `/r/${second}`;
      if (third === 'preview' && !rest.length) return `/r/${second}/preview`;
    }
    if (first === 'sessions') {
      if (second && second !== 'new' && SEGMENT.test(second) && !third)
        return `/personal/meetings/${second}`;
      return '/personal/meetings';
    }
    if (first === 'scenarios' || first === 'manage')
      return '/personal/meetings';
    return '/';
  })();
  return target === '/' ? prefix || '/' : `${prefix}${target}`;
}

/**
 * The Meet URL for a Parley request, with its query string, or null when the
 * request stays on Parley.
 */
export function parleyMeetRedirectUrl(
  url: URL,
  meetUrl: (path: string) => string
): URL | null {
  const path = parleyMeetPath(url.pathname);
  if (path === null) return null;
  const target = new URL(meetUrl(path));
  target.search = url.search;
  return target;
}
