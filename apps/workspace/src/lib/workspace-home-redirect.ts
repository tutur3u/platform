import { copySettingsDialogParams } from '@tuturuuu/ui/hooks/settings-dialog-url';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';

type BasePathUrl = URL & { basePath?: string };

/**
 * Builds an in-app redirect URL locked to `currentUrl.origin`, preserving
 * `NextURL.basePath` (such as `/workspace` on the shared apex) without carrying
 * over a trailing slash from the incoming mount root URL.
 */
export function buildAppRedirectUrl(
  currentUrl: BasePathUrl,
  pathname: string,
  preserveSearch = false
): URL {
  const basePath =
    typeof currentUrl.basePath === 'string'
      ? currentUrl.basePath.replace(/\/+$/u, '')
      : '';
  const normalizedPath = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const redirectUrl = new URL(currentUrl.origin);
  redirectUrl.pathname = basePath
    ? normalizedPath === '/'
      ? basePath
      : `${basePath}${normalizedPath}`
    : normalizedPath;
  redirectUrl.search = preserveSearch ? currentUrl.search : '';
  return redirectUrl;
}

/**
 * Where an authenticated root, locale-root or dashboard-alias request goes:
 * the default workspace's home (`/personal`, `/internal` or `/<id>`). Other
 * root query params are intentionally dropped, but settings deep links such
 * as `/?settingsTab=security` must survive the redirect.
 */
export function workspaceHomeRedirectUrl(
  workspace: { id: string; personal?: boolean | null },
  currentUrl: BasePathUrl,
  localize: (path: string) => string
) {
  const target = workspace.personal
    ? 'personal'
    : workspace.id === ROOT_WORKSPACE_ID
      ? 'internal'
      : workspace.id;
  const redirectUrl = buildAppRedirectUrl(currentUrl, localize(`/${target}`));
  copySettingsDialogParams(currentUrl.searchParams, redirectUrl.searchParams);
  return redirectUrl;
}
