import { isAppMounted } from '@tuturuuu/utils/app-mounts';
import {
  type LaunchableApp,
  type LaunchableWorkspace,
  resolveLaunchableAppPath,
  resolveLaunchableAppUrl,
} from '@tuturuuu/utils/launchable-apps';

/**
 * The URL an app-switching surface (the apps launcher, the sidebar Apps
 * section) opens for an app in the current workspace. Mounted apps resolve to
 * their apex path; the rest keep their environment's origin.
 */
export function resolveAppsLauncherUrl(
  app: LaunchableApp,
  {
    currentOrigin,
    currentWorkspace,
  }: {
    currentOrigin?: string;
    currentWorkspace?: LaunchableWorkspace | null;
  }
) {
  const officeMount = app.slug === 'documents' ? 'docs-app' : app.slug;
  const cleanOfficeLaunch =
    (officeMount === 'docs-app' ||
      officeMount === 'slides' ||
      officeMount === 'sheets') &&
    isAppMounted(officeMount);
  const searchParams = { source: 'sidebar-apps' };

  if (currentOrigin === 'https://tuturuuu.com') {
    if (app.slug === 'meet') {
      return new URL('/meet/personal/meetings', currentOrigin).href;
    }
    if (app.slug === 'mail' || app.slug === 'calendar') {
      const workspacePath = resolveLaunchableAppPath({
        app,
        workspace: currentWorkspace,
      });
      const entry = app.slug === 'mail' ? '/inbox' : '';
      const url = new URL(
        `/${app.slug}${workspacePath}${entry}`,
        currentOrigin
      );
      url.search = new URLSearchParams(searchParams).toString();
      return url.href;
    }
  }

  return resolveLaunchableAppUrl({
    app,
    currentOrigin,
    searchParams: cleanOfficeLaunch ? undefined : searchParams,
    workspace: currentWorkspace,
  });
}
