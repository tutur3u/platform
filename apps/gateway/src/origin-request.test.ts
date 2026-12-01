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
  ['leading double-encoded slash', '/%252ffixture'],
  ['leading double-encoded backslash', '/%255Cfixture'],
  ['raw NUL byte', '/about\0child'],
  ['encoded path NUL byte', '/about%00child'],
  ['encoded query NUL byte', '/about?q=%00'],
  ['raw CRLF', '/about\r\nchild'],
  ['encoded path CRLF', '/about%0D%0achild'],
  ['encoded query CRLF', '/about?q=%0d%0A'],
  ['encoded path tab', '/about%09child'],
  ['encoded query tab', '/about?q=%09'],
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

it.each([
  ['IPv4 loopback via double slash', '//127.0.0.1/admin'],
  ['IPv4 loopback via backslash', '/\\127.0.0.1/admin'],
  ['IPv4 RFC1918 10/8', '//10.0.0.1/internal'],
  ['IPv4 RFC1918 172.16/12', '//172.16.0.1/internal'],
  ['IPv4 RFC1918 192.168/16', '//192.168.1.1/internal'],
  ['IPv4 link-local metadata', '//169.254.169.254/latest/meta-data/'],
  ['IPv4 link-local via encoded slash', '/%2f169.254.169.254/latest'],
  ['IPv4 unspecified', '//0.0.0.0/'],
  ['IPv6 loopback', '//[::1]/admin'],
  ['IPv6 unspecified', '//[::]/'],
  ['IPv6 link-local', '//[fe80::1]/'],
  ['IPv6 unique local fc00', '//[fc00::1]/'],
  ['IPv6 unique local fd00', '//[fd12:3456:789a::1]/'],
  ['IPv4-mapped IPv6 dotted loopback', '//[::ffff:127.0.0.1]/admin'],
  ['IPv4-mapped IPv6 dotted metadata', '//[::ffff:169.254.169.254]/latest'],
  ['IPv4-mapped IPv6 hex loopback', '//[::ffff:7f00:1]/admin'],
  ['IPv4-mapped IPv6 via encoded backslash', '/%5c[::ffff:127.0.0.1]/admin'],
  ['decimal integer IPv4', '//2130706433/admin'],
  ['decimal integer metadata IPv4', '//2852039166/latest/meta-data/'],
  ['hexadecimal IPv4', '//0x7f000001/admin'],
  ['mixed hex IPv4', '//0x7f.0.0.1/admin'],
  ['encoded slash hex metadata IPv4', '/%2f0xa9fea9fe/latest'],
  ['octal IPv4', '//0177.0.0.1/admin'],
  ['padded octal IPv4', '//0177.0000.0000.0001/admin'],
  ['shorthand IPv4 loopback', '//127.1/admin'],
  ['shorthand IPv4 private via backslash', '/\\10.1/internal'],
  ['localhost hostname', '//localhost/admin'],
  ['localhost FQDN with trailing dot', '//localhost./admin'],
  ['localhost subdomain', '//sub.localhost/admin'],
  ['cloud metadata internal hostname', '//metadata.google.internal/v1/'],
  ['mDNS local hostname via backslash', '/\\service.local/secret'],
  ['dot-segment collapse to double slash', '/a/..//169.254.169.254/latest'],
  ['encoded dot collapse to double slash', '/%2e//127.0.0.1/admin'],
  ['dot-segment collapse to encoded slash', '/a/../%2f127.0.0.1/admin'],
  ['dot-segment collapse to encoded backslash', '/a/../%5c169.254.169.254/'],
  ['credentials-in-path smuggling', '//user:pass@127.0.0.1/admin'],
  ['encoded slash with credentials', '/%2fuser:pass@169.254.169.254/'],
  ['Unicode IDN host smuggling', '//bücher.invalid/path'],
  ['punycode IDN host smuggling', '//xn--bcher-kva.invalid/path'],
  ['backslash IDN host smuggling', '/\\bücher.invalid/path'],
  ['scheme smuggling via double slash', '//http://127.0.0.1/admin'],
  ['file scheme smuggling via backslash', '/\\file:///etc/passwd'],
  ['gopher scheme via encoded slash', '/%2fgopher://127.0.0.1:70/'],
  ['explicit port on IPv4 loopback', '//127.0.0.1:8080/admin'],
  ['explicit port on metadata IPv4', '//169.254.169.254:80/latest'],
  ['explicit port on IPv6 loopback', '//[::1]:3000/admin'],
  ['explicit port on RFC1918 via encoded slash', '/%2f10.0.0.1:6379/'],
])(
  'refuses path-smuggled destination (%s) before cache or fetch',
  async (_label, path) => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const url = `https://public.invalid${path}`;
    const request = new Request(url);
    Object.defineProperty(request, 'url', { value: url });
    expect((await handle(request, env)).status).toBe(400);
    expect(cache).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(() =>
      originRequest(request, new URL(env.FIXTURE_ORIGIN), undefined)
    ).toThrow('Invalid gateway forwarding URL');
  }
);

