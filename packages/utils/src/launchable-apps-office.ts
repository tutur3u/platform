import { isAppMounted, SHARED_APP_ORIGIN } from './app-mounts';
import { toWorkspaceSlug } from './constants';
import type {
  LaunchableApp,
  LaunchableAppEnvironment,
  LaunchableAppWorkspacePathResolver,
  LaunchableWorkspace,
} from './launchable-apps';

const workspaceRootPath: LaunchableAppWorkspacePathResolver = (workspace) =>
  `/${toWorkspaceSlug(workspace.id, { personal: Boolean(workspace.personal) })}`;

export const WIKI_LAUNCHABLE_APP = {
  aliases: ['Knowledge base', 'Handbook'],
  appRoot: 'apps/wiki',
  category: 'knowledge',
  defaultPath: '/personal',
  localhostOrigin: 'http://localhost:7847',
  packageName: '@tuturuuu/wiki',
  portlessApp: 'wiki',
  productionUrl: 'https://wiki.tuturuuu.com',
  slug: 'wiki',
  title: 'Tuturuuu Wiki',
  workspacePathResolver: workspaceRootPath,
} as const satisfies LaunchableApp;

/** Slides and Sheets open the workspace root of their Office satellite. */
export const OFFICE_LAUNCHABLE_APPS = [
  {
    aliases: ['Presentations', 'Decks'],
    appRoot: 'apps/slides',
    category: 'office',
    defaultPath: '/personal',
    localhostOrigin: 'http://localhost:7849',
    packageName: '@tuturuuu/slides',
    portlessApp: 'slides',
    productionUrl: 'https://slides.tuturuuu.com',
    slug: 'slides',
    title: 'Slides',
    workspacePathResolver: workspaceRootPath,
  },
  {
    aliases: ['Spreadsheets', 'Workbooks'],
    appRoot: 'apps/sheets',
    category: 'office',
    defaultPath: '/personal',
    localhostOrigin: 'http://localhost:7850',
    packageName: '@tuturuuu/sheets',
    portlessApp: 'sheets',
    productionUrl: 'https://sheets.tuturuuu.com',
    slug: 'sheets',
    title: 'Sheets',
    workspacePathResolver: workspaceRootPath,
  },
] as const satisfies readonly LaunchableApp[];

/**
 * Web workspace segments that serve an app until its apex mount is active;
 * production links open there instead of an unadmitted or redirect-only origin.
 */
export const LEGACY_WEB_APP_SEGMENTS: Partial<Record<string, string>> = {
  shortener: '/link-shortener',
  wiki: '/wiki',
  slides: '/office/slides',
  sheets: '/office/sheets',
};

function trimPathSlashes(value: string) {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
  return end === value.length ? value : value.slice(0, end);
}

/**
 * Rewrites production links for apps that serve from Web workspace segments
 * until mounted, and keeps Wiki public share handles locale-prefixed when mounted.
 */
export function resolveLegacyWebAppTarget({
  app,
  environment,
  origin,
  path,
  resolvedPath,
  workspace,
}: {
  app: LaunchableApp;
  environment: LaunchableAppEnvironment;
  origin: string;
  path?: string | null;
  resolvedPath: string;
  workspace?: LaunchableWorkspace | null;
}): [string, string] {
  const legacySegment = LEGACY_WEB_APP_SEGMENTS[app.slug];
  if (!legacySegment || environment !== 'production') {
    return [origin, resolvedPath];
  }
  if (!isAppMounted(app.slug)) {
    const baseWorkspacePath =
      !path && workspace && !app.workspacePathResolver
        ? workspaceRootPath(workspace)
        : resolvedPath === '/'
          ? '/personal'
          : trimPathSlashes(resolvedPath);
    return [SHARED_APP_ORIGIN, `${baseWorkspacePath}${legacySegment}`];
  }
  if (app.slug === 'wiki' && /^\/[ps](?:\/|$)/u.test(resolvedPath)) {
    return [origin, `/en${resolvedPath}`];
  }
  return [origin, resolvedPath];
}
