export const LMS_ORIGIN = 'https://tuturuuu.com';
export const LMS_BASE = '/lms';
export const LMS_PRODUCTS_PATH = '/products/lms';
export const LEARN_ORIGIN = 'https://learn.tuturuuu.com';
export const TEACH_ORIGIN = 'https://teach.tuturuuu.com';

const DEFAULT_CSP_REPORT_PATH = '/api/csp-report';

function buildFixedOriginUrl(
  origin: string,
  pathname: string,
  search: string
): URL {
  const dest = new URL(origin);
  const sanitized = pathname.replace(/\\/gu, '/').replace(/^\/+/u, '/');
  dest.pathname = sanitized.startsWith('/') ? sanitized : `/${sanitized}`;
  dest.search = search;
  return dest;
}

function isExcludedAreaSubpath(
  subpath: string,
  cspReportPath: string
): boolean {
  if (subpath === cspReportPath || subpath.startsWith(`${cspReportPath}/`)) {
    return true;
  }
  const candidates = [subpath];
  try {
    candidates.push(decodeURIComponent(subpath));
  } catch {
    // Keep raw subpath checks when percent-encoding is malformed.
  }
  for (const candidate of candidates) {
    const segments = candidate.replace(/\\/gu, '/').split('/').filter(Boolean);
    for (const segment of segments) {
      const lower = segment.toLowerCase();
      if (
        lower === 'api' ||
        lower === 'assets' ||
        lower === 'build-info' ||
        lower.startsWith('verify-token')
      ) {
        return true;
      }
    }
  }
  return false;
}

export function lmsStopgapDestination(
  url: URL,
  method: string,
  cspReportPath = DEFAULT_CSP_REPORT_PATH
): URL | null {
  if (method !== 'GET' && method !== 'HEAD') return null;
  if (url.origin !== LMS_ORIGIN) return null;
  if (url.pathname !== LMS_BASE && !url.pathname.startsWith(`${LMS_BASE}/`)) {
    return null;
  }

  const rest = url.pathname.slice(LMS_BASE.length);
  if (rest === '' || rest === '/') {
    return buildFixedOriginUrl(LMS_ORIGIN, LMS_PRODUCTS_PATH, url.search);
  }
  if (rest === '/vi' || rest === '/vi/') {
    return buildFixedOriginUrl(
      LMS_ORIGIN,
      `/vi${LMS_PRODUCTS_PATH}`,
      url.search
    );
  }
  if (rest === '/learn' || rest.startsWith('/learn/')) {
    const subpath = rest.slice('/learn'.length) || '/';
    if (isExcludedAreaSubpath(subpath, cspReportPath)) return null;
    return buildFixedOriginUrl(LEARN_ORIGIN, subpath, url.search);
  }
  if (rest === '/teach' || rest.startsWith('/teach/')) {
    const subpath = rest.slice('/teach'.length) || '/';
    if (isExcludedAreaSubpath(subpath, cspReportPath)) return null;
    return buildFixedOriginUrl(TEACH_ORIGIN, subpath, url.search);
  }
  return null;
}

export function lmsArea(path: string): 'TEACH' | 'LEARN' | undefined {
  const [, , area] = path.split('/', 3);
  if (area === 'teach') return 'TEACH';
  if (area === 'learn') return 'LEARN';
  return undefined;
}

export function lmsLoginDestination(next: string | null): URL {
  const target = new URL(LMS_BASE, LMS_ORIGIN);
  if (next?.startsWith('/') && !next.startsWith('//') && !next.includes('\\')) {
    const requested = new URL(next, LMS_ORIGIN);
    if (
      requested.origin === LMS_ORIGIN &&
      (requested.pathname === LMS_BASE ||
        requested.pathname.startsWith(`${LMS_BASE}/`)) &&
      requested.pathname !== `${LMS_BASE}/login`
    ) {
      target.pathname = requested.pathname;
      target.search = requested.search;
    }
  }
  const verify = new URL('/verify-token', LMS_ORIGIN);
  verify.searchParams.set('nextUrl', target.pathname + target.search);
  const login = new URL('/login', LMS_ORIGIN);
  login.searchParams.set('returnUrl', verify.href);
  return login;
}
