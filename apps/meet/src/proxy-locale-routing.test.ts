import { APP_SESSION_COOKIE_NAME } from '@tuturuuu/auth/app-session';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { proxy } from './proxy';
import { dispatchThroughMeetProxy } from './runtime/proxy-bridge';

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://meet-ci.supabase.invalid');
  vi.stubEnv('SUPABASE_SERVER_URL', 'https://meet-ci.supabase.invalid');
  vi.stubEnv(
    'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
    'sb_publishable_meet_ci_placeholder'
  );
  vi.stubEnv('SUPABASE_SECRET_KEY', 'a'.repeat(72));
  vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', 'a'.repeat(72));
  vi.stubGlobal(
    'fetch',
    vi.fn(() => {
      throw new Error('Unexpected native editor egress');
    })
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const HOSTILE = {
  'x-forwarded-host': 'untrusted.invalid',
  'x-forwarded-proto': 'http',
};

async function open(
  path: string,
  init: RequestInit = {},
  origin = 'https://meet.tuturuuu.com',
  basePath = ''
) {
  const response = await dispatchThroughMeetProxy({
    basePath,
    request: new Request(`${origin}${basePath}${path}`, {
      redirect: 'manual',
      ...init,
    }),
    proxy,
    waitUntil: () => {},
    dispatch: async (forwarded) =>
      Response.json({
        locale: forwarded.headers.get('x-next-intl-locale'),
        search: forwarded.nextUrl.search,
      }),
  });
  return {
    body: response.status === 200 ? await response.json() : null,
    headers: [...response.headers].flat().join('\n'),
    link: response.headers.get('link'),
    location: response.headers.get('location'),
    status: response.status,
  };
}

const QUERY = '?meetingId=room&next=https%3A%2F%2Funtrusted.invalid%2F';

for (const [path, cookie, locale] of [
  ['/en/native-collaboration', '', 'en'],
  ['/en/native-collaboration', 'NEXT_LOCALE=vi', 'en'],
  ['/vi/native-collaboration', '', 'vi'],
  ['/vi/native-collaboration', 'NEXT_LOCALE=en', 'vi'],
  ['/native-collaboration', '', 'en'],
  ['/native-collaboration', 'NEXT_LOCALE=vi', 'vi'],
] as const)
  it(`answers ${path} in ${locale} at the requested address with cookie "${cookie}"`, async () => {
    const result = await open(path + QUERY, { headers: { cookie } });
    expect(result).toMatchObject({
      body: { locale, search: QUERY },
      location: null,
      status: 200,
    });
    expect(fetch).not.toHaveBeenCalled();
  });

for (const locale of ['en', 'vi'])
  it(`never redirects the ${locale} native editor, whatever the method, host headers or query`, async () => {
    for (const method of ['GET', 'HEAD', 'POST'])
      expect(
        await open(`/${locale}/native-collaboration${QUERY}`, {
          headers: HOSTILE,
          method,
        })
      ).toMatchObject({ location: null, status: 200 });
  });

for (const [locale, other] of [
  ['en', 'vi'],
  ['vi', 'en'],
] as const) {
  it(`answers the ${locale} native editor when mounted under /meet`, async () => {
    expect(
      await open(
        `/${locale}/native-collaboration${QUERY}`,
        {},
        'https://tuturuuu.com',
        '/meet'
      )
    ).toMatchObject({ body: { locale }, location: null, status: 200 });
  });

  it(`keeps ${locale} for a browser that prefers ${other}`, async () => {
    expect(
      await open(`/${locale}/native-collaboration`, {
        headers: { 'accept-language': other },
      })
    ).toMatchObject({ body: { locale }, location: null, status: 200 });
  });

  it(`treats a broken session on the ${locale} native editor like on the bare path`, async () => {
    const init = { headers: { cookie: `${APP_SESSION_COOKIE_NAME}=expired` } };
    const bare = await open('/native-collaboration', init);
    const prefixed = await open(`/${locale}/native-collaboration`, init);
    expect(bare).toMatchObject({ location: null, status: 200 });
    expect(prefixed).toMatchObject({ location: null, status: 200 });
  });
}

// Only an answered page could carry language links, so the statuses show which
// addresses reach the page on each origin and which redirect first.
for (const [path, cookie, onSubdomain, underMeet] of [
  ['/', '', 307, 200],
  ['/vi', '', 307, 307],
  ['/login', '', 200, 307],
  ['/login', 'NEXT_LOCALE=vi', 200, 307],
  ['/vi/login', '', 200, 307],
  ['/en/login', '', 307, 307],
  ['/verify-token', '', 200, 307],
  ['/vi/verify-token', '', 200, 307],
  ['/native-collaboration', '', 200, 200],
  ['/native-collaboration', 'NEXT_LOCALE=vi', 200, 200],
  ['/en/native-collaboration', '', 200, 200],
  ['/vi/native-collaboration', '', 200, 200],
  ['/r/pmfe4p67f-s4z33jjmr-vv1zmrer', '', 200, 200],
  ['/vi/r/pmfe4p67f-s4z33jjmr-vv1zmrer', '', 307, 307],
  ['/personal/meetings', '', 307, 307],
] as const)
  for (const [origin, basePath, status] of [
    ['https://meet.tuturuuu.com', '', onSubdomain],
    ['https://tuturuuu.com', '/meet', underMeet],
  ] as const)
    it(`keeps a forged forwarded host out of ${origin}${basePath}${path} with cookie "${cookie}"`, async () => {
      const result = await open(
        basePath && path === '/' ? '' : path,
        { headers: { ...HOSTILE, cookie } },
        origin,
        basePath
      );
      expect(result).toMatchObject({ link: null, status });
      expect(result.headers).not.toContain('untrusted.invalid');
    });

for (const [path, target] of [
  ['/en/login', '/login'],
  ['/en/native-collaboration/other', '/native-collaboration/other'],
] as const)
  it(`still drops the language prefix from ${path}`, async () => {
    expect(await open(path)).toMatchObject({
      location: `https://meet.tuturuuu.com${target}`,
      status: 307,
    });
  });
