import { afterEach, describe, expect, it, vi } from 'vitest';
import redirectWorker from './subdomain-redirect-worker';
import gatewayWorker from './worker';

const query = new URLSearchParams({
  code: 'fixture-calendar-code',
  state: 'fixture-calendar-state',
  ticket: 'fixture-calendar-ticket',
  token: 'fixture-calendar-token',
}).toString();
const rayId = '0123456789abcdef-SGN';
const ctx = { waitUntil: () => {} };

afterEach(() => vi.restoreAllMocks());

describe('Calendar request summaries at the edge', () => {
  it.each([
    ['GET', '/api/v1/calendar/auth/callback'],
    ['GET', '/api/v1/calendar/auth/microsoft/callback'],
    ['POST', '/api/v1/calendar/auth/native/start'],
    ['POST', '/api/v1/calendar/auth/native/finish'],
    ['GET', '/verify-token'],
  ])('preserves %s %s through both ingress Workers', async (method, path) => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const logs = ['debug', 'log', 'warn', 'error'].map((level) =>
      vi.spyOn(console, level as 'warn').mockImplementation(() => {})
    );
    const calendar = {
      fetch: vi.fn(
        async (_request: Request) => new Response(null, { status: 204 })
      ),
    };
    const request = (url: string) =>
      new Request(`${url}?${query}`, {
        method,
        headers: { 'cf-ray': rayId, 'sec-fetch-mode': 'navigate' },
        body: method === 'POST' ? query : undefined,
      });
    const apex = request(`https://tuturuuu.com/calendar${path}`);
    const legacy = request(`https://calendar.tuturuuu.com${path}`);
    const mounted = await gatewayWorker.fetch(
      apex,
      {
        PUBLIC_HOST: 'tuturuuu.com',
        GATEWAY_MOUNTED_PATHS: '/calendar,/calendar/*',
        MOUNT_CALENDAR: calendar,
      },
      ctx
    );
    const subdomain = await redirectWorker.fetch(legacy, {
      SHARED_HOST: 'tuturuuu.com',
      SUBDOMAIN_REDIRECT_APPS: 'calendar',
      APP_CALENDAR: calendar,
    });
    expect(mounted.status).toBe(204);
    expect(subdomain.status).toBe(204);
    expect(calendar.fetch.mock.calls[1]?.[0].url).toBe(legacy.url);
    expect(calendar.fetch.mock.calls[0]?.[0].url).toBe(apex.url);
    expect(info.mock.calls).toEqual([
      [
        {
          event: 'http.request',
          method,
          path: `/calendar${path}`,
          status: 204,
          durationMs: expect.any(Number),
          rayId,
        },
      ],
      [
        {
          event: 'http.request',
          method,
          path,
          status: subdomain.status,
          durationMs: expect.any(Number),
          rayId,
        },
      ],
    ]);
    const output = JSON.stringify(
      [info, ...logs].flatMap((log) => log.mock.calls)
    );
    for (const value of [...new URLSearchParams(query).values(), query]) {
      expect(output).not.toContain(value);
    }
  });

  it('logs an ordinary request with its response status', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const response = await gatewayWorker.fetch(
      new Request('https://tuturuuu.com/calendar/build-info?view=fixture'),
      {
        PUBLIC_HOST: 'tuturuuu.com',
        GATEWAY_MOUNTED_PATHS: '/calendar,/calendar/*',
        MOUNT_CALENDAR: { fetch: async () => new Response('ok') },
      },
      ctx
    );
    expect(response.status).toBe(200);
    expect(info).toHaveBeenCalledExactlyOnceWith({
      event: 'http.request',
      method: 'GET',
      path: '/calendar/build-info',
      status: 200,
      durationMs: expect.any(Number),
    });
  });

  it.each([
    '/api/v1/calendar/auth/callback',
    '//api/v1/calendar/auth/callback',
  ])('keeps uncaught failure messages safe for %s', async (path) => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    await expect(
      redirectWorker.fetch(
        new Request(`https://calendar.tuturuuu.com${path}?${query}`),
        {
          SHARED_HOST: 'tuturuuu.com',
          SUBDOMAIN_REDIRECT_APPS: 'calendar',
          APP_CALENDAR: {
            fetch: async (request) => {
              throw new Error(request.url);
            },
          },
        }
      )
    ).rejects.toThrow(/^Calendar sign-in request failed$/u);
    expect(info).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ path, status: null })
    );
  });
});
