import { createRouter } from '@tanstack/react-router';
import { requestNonce } from '@tuturuuu/start-bridge/csp';
import { routerBasepath } from '@tuturuuu/start-bridge/start/base-path';
import { routeTree } from './routeTree.gen';
import './runtime/app-base';
import { tasksDocumentUrl } from './runtime/document-url';
import {
  appPathname,
  isTaskBoardEntrypoint,
  tasksSearchOptions,
} from './runtime/page-path';
import { TasksError } from './runtime/router-shell';
import '@tuturuuu/tasks-ui/globals.css';
import './style/prosemirror.css';
import './runtime/typography.css';

export function getRouter() {
  const documentPath = tasksDocumentUrl.get()?.normalized.pathname;
  const keepEntrySlash =
    documentPath?.endsWith('/') &&
    isTaskBoardEntrypoint(appPathname(documentPath).pathname);
  return createRouter({
    routeTree,
    basepath: routerBasepath(),
    ...tasksSearchOptions(),
    // Let the entrypoint send the board redirect with the original query.
    trailingSlash: keepEntrySlash ? 'preserve' : 'never',
    // The response's CSP nonce when the Worker enforces `csp`; else none.
    ssr: { nonce: requestNonce() },
    defaultErrorComponent: TasksError,
    scrollRestoration: true,
    defaultPreload: 'intent',
    defaultStaleTime: 0,
  });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
