// @vitest-environment node
import { createBridgeHandler } from '@tuturuuu/start-bridge/start/handler';
import { defineAppRedirectTests } from '@tuturuuu/start-bridge/testing/app-redirects';
import { vi } from 'vitest';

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
