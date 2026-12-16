import { createCsrfMiddleware, createStart } from '@tanstack/react-start';
import { bridgeServerFnFetch } from '@tuturuuu/start-bridge/start/base-path';

const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === 'serverFn',
});

export const startInstance = createStart(() => ({
  requestMiddleware: [csrfMiddleware],
  // Server functions follow the request's mount (/_serverFn or /parley/_serverFn).
  serverFns: { fetch: bridgeServerFnFetch },
}));
