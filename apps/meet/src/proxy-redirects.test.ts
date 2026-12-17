// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { defineAppRedirectTests } from '../../../packages/start-bridge/src/next/app-redirect-fixture';

vi.mock('next-intl/middleware', async () => {
  const { NextResponse } = await import('next/server');
  return { default: () => () => NextResponse.next() };
});
vi.mock('next-intl/navigation', () => ({ createNavigation: () => ({}) }));

import { proxy } from './proxy';
import { dispatchThroughMeetProxy } from './runtime/proxy-bridge';

const send = (path: string, method: string) =>
  dispatchThroughMeetProxy({
    request: new Request(`https://meet.tuturuuu.com${path}`, { method }),
    proxy,
    dispatch: async () => {
      throw new Error('the verifier must answer');
    },
    waitUntil: () => {},
  });

/**
 * A token handoff is a page load. The verifier alone answers a write with a
 * redirect, which the Worker does not pass on.
 */
it.each(['POST', 'PUT'])(
  'refuses a %s to the token verifier',
  async (method) => {
    const response = await send('/verify-token', method);
    expect(response.status).toBe(401);
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  }
);

defineAppRedirectTests({
  proxy,
  origin: 'https://meet.tuturuuu.com',
  page: '/personal',
  createHandler:
    ({ proxy, start }) =>
    (request, _env, { waitUntil }) =>
      dispatchThroughMeetProxy({
        request,
        proxy,
        dispatch: async (forwarded) => start.fetch(forwarded),
        waitUntil,
      }),
});
