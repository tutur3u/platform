import { NextResponse } from 'next/dist/server/web/spec-extension/response';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBridgeHandler } from './handler';
import { originCheckSetting } from './own-host-origin-check';

const HOST = 'https://meet.tuturuuu.com';
const SIBLING = 'https://forms.tuturuuu.com';
const TRUSTED = 'https://track.tuturuuu.com';
const SESSION = 'sb-abc-auth-token=private-session';
const ctx = { waitUntil: vi.fn() };

const proxy = vi.fn(async () => NextResponse.next());
const own = vi.fn(async () => new Response('own'));
const central = vi.fn(async () => new Response('central'));

type HeaderFields = Record<string, string>;
let runs = 0;

/** A new app name each time, because log lines are limited per isolate. */
function createApp(setting?: string) {
  const app = `app-${++runs}`;
  const env: Record<string, string> =
    setting === undefined ? {} : { [originCheckSetting(app)]: setting };
  const handle = createBridgeHandler<typeof env, typeof ctx>({
    mounts: {
      app,
      rootHosts: ['meet.tuturuuu.com'],
      mountHosts: ['tuturuuu.com'],
      basePath: '/meet',
    },
    start: { fetch: async () => new Response('start') },
    proxy,
    endpoints: [
      { pattern: '/api/own/[id]', module: { GET: own, POST: own } },
      { pattern: '/api/hooks/[name]', module: { POST: own } },
      { pattern: '/api/auth/logout', module: { POST: own } },
    ],
    centralFirst: ['/api/central/:id'],
    assets: () => undefined,
    centralApiOrigin: () => 'https://central.example',
    forwardApi: central,
    csrf: {
      exemptions: [{ pathname: '/api/hooks/', reason: 'signed webhook' }],
      trustedOrigins: [TRUSTED],
    },
  });
  const send = (
    headers: HeaderFields,
    { method = 'POST', url = `${HOST}/api/own/private-id` } = {}
  ) => handle(new Request(url, { headers, method }), env, ctx);
  return { app, send };
}

const info = () => vi.mocked(console.info).mock.calls;
const warnings = () => vi.mocked(console.warn).mock.calls;

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

const MISMATCHES: [string, HeaderFields][] = [
  ['same-site', { origin: SIBLING, 'sec-fetch-site': 'same-site' }],
  ['cross-site', { origin: SIBLING, 'sec-fetch-site': 'cross-site' }],
  ['fetch-site-none', { 'sec-fetch-site': 'none' }],
  ['unknown-fetch-site', { 'sec-fetch-site': 'private-value' }],
  ['null-origin', { origin: 'null' }],
  ['origin-mismatch', { origin: SIBLING }],
];

const ALLOWED: [string, HeaderFields][] = [
  ['its own page', { cookie: SESSION, origin: HOST }],
  ['a same-origin fetch', { cookie: SESSION, 'sec-fetch-site': 'same-origin' }],
  [
    'a trusted page',
    { cookie: SESSION, origin: TRUSTED, 'sec-fetch-site': 'same-site' },
  ],
  ['a trusted page in an older browser', { cookie: SESSION, origin: TRUSTED }],
  ['a server call without origin information', { cookie: SESSION }],
  ['the phone app', { authorization: 'Bearer token', origin: HOST }],
  ['the CLI', { authorization: 'Bearer token', 'user-agent': 'ttr' }],
  ['a webhook', { origin: 'https://provider.example', 'x-signature': 'v1' }],
  ['an API key', { origin: 'https://customer.example', 'x-api-key': 'key' }],
];

describe('origin check setting', () => {
  it('names one variable per app', () => {
    expect(originCheckSetting('tasks')).toBe('TTR_ORIGIN_CHECK_TASKS');
    expect(originCheckSetting('docs-app')).toBe('TTR_ORIGIN_CHECK_DOCS_APP');
  });

  it.each([
    ['missing', undefined],
    ['unknown', 'on'],
    ['unknown', ''],
  ])('treats a %s setting as off and logs it once', async (kind, setting) => {
    const { app, send } = createApp(setting);
    for (let i = 0; i < 3; i++) {
      const response = await send({ cookie: SESSION, origin: SIBLING });
      expect(await response.text()).toBe('own');
    }
    expect(info()).toEqual([
      ['[start-bridge] origin check is off', { app, setting: kind }],
    ]);
    expect(warnings()).toEqual([]);
  });

  it('logs nothing when the setting is off', async () => {
    const { send } = createApp('off');
    const response = await send({ cookie: SESSION, origin: SIBLING });
    expect(await response.text()).toBe('own');
    expect(info()).toEqual([]);
    expect(warnings()).toEqual([]);
  });

  it.each(['report', 'enforce'])('reads " %s " in any case', async (mode) => {
    const { send } = createApp(` ${mode.toUpperCase()} `);
    await send({ cookie: SESSION, origin: SIBLING });
    expect(warnings()).toHaveLength(1);
  });
});

