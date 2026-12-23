import { createFunctionProxy } from '@tuturuuu/start-bridge/function-proxy';
import { defaultProxyMatches } from '@tuturuuu/start-bridge/proxy-bridge';
import { createProxyMatcher } from '@tuturuuu/start-bridge/proxy-matcher';
import { createBridgeHandler } from '@tuturuuu/start-bridge/start/handler';
import { createBridgeStartHandler } from '@tuturuuu/start-bridge/start/server-entry';
import { config as proxyConfig, proxy } from '../proxy';
import { endpoints } from './api-registry.bridge.gen';
import { TASKS_CENTRAL_FIRST_API_PATTERNS } from './app-base';
import { tasksDocumentPolicy } from './document-policy';
import { withTasksDocumentUrl } from './document-start.server';
import { PUBLIC_ASSETS } from './public-assets';
import {
  createTasksRequestHandler,
  TASKS_TRUSTED_ORIGINS,
  type TasksExecutionContext,
  type TasksWorkerEnv,
} from './worker-request';

export type { TasksExecutionContext, TasksWorkerEnv } from './worker-request';

const start = createBridgeStartHandler();

/** The proxy's own `config.matcher`, evaluated like Next. */
export const tasksProxyMatches = createProxyMatcher(
  proxyConfig.matcher,
  defaultProxyMatches
);

export const handleTasksRequest = createTasksRequestHandler((mounts) =>
  createBridgeHandler<TasksWorkerEnv, TasksExecutionContext>({
    mounts,
    // Nonce + strict-dynamic scripts, no plugins, no base rewrites (the policy
    // Track enforces). The Worker's outer step keeps it report-only until
    // `TTR_CSP_TASKS=enforce` (D87 per-app gate). The static offline page has
    // no nonce, so it gets a same-origin script policy instead.
    csp: tasksDocumentPolicy,
    start: { fetch: withTasksDocumentUrl(start.fetch) },
    serverFnBase: '/_serverFn',
    proxy,
    matches: tasksProxyMatches,
    endpoints,
    centralFirst: TASKS_CENTRAL_FIRST_API_PATTERNS,
    csrf: { trustedOrigins: TASKS_TRUSTED_ORIGINS },
    functionBase: '/_serverFn',
    functionProxy: createFunctionProxy({ targetApp: 'tasks' }),
    publicAssets: PUBLIC_ASSETS,
    assets: (env) => env.ASSETS,
    centralApiOrigin: (env) =>
      env.INTERNAL_WEB_API_ORIGIN ?? 'https://tuturuuu.com',
  })
);
