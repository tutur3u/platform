import { afterEach, expect, it, vi } from 'vitest';
import { originRequest } from './origin-request';
import { createHandler } from './worker';

const env = {
  FIXTURE_ORIGIN: 'https://ORIGIN.invalid:443/config?ignored=1#hash',
};
const cache = vi.fn(() => {
  throw new Error('Unexpected cache access');
});
const handle = createHandler({
  cache,
  now: Date.now,
  manifest: {
    locales: [],
    origins: { fixture: { env: 'FIXTURE_ORIGIN' } },
    default: { origin: 'web', cache: 'bypass' },
    routes: [
      {
        id: 'fixture',
        origin: 'fixture',
        cache: 'page',
        localized: false,
        exact: [],
        prefix: ['/'],
      },
    ],
  },
});

afterEach(() => {
  cache.mockClear();
  vi.unstubAllGlobals();
});

it.each([
  ['multiple leading slashes', '//fixture.invalid/path'],
  ['backslash', '/about\\child'],
  ['leading encoded slash', '/%2ffixture'],
  ['leading encoded backslash', '/%5Cfixture'],
  ['raw CRLF', '/about\r\nchild'],
  ['encoded path CRLF', '/about%0D%0achild'],
  ['encoded query CRLF', '/about?q=%0d%0A'],
])('rejects %s before cache access or dispatch', async (_label, path) => {
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  const url = `https://public.invalid${path}`;
  const request = new Request(url);
  // Preserve spellings that Request can normalize before the gateway sees them.
  Object.defineProperty(request, 'url', { value: url });
  expect((await handle(request, env)).status).toBe(400);
  expect(cache).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(() =>
    originRequest(request, new URL(env.FIXTURE_ORIGIN), undefined)
  ).toThrow('Invalid gateway forwarding URL');
});

it('forwards safe path and query to the canonical origin with manual redirects', async () => {
  const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetchMock);
  const path = '/about/a%2Fb//child?q=%2f&q=a+b&flag';
  const response = await handle(
    new Request(`https://public.invalid${path}`, {
      headers: { range: 'bytes=0-1' },
    }),
    env
  );
  expect(response.status).toBe(204);
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ url: `https://origin.invalid${path}` }),
    { redirect: 'manual' }
  );
});

it('omits configured userinfo from the outgoing request', () => {
  const request = new Request('https://public.invalid/about');
  const origin = new URL(env.FIXTURE_ORIGIN);
  origin.username = 'fixture';
  origin.password = 'fixture';
  expect(originRequest(request, origin, undefined).url).toBe(
    'https://origin.invalid/about'
  );
});
