import { toWorkspaceSlug } from './constants';
import type {
  LaunchableApp,
  LaunchableAppWorkspacePathResolver,
} from './launchable-apps';

const workspaceRootPath: LaunchableAppWorkspacePathResolver = (workspace) =>
  `/${toWorkspaceSlug(workspace.id, { personal: Boolean(workspace.personal) })}`;

/** Office satellites: Wiki, Slides and Sheets, each opening a workspace root. */
export const OFFICE_LAUNCHABLE_APPS = [
  {
    aliases: ['Knowledge base', 'Handbook'],
    appRoot: 'apps/wiki',
    category: 'productivity',
    defaultPath: '/personal',
    localhostOrigin: 'http://localhost:7847',
    packageName: '@tuturuuu/wiki',
    portlessApp: 'wiki',
    productionUrl: 'https://wiki.tuturuuu.com',
    slug: 'wiki',
    title: 'Wiki',
    workspacePathResolver: workspaceRootPath,
  },
  {
    aliases: ['Presentations', 'Decks'],
    appRoot: 'apps/slides',
    category: 'productivity',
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
    category: 'productivity',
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
 * Web workspace segments that serve an Office app until its apex mount is
 * active; production links open there instead of an unadmitted subdomain.
 */
export const LEGACY_WEB_APP_SEGMENTS: Partial<Record<string, string>> = {
  wiki: '/wiki',
  slides: '/office/slides',
  sheets: '/office/sheets',
};
