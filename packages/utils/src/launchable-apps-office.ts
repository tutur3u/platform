import { toWorkspaceSlug } from './constants';
import type {
  LaunchableApp,
  LaunchableAppWorkspacePathResolver,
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
 * Web workspace segments that serve a satellite app until its apex mount is
 * active; production links open there instead of an unadmitted subdomain.
 */
export const LEGACY_WEB_APP_SEGMENTS: Partial<Record<string, string>> = {
  wiki: '/wiki',
  slides: '/office/slides',
  sheets: '/office/sheets',
};
