import { expect, test } from 'bun:test';
import { forwardToRetainedOrigin } from './forward';

const secret = 'synthetic-api-forward-origin-secret-at-least-32';
const validEnv = {
  RETAINED_API_ORIGIN: 'https://retained.invalid',
  TRUSTED_PROXY_ORIGIN_SECRET: secret,
};

function makeRequest(url: string, init?: RequestInit) {
  const headers = new Headers(init?.headers);
  if (!headers.has('cf-connecting-ip')) {
    headers.set('cf-connecting-ip', '203.0.113.42');
  }
  const request = new Request('https://public.invalid/api/items', {
    ...init,
    headers,
  });
  Object.defineProperty(request, 'url', { value: url });
  return request;
}

test.each([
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
  'refuses path-smuggled destination (%s) without invoking fetcher',
  async (_label, path) => {
    const incoming = makeRequest(`https://public.invalid${path}`);
    let calls = 0;
    await expect(
      forwardToRetainedOrigin(incoming, validEnv, incoming.signal, async () => {
        calls++;
        return new Response();
      })
    ).rejects.toMatchObject({ status: 400 });
    expect(calls).toBe(0);
  }
);

test.each([
  ['plaintext http scheme', 'http://retained.invalid'],
  ['uppercase HTTP scheme', 'HTTP://retained.invalid'],
  ['mixed-case Http scheme', 'HtTp://retained.invalid'],
  ['ftp scheme', 'ftp://retained.invalid'],
  ['file scheme', 'file:///etc/passwd'],
  ['javascript scheme', 'javascript:alert(1)'],
  ['data scheme', 'data:text/plain,fixture'],
  ['ws scheme', 'ws://retained.invalid'],
  ['wss scheme', 'wss://retained.invalid'],
  ['gopher scheme', 'gopher://127.0.0.1:70/'],
  ['origin with username and password', 'https://user:pass@retained.invalid'],
  ['origin with username only', 'https://user@retained.invalid'],
  ['origin with password only', 'https://:pass@retained.invalid'],
  ['origin with path', 'https://retained.invalid/prefix'],
  ['origin with query', 'https://retained.invalid?debug=1'],
  ['origin with fragment', 'https://retained.invalid#section'],
  ['public apex domain', 'https://tuturuuu.com'],
  ['public apex domain uppercase', 'https://TUTURUUU.COM'],
  ['public apex domain with explicit port', 'https://tuturuuu.com:8443'],
  ['public subdomain', 'https://api.tuturuuu.com'],
  ['public subdomain with explicit port', 'https://api.tuturuuu.com:8443'],
  ['public IDN subdomain', 'https://bücher.tuturuuu.com'],
  ['public apex with trailing dot', 'https://tuturuuu.com.'],
  ['public subdomain with trailing dot', 'https://api.tuturuuu.com.'],
  ['public apex with trailing dot and port', 'https://tuturuuu.com.:8443'],
  ['same host as incoming', 'https://public.invalid'],
  ['same host as incoming with trailing dot', 'https://public.invalid.'],
])(
  'refuses invalid retained origin (%s) without invoking fetcher',
  async (_label, origin) => {
    const incoming = makeRequest('https://public.invalid/api/items');
    let calls = 0;
    await expect(
      forwardToRetainedOrigin(
        incoming,
        {
          RETAINED_API_ORIGIN: origin,
          TRUSTED_PROXY_ORIGIN_SECRET: secret,
        },
        incoming.signal,
        async () => {
          calls++;
          return new Response();
        }
      )
    ).rejects.toMatchObject({ status: 503 });
    expect(calls).toBe(0);
  }
);

test.each([
  ['http incoming on the default port', 'http://public.invalid/api/items'],
  ['http incoming on explicit port 80', 'http://public.invalid:80/api/items'],
])(
  'refuses a same-host retained origin for %s without invoking fetcher',
  async (_label, url) => {
    const incoming = makeRequest(url);
    let calls = 0;
    await expect(
      forwardToRetainedOrigin(
        incoming,
        {
          RETAINED_API_ORIGIN: 'https://public.invalid',
          TRUSTED_PROXY_ORIGIN_SECRET: secret,
        },
        incoming.signal,
        async () => {
          calls++;
          return new Response();
        }
      )
    ).rejects.toMatchObject({ status: 503 });
    expect(calls).toBe(0);
  }
);

test.each([
  [
    'uppercase HTTPS with default port',
    'HTTPS://RETAINED.invalid:443',
    'https://retained.invalid',
  ],
  ['mixed-case HTTPS', 'HtTpS://RETAINED.invalid', 'https://retained.invalid'],
  [
    'explicit non-default port',
    'https://retained.invalid:8443',
    'https://retained.invalid:8443',
  ],
  [
    'IDN Unicode host',
    'https://bücher.invalid',
    'https://xn--bcher-kva.invalid',
  ],
  [
    'IDN uppercase Unicode host with port',
    'HTTPS://MÜNCHEN.invalid:8443',
    'https://xn--mnchen-3ya.invalid:8443',
  ],
])(
  'forwards safe request to canonical retained origin (%s)',
  async (_label, origin, expectedOrigin) => {
    const incoming = makeRequest('https://public.invalid/api/items?page=1');
    let outgoingUrl: string | undefined;
    let redirectMode: RequestRedirect | undefined;
    let calls = 0;
    const response = await forwardToRetainedOrigin(
      incoming,
      {
        RETAINED_API_ORIGIN: origin,
        TRUSTED_PROXY_ORIGIN_SECRET: secret,
      },
      incoming.signal,
      async (outgoing) => {
        calls++;
        outgoingUrl = outgoing.url;
        redirectMode = outgoing.redirect;
        return new Response(null, { status: 204 });
      }
    );
    expect(response.status).toBe(204);
    expect(calls).toBe(1);
    expect(outgoingUrl).toBe(`${expectedOrigin}/api/items?page=1`);
    expect(redirectMode).toBe('manual');
  }
);

test.each([
  [
    'incoming URL credentials stripped',
    'https://user:pass@public.invalid/api/items',
    'https://retained.invalid/api/items',
  ],
  [
    'incoming literal scheme segment stays pinned',
    'https://public.invalid/http://127.0.0.1/admin',
    'https://retained.invalid/http://127.0.0.1/admin',
  ],
  [
    'incoming literal at-sign segment stays pinned',
    'https://public.invalid/@169.254.169.254/latest',
    'https://retained.invalid/@169.254.169.254/latest',
  ],
  [
    'incoming IDN host keeps origin pinned',
    'https://bücher.invalid/api/items',
    'https://retained.invalid/api/items',
  ],
])(
  'pins outgoing target to retained origin for %s',
  async (_label, incomingUrl, expectedUrl) => {
    const incoming = makeRequest(incomingUrl);
    let outgoingUrl: string | undefined;
    const response = await forwardToRetainedOrigin(
      incoming,
      validEnv,
      incoming.signal,
      async (outgoing) => {
        outgoingUrl = outgoing.url;
        return new Response(null, { status: 204 });
      }
    );
    expect(response.status).toBe(204);
    expect(outgoingUrl).toBe(expectedUrl);
    expect(new URL(outgoingUrl!).origin).toBe('https://retained.invalid');
  }
);

test.each([
  [301, 'http://169.254.169.254/latest/meta-data/'],
  [302, 'http://127.0.0.1:8080/admin'],
  [303, 'http://10.0.0.1/internal'],
  [307, 'http://[::1]/admin'],
  [308, 'http://[::ffff:127.0.0.1]/admin'],
  [302, 'http://0.0.0.0/'],
  [302, 'https://evil.invalid/steal'],
])('never follows %i redirect targeting %s', async (status, location) => {
  const incoming = makeRequest('https://public.invalid/api/items');
  let calls = 0;
  let redirectMode: RequestRedirect | undefined;
  const response = await forwardToRetainedOrigin(
    incoming,
    validEnv,
    incoming.signal,
    async (outgoing) => {
      calls++;
      redirectMode = outgoing.redirect;
      return new Response(null, { status, headers: { location } });
    }
  );
  expect(response.status).toBe(status);
  expect(response.headers.get('location')).toBe(location);
  expect(calls).toBe(1);
  expect(redirectMode).toBe('manual');
});
