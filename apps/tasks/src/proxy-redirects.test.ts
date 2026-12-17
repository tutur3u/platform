// @vitest-environment node
import { createBridgeHandler } from '@tuturuuu/start-bridge/start/handler';
import { vi } from 'vitest';
import { defineAppRedirectTests } from '../../../packages/start-bridge/src/next/app-redirect-fixture';

vi.mock('next-intl/middleware', async () => {
  const { NextResponse } = await import('next/server');
  return { default: () => () => NextResponse.next() };
});
vi.mock('next-intl/navigation', () => ({ createNavigation: () => ({}) }));

import { proxy } from './proxy';
import { createTasksRequestHandler } from './runtime/worker-request';

defineAppRedirectTests({
  proxy,
  origin: 'https://tasks.tuturuuu.com',
  page: '/personal',
  createHandler: (bridge) =>
    createTasksRequestHandler((mounts) =>
      createBridgeHandler({ ...bridge, mounts })
    ),
});
