import { createRootRoute, Outlet } from '@tanstack/react-router';
import { TURNSTILE_WIDGET_SCRIPT_URL } from '@tuturuuu/cloudflare/turnstile/client';
import {
  appBaseHeadScript,
  speculationRulesHeadScripts,
  trustedTypesHeadScript,
  withAppBase,
} from '@tuturuuu/start-bridge/start/base-path';
import { loadTasksLocale } from '../runtime/page-loader';
import { Document, TasksError, TasksNotFound } from '../runtime/router-shell';

export const Route = createRootRoute({
  beforeLoad: async ({ location }) => ({
    locale: await loadTasksLocale({ data: { path: location.href } }),
  }),
  shellComponent: Document,
  component: Outlet,
  errorComponent: TasksError,
  head: () => ({
    scripts: [
      appBaseHeadScript(),
      trustedTypesHeadScript(undefined, [TURNSTILE_WIDGET_SCRIPT_URL]),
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
