import { registerDefaultAppBaseResolver } from '@tuturuuu/internal-api/client';
import { runtimeAppBase } from '@tuturuuu/start-bridge/app-url';
import { createAppBaseResolver } from '@tuturuuu/start-bridge/start/app-base';
import {
  ONE_ORIGIN_APP_BASE_PATHS,
  SHARED_APP_ORIGIN,
} from '@tuturuuu/utils/app-mounts';
import { TUTURUUU_WEB_WORKSPACE_API_RESERVED_PATHS } from '@tuturuuu/utils/web-workspace-api-paths';
import { isCalendarOwnedApiPath } from '../lib/calendar-api-rewrites';
import { appApiPatterns } from './api-patterns.bridge.gen';

/**
 * The `/api/[...path]` catch-all is not ownership: it 404s Tasks-owned paths
 * that have no explicit route, forwards Calendar-owned paths to the Calendar
 * app (the `beforeFiles` rewrite contract) and everything else to Web. Only
 * the explicit routes are Tasks', so only they resolve under the app base
 * (`/tasks/api/...` on `tuturuuu.com/tasks`, `/api/...` on the subdomain);
 * other paths follow their owner's routing.
 */
export const TASKS_OWNED_API_PATTERNS: readonly string[] =
  appApiPatterns.filter((pattern) => !pattern.includes('[...'));

/** Static Web routes must precede Tasks' dynamic workspace endpoint. */
export const TASKS_CENTRAL_FIRST_API_PATTERNS =
  TUTURUUU_WEB_WORKSPACE_API_RESERVED_PATHS;

const resolveTasksOwnedApi = createAppBaseResolver(
  TASKS_OWNED_API_PATTERNS,
  TASKS_CENTRAL_FIRST_API_PATTERNS
);

export const tasksAppBaseResolver = Object.assign(
  (path: string) => {
    if (
      typeof window !== 'undefined' &&
      window.location.origin === SHARED_APP_ORIGIN &&
      runtimeAppBase() === ONE_ORIGIN_APP_BASE_PATHS.tasks &&
      path.startsWith('/api/')
    ) {
      const pathname = path.split(/[?#]/u, 1)[0] ?? '';
      if (isCalendarOwnedApiPath(pathname.slice('/api/'.length).split('/'))) {
        // The Calendar mount accepts the shared session on the same origin.
        return `${ONE_ORIGIN_APP_BASE_PATHS.calendar}${path}`;
      }
    }
    return resolveTasksOwnedApi(path);
  },
  { owns: resolveTasksOwnedApi.owns }
);

registerDefaultAppBaseResolver(tasksAppBaseResolver, { app: 'tasks' });
