// @vitest-environment node
import { vi } from 'vitest';
import { defineAppRedirectTests } from '../../../packages/start-bridge/src/next/app-redirect-fixture';

// Production bakes the apex address into the build, and the proxy then forwards
// this host there before it looks at the session (legacy-redirect.mjs). These
// cases cover the host serving the app itself, whatever the build's settings.
vi.hoisted(() => {
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://nova.tuturuuu.com');
});

vi.mock('next-intl/middleware', async () => {
  const { NextResponse } = await import('next/server');
  return { default: () => () => NextResponse.next() };
});
vi.mock('next-intl/navigation', () => ({ createNavigation: () => ({}) }));

import { proxy } from './proxy';

defineAppRedirectTests({
  proxy,
  origin: 'https://nova.tuturuuu.com',
  page: '/personal',
});