describe('report mode', () => {
  it.each(MISMATCHES)(
    'answers a %s write like off and logs four fields',
    async (mismatch, headers) => {
      const { app, send } = createApp('report');
      const response = await send({ cookie: SESSION, ...headers });
      const off = await createApp('off').send({ cookie: SESSION, ...headers });

      expect(response.status).toBe(off.status);
      expect([...response.headers]).toEqual([...off.headers]);
      expect(await response.text()).toBe(await off.text());
      expect(proxy).toHaveBeenCalledTimes(2);
      expect(own).toHaveBeenCalledTimes(2);
      expect(warnings()).toEqual([
        [
          '[start-bridge] write from another origin',
          { app, route: '/api/own/[id]', method: 'POST', mismatch },
        ],
      ]);
      expect(JSON.stringify(warnings())).not.toMatch(/private|https?:/u);
    }
  );

  it.each([
    ['a central route', '/api/central/private-id', '/api/central/[id]'],
    ['a route the app does not own', '/api/unowned/private-id', 'other'],
  ])('names %s by pattern only', async (_name, path, route) => {
    const { send } = createApp('report');
    const response = await send(
      { cookie: SESSION, origin: SIBLING },
      { url: `${HOST}${path}?token=private` }
    );
    expect(await response.text()).toBe('central');
    expect(warnings()[0]?.[1]).toMatchObject({ route });
    expect(JSON.stringify(warnings())).not.toContain('private');
  });

  it('still answers a path that cannot be decoded like off', async () => {
    const headers = { cookie: SESSION, origin: SIBLING };
    const url = `${HOST}/api/own/%E0%A4%A`;
    const reported = await createApp('report').send(headers, { url });
    const off = await createApp('off').send(headers, { url });
    expect(reported.status).toBe(off.status);
    expect(await reported.text()).toBe(await off.text());
    expect(warnings()[0]?.[1]).toMatchObject({ route: 'other' });
  });

  it('does not log a method outside the known ones', async () => {
    await createApp('report').send(
      { cookie: SESSION, origin: SIBLING },
      { method: 'PRIVATE' }
    );
    expect(warnings()[0]?.[1]).toMatchObject({ method: 'other' });
  });

  it('logs a repeated mismatch once', async () => {
    const { send } = createApp('report');
    for (let i = 0; i < 3; i++) {
      await send({ cookie: SESSION, origin: SIBLING });
    }
    expect(warnings()).toHaveLength(1);
  });

  it('continues when logging fails', async () => {
    vi.mocked(console.warn).mockImplementation(() => {
      throw new Error('log unavailable');
    });
    const response = await createApp('report').send({
      cookie: SESSION,
      origin: SIBLING,
    });
    expect(await response.text()).toBe('own');
  });
});

describe('enforce mode', () => {
  it.each(MISMATCHES)('refuses a %s write', async (mismatch, headers) => {
    const { send } = createApp('enforce');
    const response = await send({ cookie: SESSION, ...headers });
    expect(response.status).toBe(403);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({
      code: 'CSRF_REJECTED',
      error: 'Cross-origin request rejected',
    });
    expect(proxy).not.toHaveBeenCalled();
    expect(own).not.toHaveBeenCalled();
    expect(warnings()[0]?.[1]).toMatchObject({ mismatch });
  });

  it.each([
    ['a bearer next to the cookie', '/api/own/1'],
    ['repeated slashes', '//api//own/1'],
    ['a central route', '/api/central/1'],
  ])('refuses %s from another page', async (_name, path) => {
    const { send } = createApp('enforce');
    const response = await send(
      {
        authorization: 'Bearer token',
        cookie: SESSION,
        origin: SIBLING,
      },
      { url: `${HOST}${path}` }
    );
    expect(response.status).toBe(403);
    expect(central).not.toHaveBeenCalled();
  });

  it('leaves reads, pages, sign-out and exempt routes alone', async () => {
    const { send } = createApp('enforce');
    const headers = { cookie: SESSION, origin: SIBLING };
    const answers = await Promise.all([
      send(headers, { method: 'GET' }),
      send(headers, { url: `${HOST}/settings` }),
      send(headers, { url: `${HOST}/api/auth/logout` }),
      send(headers, { url: `${HOST}/api/hooks/provider` }),
    ]);
    expect(await Promise.all(answers.map((answer) => answer.text()))).toEqual([
      'own',
      'start',
      'own',
      'own',
    ]);
    expect(warnings()).toEqual([]);
  });
});

describe.each(['off', 'report', 'enforce'])('in %s mode', (mode) => {
  it.each(ALLOWED)('continues for %s', async (_name, headers) => {
    const response = await createApp(mode).send(headers);
    expect(await response.text()).toBe('own');
    expect(own).toHaveBeenCalledOnce();
    expect(warnings()).toEqual([]);
  });

  it.each([SIBLING, TRUSTED])(
    'always refuses a write from %s under the shared host',
    async (origin) => {
      const response = await createApp(mode).send(
        { cookie: SESSION, origin },
        { url: 'https://tuturuuu.com/meet/api/own/1' }
      );
      expect(response.status).toBe(403);
      expect(proxy).not.toHaveBeenCalled();
    }
  );
});
