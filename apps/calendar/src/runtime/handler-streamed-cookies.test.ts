import { NextResponse } from 'next/dist/server/web/spec-extension/response';
import { afterEach, expect, it, vi } from 'vitest';
import type { CalendarTelemetryPort } from './request-telemetry.server';

const suppliers = vi.hoisted(() => ({
  start: vi.fn<(request: Request) => Promise<Response>>(),
  proxy: vi.fn(),
}));
vi.mock('@tuturuuu/start-bridge/start/server-entry', () => ({
  createBridgeStartHandler: () => ({ fetch: suppliers.start }),
}));
vi.mock('@tanstack/react-start/server-only', () => ({}));
vi.mock('../proxy', () => ({ config: {}, proxy: suppliers.proxy }));
vi.mock('./legacy-host', () => ({ legacyHostResponse: () => null }));
vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  guardApiProxyRequest: async () => null,
}));

import { handleCalendarRequest } from './handler';
// What the app's build puts in place of next/headers.
import { cookies } from './request-context';

const env = {
  ASSETS: {
    fetch: async () => {
      throw new Error('A page must not fetch assets');
    },
  },
  TTR_ONE_ORIGIN_CALENDAR: 'shadow',
};
const ctx = { waitUntil: (work: Promise<unknown>) => void work };
const telemetry: CalendarTelemetryPort = {
  setActor: () => {},
  cron: async (_options, handler) => handler(),
};

afterEach(() => vi.resetAllMocks());

/** A page whose loader writes cookies and whose name follows on release. */
function page() {
  const profile = Promise.withResolvers<string>();
  suppliers.proxy.mockImplementation(async () => {
    const response = NextResponse.next();
    response.cookies.set('sb-project-auth-token', 'renewed-by-proxy', {
      httpOnly: true,
    });
    return response;
  });
  suppliers.start.mockImplementation(async () => {
    const jar = await cookies();
    jar.set('sb-project-auth-token.1', 'renewed-by-loader', { httpOnly: true });
    jar.set('sidebar-behavior', 'expanded');
    const encoder = new TextEncoder();
    return new Response(
      new ReadableStream({
        async start(controller) {
          controller.enqueue(encoder.encode('<main>page</main>'));
          controller.enqueue(encoder.encode(await profile.promise));
          controller.close();
        },
      }),
      { headers: { 'Content-Type': 'text/html' } }
    );
  });
  return profile;
}

it.each([
  [
    'its own host, with the renewed session',
    'https://calendar.tuturuuu.com/personal',
    ['sb-project-auth-token', 'sb-project-auth-token.1', 'sidebar-behavior'],
  ],
  [
    'the shared host, where Web alone renews the session',
    'https://tuturuuu.com/calendar/personal',
    ['sidebar-behavior'],
  ],
])('sends cookies and page before the name on %s', async (_, url, names) => {
  const profile = page();
  // Settles while the name is still pending, so the headers are complete.
  const response = await handleCalendarRequest(
    new Request(url, { headers: { accept: 'text/html' } }),
    env,
    ctx,
    telemetry
  );
  expect(response.status).toBe(200);
  expect(
    response.headers
      .getSetCookie()
      .map((cookie) => cookie.slice(0, cookie.indexOf('=')))
      .sort()
  ).toEqual(names);
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(response.headers.get('cache-control')).toContain('private');

  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  const first = await reader.read();
  expect(decoder.decode(first.value)).toBe('<main>page</main>');
  profile.resolve('<script>name</script>');
  const second = await reader.read();
  expect(decoder.decode(second.value)).toBe('<script>name</script>');
  expect((await reader.read()).done).toBe(true);
});
