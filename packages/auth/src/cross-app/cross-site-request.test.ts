import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPOST, createRefreshPOST } from './server';

const CENTRAL = 'https://central.example.test';
const APP = 'https://learn.example.test';
const JSON_TYPE = 'application/json';

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
}));

const central = vi.fn();
const options = { verificationBaseUrl: CENTRAL };

const endpoints = [
  {
    name: 'verify-app-token',
    handler: createPOST('learn', options),
    body: { token: 'handoff' },
  },
  {
    name: 'refresh-app-session with a token in the body',
    handler: createRefreshPOST('learn', options),
    body: { refreshToken: 'ttr_app_refresh' },
  },
];

type Case = [name: string, headers: Record<string, string>];

const site = (value: string, type = JSON_TYPE) => ({
  'content-type': type,
  'sec-fetch-site': value,
});
const olderBrowser = (origin: string, type: string) => ({
  'content-type': type,
  origin,
});

const refused: Case[] = [
  ['cross-site JSON', site('cross-site')],
  ['a sibling subdomain', site('same-site')],
  ['a plain form post', site('cross-site', 'text/plain')],
  ['an unknown fetch site', site('other')],
  [
    'a form post from an older browser',
    olderBrowser('https://attacker.example', 'text/plain'),
  ],
  ['a form post with an opaque origin', olderBrowser('null', 'text/plain')],
];
const accepted: Case[] = [
  ['its own page', site('same-origin')],
  [
    'its own page in an older browser',
    olderBrowser(APP, `${JSON_TYPE}; charset=utf-8`),
  ],
  ['a server-side call', { 'content-type': JSON_TYPE }],
];

function request(headers: Record<string, string>, body: unknown) {
  return new NextRequest(`${APP}/api/auth/endpoint`, {
    body: JSON.stringify(body),
    headers,
    method: 'POST',
  });
}

beforeEach(() => {
  vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', 'test-secret');
  vi.stubGlobal('fetch', central);
  central
    .mockReset()
    .mockImplementation(async () =>
      Response.json({ sessionData: null, userId: 'user-1', valid: true })
    );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe.each(endpoints)('$name', ({ handler, body }) => {
  it.each(refused)('refuses %s, token unused', async (_name, headers) => {
    const response = await handler(request(headers, body));

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      code: 'CSRF_REJECTED',
      error: 'Cross-origin request rejected',
    });
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(central).not.toHaveBeenCalled();
  });

  it.each(accepted)('accepts %s', async (_name, headers) => {
    const response = await handler(request(headers, body));

    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie().join()).toContain(
      'tuturuuu_app_session=ttr_app_'
    );
    expect(central).toHaveBeenCalledOnce();
  });
});

it('still refreshes the session of the browser that sent the cookies', async () => {
  const response = await createRefreshPOST(
    'learn',
    options
  )(
    new NextRequest(`${APP}/api/auth/refresh-app-session`, {
      headers: {
        cookie: 'tuturuuu_app_session_refresh=ttr_app_own-refresh',
        'sec-fetch-site': 'cross-site',
      },
      method: 'POST',
    })
  );

  expect(response.status).toBe(200);
  expect(central).toHaveBeenCalledOnce();
});

it('leaves the CLI token exchange to its own checks', async () => {
  const response = await createPOST('platform', {
    ...options,
    sessionKind: 'cli-app-session',
  })(request(site('cross-site'), { token: 'handoff' }));

  expect(response.status).toBe(200);
  expect(response.headers.getSetCookie()).toEqual([]);
});
