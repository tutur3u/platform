import { isAppMounted, SHARED_APP_ORIGIN } from '@tuturuuu/utils/app-mounts';
import { WORKSPACE_HANDLE_REGEX } from '@tuturuuu/utils/workspace-handle-pattern';
import { type Locale, supportedLocales } from '@/i18n/routing';

export function wikiLegacyRedirectPath(pathname: string): string | null {
  const segments = pathname.slice(1).split('/');
  const locale = supportedLocales.includes(segments[0] as Locale)
    ? segments.shift()
    : undefined;
  const [workspace = '', section, ...tail] = segments;
  if (section !== 'wiki') return null;
  let handle: string;
  try {
    handle = decodeURIComponent(workspace).toLowerCase();
  } catch {
    return null;
  }
  if (!WORKSPACE_HANDLE_REGEX.test(handle) || handle === 'api') return null;
  // An explicit app-first locale keeps reserved handles distinct from
  // locale-free public Wiki routes (/wiki/p, /wiki/s, /wiki/tuturuuu).
  const language =
    locale ??
    (handle === 'p' || handle === 's' || handle === 'tuturuuu' ? 'en' : null);
  const target = [
    '',
    'wiki',
    ...(language ? [language] : []),
    workspace,
    ...tail,
  ].join('/');
  return target === pathname ? null : target;
}

export function getLegacyWikiRedirect(url: URL, method: string) {
  if (
    (method !== 'GET' && method !== 'HEAD') ||
    url.origin !== SHARED_APP_ORIGIN ||
    !isAppMounted('wiki')
  )
    return null;
  const target = wikiLegacyRedirectPath(url.pathname);
  if (!target) return null;
  const location = new URL(url);
  location.pathname = target;
  return location;
}

/**
 * `/{locale?}/{ws}/documents/{tail}` to the Docs mount at
 * `/docs/{locale?}/{ws}/{tail}`. The tail is the document ID, so Web's
 * public `/documents/{id}` share page never matches.
 */
export function docsLegacyRedirectPath(pathname: string): string | null {
  const segments = pathname.slice(1).split('/');
  const locale = supportedLocales.includes(segments[0] as Locale)
    ? segments.shift()
    : undefined;
  const [workspace = '', section, ...tail] = segments;
  if (section !== 'documents') return null;
  let handle: string;
  try {
    handle = decodeURIComponent(workspace).toLowerCase();
  } catch {
    return null;
  }
  if (!WORKSPACE_HANDLE_REGEX.test(handle) || handle === 'api') return null;
  return [
    '',
    'docs',
    ...(locale ? [locale] : []),
    workspace,
    ...tail.filter((segment, index) => segment || index < tail.length - 1),
  ].join('/');
}

export function getLegacyDocsRedirect(url: URL, method: string) {
  if (
    (method !== 'GET' && method !== 'HEAD') ||
    url.origin !== SHARED_APP_ORIGIN ||
    !isAppMounted('docs-app')
  )
    return null;
  const target = docsLegacyRedirectPath(url.pathname);
  if (!target) return null;
  const location = new URL(url);
  location.pathname = target;
  return location;
}

const OFFICE_APP_SEGMENTS = { slides: 'slides', sheets: 'sheets' } as const;
type OfficeAppMount = keyof typeof OFFICE_APP_SEGMENTS;

/**
 * Maps `/{locale?}/{wsId}/office/{slides|sheets}/**` to the app mount
 * `/{app}/{locale?}/{wsId}/**`, keeping the tail (`new`, an item and its
 * `present` view). Returns the app the target belongs to.
 */
export function officeLegacyRedirectPath(
  pathname: string
): { app: OfficeAppMount; path: string } | null {
  const segments = pathname.slice(1).split('/');
  const locale = supportedLocales.includes(segments[0] as Locale)
    ? segments.shift()
    : undefined;
  const [workspace = '', section, product = '', ...tail] = segments;
  if (section !== 'office' || !Object.hasOwn(OFFICE_APP_SEGMENTS, product))
    return null;
  let handle: string;
  try {
    handle = decodeURIComponent(workspace).toLowerCase();
  } catch {
    return null;
  }
  if (!WORKSPACE_HANDLE_REGEX.test(handle) || handle === 'api') return null;
  const app = product as OfficeAppMount;
  const path = [
    '',
    OFFICE_APP_SEGMENTS[app],
    ...(locale ? [locale] : []),
    workspace,
    ...tail,
  ]
    .join('/')
    .replace(/\/$/u, '');
  return { app, path };
}

export function getLegacyOfficeRedirect(url: URL, method: string) {
  if (
    (method !== 'GET' && method !== 'HEAD') ||
    url.origin !== SHARED_APP_ORIGIN
  )
    return null;
  const target = officeLegacyRedirectPath(url.pathname);
  if (!target || !isAppMounted(target.app)) return null;
  const location = new URL(url);
  location.pathname = target.path;
  return location;
}
