import { describe, expect, it, vi } from 'vitest';
import { manifest } from './manifest';
import { withWebRest } from './web-rest.test-helper';
import { createHandler, type Env } from './worker';

describe('browser check token', () => {
  const TOKEN = 'x-tuturuuu-turnstile-token';
  const OTHERS = [
    'x-forwarded-host',
    'x-forwarded-proto',
    'x-forwarded-for',
    'x-forwarded-port',
    'forwarded',
    'x-real-ip',
    'x-original-url',
    'x-original-host',
    'x-rewrite-url',
    'x-middleware-subrequest',
    'x-nextjs-data',
    'x-next-intl-locale',
    'x-tuturuuu-app-base',
    'x-gateway-test',
    'x-tuturuuu-calendar-gateway',
    'x-tuturuuu-mobile-client',
    'x-tuturuuu-offline-download',
    'x-tuturuuu-origin-auth',
    'x-tuturuuu-turnstile-token-2',
  ];

  async function received(method: string, pathname: string) {
    const fetch = vi.fn(async (_request: Request) => new Response('mounted'));
    const mount = pathname.split('/')[1] ?? '';
    const env = {
      PUBLIC_HOST: 'tuturuuu.com',
      ...withWebRest(),
      GATEWAY_MOUNTED_PATHS: `/${mount},/${mount}/*`,
      [`MOUNT_${mount.toUpperCase()}`]: { fetch },
    } as unknown as Env;
    const headers = new Headers(OTHERS.map((name) => [name, 'untrusted']));
    headers.set(TOKEN, 'token-fixture');
    headers.set('x-keep', 'yes');
    const response = await createHandler({
      cache: () => ({ match: async () => undefined, put: async () => {} }),
      manifest,
      now: () => 0,
    })(
      new Request(`https://tuturuuu.com${pathname}`, { method, headers }),
      env
    );
    expect(response.headers.get('x-gateway-cache')).toBe('MOUNT');
    expect(fetch).toHaveBeenCalledTimes(1);
    const sent = fetch.mock.calls[0]?.[0].headers;
    expect(sent?.get('x-keep')).toBe('yes');
    return sent;
  }

  it.each([
    ['POST', '/admin/api/v1/infrastructure/devboxes'],
    ['PATCH', '/calendar/api/v1/workspaces/ws/calendar/events/event'],
    ['POST', '/learn/api/v1/tulearn/practice'],
    ['POST', '/lms/learn/api/v1/tulearn/practice'],
    ['DELETE', '/lms/teach/api/v1/workspaces/ws/courses/course'],
    ['PUT', '/tasks/api/v1/workspaces/ws/tasks/task'],
    ['POST', '/teach/api/v1/workspaces/ws/courses'],
    ['POST', '/track/api/v1/workspaces/ws/time-tracking/sessions'],
  ])(
    'reaches an app that verifies it, and nothing else does (%s %s)',
    async (method, pathname) => {
      const sent = await received(method, pathname);
      expect(sent?.get(TOKEN)).toBe('token-fixture');
      for (const name of OTHERS) expect(sent?.has(name), name).toBe(false);
    }
  );

  it.each([
    ['GET', '/tasks/api/v1/workspaces/ws/tasks'],
    ['HEAD', '/tasks/api/v1/workspaces/ws/tasks'],
    ['OPTIONS', '/tasks/api/v1/workspaces/ws/tasks'],
    ['POST', '/tasks/personal'],
    ['POST', '/tasks/api'],
    ['POST', '/tasks/apis/v1/tasks'],
    ['POST', '/tasks/personal/api/v1/tasks'],
    ['POST', '/lms/api/v1/courses'],
    ['POST', '/lms/other/api/v1/courses'],
    ['POST', '/finance/api/v1/workspaces/ws/wallets'],
    ['POST', '/external/api/v1/entries'],
  ])('stays out of every other request (%s %s)', async (method, pathname) => {
    const sent = await received(method, pathname);
    expect(sent?.has(TOKEN)).toBe(false);
    for (const name of OTHERS) expect(sent?.has(name), name).toBe(false);
  });
});