it.each([
  ['ftp', 'ftp://origin.invalid/'],
  ['file', 'file:///etc/passwd'],
  ['javascript', 'javascript:alert(1)'],
  ['data', 'data:text/plain,fixture'],
  ['ws', 'ws://origin.invalid/'],
  ['wss', 'wss://origin.invalid/'],
  ['gopher', 'gopher://127.0.0.1:70/'],
])(
  'refuses non-HTTP(S) configured origin scheme (%s) without fetching',
  async (_label, originUrl) => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const request = new Request('https://public.invalid/about');
    expect(() => originRequest(request, new URL(originUrl), undefined)).toThrow(
      'Invalid gateway HTTP origin'
    );
    expect((await handle(request, { FIXTURE_ORIGIN: originUrl })).status).toBe(
      503
    );
    expect(cache).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  }
);

it.each([
  [
    'uppercase HTTPS default port',
    'HTTPS://ORIGIN.invalid:443',
    'https://origin.invalid',
  ],
  [
    'mixed-case HTTPS explicit port',
    'HtTpS://ORIGIN.invalid:8443',
    'https://origin.invalid:8443',
  ],
  [
    'uppercase HTTP default port',
    'HTTP://ORIGIN.invalid:80',
    'http://origin.invalid',
  ],
  [
    'mixed-case HTTP explicit port',
    'HtTp://ORIGIN.invalid:8080',
    'http://origin.invalid:8080',
  ],
  [
    'IDN Unicode host',
    'https://bücher.invalid:443',
    'https://xn--bcher-kva.invalid',
  ],
  [
    'IDN uppercase Unicode host with port',
    'HTTPS://MÜNCHEN.invalid:8443',
    'https://xn--mnchen-3ya.invalid:8443',
  ],
  [
    'configured credentials stripped with explicit port',
    'https://user:pass@ORIGIN.invalid:8443/ignored?x=1#y',
    'https://origin.invalid:8443',
  ],
])(
  'canonicalizes valid configured origin (%s) and forwards safely',
  async (_label, configuredOrigin, expectedOrigin) => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const response = await handle(
      new Request('https://public.invalid/about?page=1', {
        headers: { range: 'bytes=0-1' },
      }),
      { FIXTURE_ORIGIN: configuredOrigin }
    );
    expect(response.status).toBe(204);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ url: `${expectedOrigin}/about?page=1` }),
      { redirect: 'manual' }
    );
  }
);

it.each([
  [
    'incoming URL credentials stripped',
    'https://user:pass@public.invalid/about',
    'https://origin.invalid/about',
  ],
  [
    'incoming literal scheme segment stays pinned',
    'https://public.invalid/http://127.0.0.1/admin',
    'https://origin.invalid/http://127.0.0.1/admin',
  ],
  [
    'incoming literal at-sign segment stays pinned',
    'https://public.invalid/@169.254.169.254/latest',
    'https://origin.invalid/@169.254.169.254/latest',
  ],
  [
    'incoming IDN host keeps origin pinned',
    'https://bücher.invalid/about',
    'https://origin.invalid/about',
  ],
])(
  'pins outgoing target to configured origin for %s',
  (_label, incomingUrl, expectedUrl) => {
    const request = new Request('https://public.invalid/about');
    Object.defineProperty(request, 'url', { value: incomingUrl });
    const outgoing = originRequest(
      request,
      new URL(env.FIXTURE_ORIGIN),
      undefined
    );
    expect(outgoing.url).toBe(expectedUrl);
    expect(new URL(outgoing.url).origin).toBe('https://origin.invalid');
  }
);

it.each([
  [301, 'http://169.254.169.254/latest/meta-data/'],
  [302, 'http://127.0.0.1:8080/admin'],
  [303, 'http://10.0.0.1/internal'],
  [307, 'http://[::1]/admin'],
  [308, 'http://[::ffff:127.0.0.1]/admin'],
  [302, 'http://0.0.0.0/'],
  [302, 'https://evil.invalid/steal'],
])('never follows %i redirect targeting %s', async (status, location) => {
  const fetchMock = vi.fn(
    async () =>
      new Response(null, {
        status,
        headers: { location },
      })
  );
  vi.stubGlobal('fetch', fetchMock);
  const response = await handle(
    new Request('https://public.invalid/about', {
      headers: { range: 'bytes=0-1' },
    }),
    { ...env, PUBLIC_HOST: 'public.invalid' }
  );
  expect(response.status).toBe(status);
  expect(response.headers.get('location')).toBe(location);
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ url: 'https://origin.invalid/about' }),
    { redirect: 'manual' }
  );
  expect(cache).not.toHaveBeenCalled();
});
