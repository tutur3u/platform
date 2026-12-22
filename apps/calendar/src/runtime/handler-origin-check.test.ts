import { NextResponse } from 'next/dist/server/web/spec-extension/response';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const suppliers = vi.hoisted(() => ({ endpoint: vi.fn(), proxy: vi.fn() }));

vi.mock('@tuturuuu/start-bridge/start/server-entry', () => ({
  createBridgeStartHandler: () => ({
    fetch: () => {
      throw new Error('Unexpected SSR');
    },
  }),
}));
vi.mock('@tanstack/react-start/server-only', () => ({}));
vi.mock('../proxy', () => ({ config: {}, proxy: suppliers.proxy }));
vi.mock('./api-registry.server', () => ({
  calendarEndpoints: [{ pattern: '/api/v1/calendar/connections', module: {} }],
  dispatchCalendarEndpoint: suppliers.endpoint,
}));

import { handleCalendarRequest } from './handler';

const HOST = 'https://calendar.tuturuuu.com';
const SIBLING = 'https://forms.tuturuuu.com';
const COOKIE = 'tuturuuu_app_session=fixture';
const ctx = { waitUntil: () => {} };

const write = (
  mode: string | undefined,
  headers: Record<string, string>,
  base = HOST
) =>
  handleCalendarRequest(
    new Request(`${base}/api/v1/calendar/connections`, {
      headers,
      method: 'POST',
    }),
    {
      ASSETS: { fetch: async () => new Response('asset') },
      TTR_ONE_ORIGIN_CALENDAR: 'shadow',
      ...(mode ? { TTR_ORIGIN_CHECK_CALENDAR: mode } : {}),
    },
    ctx,
    { setActor: () => {}, cron: async (_options, handler) => handler() }
  );

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  suppliers.proxy.mockImplementation(async () => NextResponse.next());
  suppliers.endpoint.mockImplementation(async () => new Response('own'));
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("writes on Calendar's own host", () => {
  it.each([undefined, 'off', 'report'])(
    'continues for another page with the setting %s',
    async (mode) => {
      const response = await write(mode, { cookie: COOKIE, origin: SIBLING });
      expect(await response.text()).toBe('own');
      expect(console.warn).toHaveBeenCalledTimes(mode === 'report' ? 1 : 0);
    }
  );

  it('refuses another page when enforced', async () => {
    const response = await write('enforce', {
      cookie: COOKIE,
      origin: SIBLING,
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'CSRF_REJECTED' });
    expect(suppliers.proxy).not.toHaveBeenCalled();
    expect(suppliers.endpoint).not.toHaveBeenCalled();
  });

  it.each<[string, Record<string, string>]>([
    ['its own page', { cookie: COOKIE, origin: HOST }],
    ['a server call without origin information', { cookie: COOKIE }],
    ['the phone app', { authorization: 'Bearer fixture' }],
    ['a webhook', { origin: 'https://provider.example' }],
  ])('continues for %s when enforced', async (_name, headers) => {
    const response = await write('enforce', headers);
    expect(await response.text()).toBe('own');
  });

  it.each(['off', 'report'])(
    'still refuses another page under the shared host in %s mode',
    async (mode) => {
      const response = await write(
        mode,
        { cookie: COOKIE, origin: SIBLING },
        'https://tuturuuu.com/calendar'
      );
      expect(response.status).toBe(403);
    }
  );
});
