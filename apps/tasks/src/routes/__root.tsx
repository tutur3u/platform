import { createRootRoute, Outlet } from '@tanstack/react-router';
import {
  appBaseHeadScript,
  speculationRulesHeadScripts,
  trustedTypesHeadScript,
  withAppBase,
} from '@tuturuuu/start-bridge/start/base-path';
import { createTasksLocaleResolver } from '../runtime/client-locale';
import { loadTasksLocale } from '../runtime/page-loader';
import { Document, TasksError, TasksNotFound } from '../runtime/router-shell';

const resolveLocale = createTasksLocaleResolver((path) =>
  loadTasksLocale({ data: { path } })
);

export const Route = createRootRoute({
  beforeLoad: async ({ location }) => ({
    locale: await resolveLocale(location.href),
  }),
  shellComponent: Document,
  component: Outlet,
  errorComponent: TasksError,
  head: () => ({
    scripts: [
      appBaseHeadScript(),
      trustedTypesHeadScript(),
      ...speculationRulesHeadScripts(),
    ],
    meta: [
      { charSet: 'utf-8' },
      {
        name: 'viewport',
        content:
          'width=device-width, initial-scale=1, maximum-scale=5, viewport-fit=cover',
      },
      { title: 'Tuturuuu Tasks' },
      { name: 'robots', content: 'noindex,nofollow' },
    ],
    links: [
      { rel: 'icon', href: withAppBase('/favicon.ico') },
      { rel: 'apple-touch-icon', href: withAppBase('/apple-touch-icon.png') },
      { rel: 'manifest', href: withAppBase('/site.webmanifest') },
    ],
  }),
  notFoundComponent: TasksNotFound,
});
