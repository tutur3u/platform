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
import { proxyMatches } from './runtime/proxy-bridge';

defineAppRedirectTests({
  proxy,
  origin: 'https://mail.tuturuuu.com',
  page: '/personal',
  createHandler: (bridge) =>
    createBridgeHandler({ ...bridge, matches: proxyMatches }),
});
