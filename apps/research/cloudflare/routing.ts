export const RESEARCH_ORIGIN = 'https://tuturuuu.com';
export const RESEARCH_BASE = '/research';
export const RESEARCH_LOCALES = ['en', 'vi'] as const;
export type ResearchLocale = (typeof RESEARCH_LOCALES)[number];

export function isResearchLocale(value: unknown): value is ResearchLocale {
  return value === 'en' || value === 'vi';
}

/** Whether a public path belongs to the Research mount. */
export function ownsResearchPath(pathname: string): boolean {
  return pathname === RESEARCH_BASE || pathname.startsWith(`${RESEARCH_BASE}/`);
}

/**
 * A path relative to the Research mount: the mount prefix comes off only as
 * a whole segment, so a workspace handle such as `researchlab` keeps its
 * name.
 */
export function stripResearchBase(pathname: string): string {
  return ownsResearchPath(pathname)
    ? pathname.slice(RESEARCH_BASE.length)
    : pathname;
}

/**
 * Same-origin Research path to return to after sign-in. Anything outside the
 * mount, protocol-relative, or carrying control characters falls back to the
 * mount itself, so the login handoff cannot become an open redirect.
 */
export function safeResearchReturnPath(raw: string | null): string {
  if (!raw?.startsWith('/') || raw.startsWith('//')) return RESEARCH_BASE;
  if (raw.includes('\\') || /[\u0000-\u001f]/u.test(raw)) return RESEARCH_BASE;
  const url = new URL(raw, RESEARCH_ORIGIN);
  if (url.origin !== RESEARCH_ORIGIN || !ownsResearchPath(url.pathname)) {
    return RESEARCH_BASE;
  }
  if (url.pathname === `${RESEARCH_BASE}/login`) return RESEARCH_BASE;
  return `${url.pathname}${url.search}`;
}

/** Central sign-in, returning to the requested Research path. */
export function researchLoginDestination(next: string | null): URL {
  const verify = new URL('/verify-token', RESEARCH_ORIGIN);
  verify.searchParams.set('nextUrl', safeResearchReturnPath(next));
  const login = new URL('/login', RESEARCH_ORIGIN);
  login.searchParams.set('returnUrl', verify.href);
  return login;
}
