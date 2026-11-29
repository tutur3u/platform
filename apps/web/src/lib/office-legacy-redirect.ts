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
  // An explicit app-first locale keeps historical handles p and s distinct
  // from the locale-free public reader and share entry.
  const language = locale ?? (handle === 'p' || handle === 's' ? 'en' : null);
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
