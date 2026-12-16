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

async function open(path: string, cookie = '', init: RequestInit = {}) {
  const response = await dispatchThroughMeetProxy({
    request: new Request(`https://meet.tuturuuu.com${path}`, {
      headers: cookie ? { cookie } : {},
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
    const result = await open(path + QUERY, cookie);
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
        await open(`/${locale}/native-collaboration${QUERY}`, '', {
          headers: {
            'x-forwarded-host': 'untrusted.invalid',
            'x-forwarded-proto': 'http',
          },
          method,
        })
      ).toMatchObject({ location: null, status: 200 });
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
