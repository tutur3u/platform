// @vitest-environment node
import { vi } from 'vitest';
import { defineAppRedirectTests } from '../../../packages/start-bridge/src/next/app-redirect-fixture';

vi.mock('next-intl/middleware', async () => {
  const { NextResponse } = await import('next/server');
  return { default: () => () => NextResponse.next() };
});
vi.mock('next-intl/navigation', () => ({ createNavigation: () => ({}) }));

import { proxy } from './proxy';
import { dispatchThroughCalendarProxy } from './runtime/proxy-bridge';

defineAppRedirectTests({
  proxy,
  origin: 'https://calendar.tuturuuu.com',
  page: '/personal',
  createHandler:
    ({ proxy, start }) =>
    (request, _env, { waitUntil }) =>
      dispatchThroughCalendarProxy({
        request,
        proxy,
        dispatch: async (forwarded) => start.fetch(forwarded),
        waitUntil,
      }),
});
