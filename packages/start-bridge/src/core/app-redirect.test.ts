import { describe, expect, it } from 'vitest';
import { localizedTokenHandoff, refuseMachineRedirect } from './app-redirect';

const ORIGIN = 'https://store.tuturuuu.com';

function redirect(status = 307) {
  const response = new Response(null, {
    status,
    headers: { location: `${ORIGIN}/login` },
  });
  response.headers.append('set-cookie', 'NEXT_LOCALE=vi; Path=/');
  response.headers.append('set-cookie', 'session=renewed; Path=/');
  return response;
}

describe('a redirect answered by an app proxy', () => {
  it.each([
    ['GET', '/vi/demo'],
    ['HEAD', '/en/demo'],
    ['GET', '/demo/checkout'],
    ['GET', '/apiary'],
    ['GET', '/vi/apiary'],
    ['GET', '/verify-token'],
    ['GET', '/%E0%A4%A'],
  ])('is kept for %s %s', (method, path) => {
    const response = redirect();
    expect(refuseMachineRedirect({ method }, path, response)).toBe(response);
  });

  it.each([
    ['GET', '/en/api/build-info', 404],
    ['HEAD', '/en/api/build-info', 404],
    ['POST', '/vi/api/build-info', 404],
    ['GET', '/vi/api/v1/users/me/profile', 404],
    ['POST', '/vi/_serverFn/abc', 404],
    ['GET', '/vi/%61pi/build-info', 404],
    ['GET', '/vi//api/build-info', 404],
    ['GET', '//api/build-info', 401],
    ['GET', '/api/v1/users/me/profile', 401],
    ['GET', '/.well-known/openid-configuration', 401],
    ['POST', '/vi/demo', 405],
    ['PUT', '/en/demo', 405],
    ['POST', '/demo/checkout', 401],
  ])('is refused for %s %s with %i', async (method, path, status) => {
    const response = refuseMachineRedirect({ method }, path, redirect());

    expect(response.status).toBe(status);
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('allow')).toBe(
      status === 405 ? 'GET, HEAD' : null
    );
    expect(response.headers.getSetCookie()).toEqual([
      'NEXT_LOCALE=vi; Path=/',
      'session=renewed; Path=/',
    ]);
    expect(await response.json()).toHaveProperty('error');
  });

  it('is kept when a write answers 303, except on a machine path', () => {
    const done = redirect(303);
    expect(refuseMachineRedirect({ method: 'POST' }, '/demo', done)).toBe(done);
    expect(
      refuseMachineRedirect({ method: 'POST' }, '/api/x', redirect(303)).status
    ).toBe(401);
  });

  it('never touches a response that is not a redirect', () => {
    for (const status of [200, 304, 401, 503]) {
      const response = new Response(null, { status });
      expect(
        refuseMachineRedirect({ method: 'POST' }, '/vi/api/x', response)
      ).toBe(response);
    }
  });
});

describe('a token handoff under a locale', () => {
  const to = (location: string) =>
    new Response(null, { status: 307, headers: { location } });
  const read = (path: string, location: string, method = 'GET') =>
    localizedTokenHandoff(
      { method, url: `${ORIGIN}${path}` },
      path.split('?')[0] ?? '',
      to(location)
    )?.pathname ?? null;

  it('continues at the address without the locale', () => {
    expect(read('/vi/verify-token?token=t', '/verify-token?token=t')).toBe(
      '/verify-token'
    );
  });

  it.each([
    [
      'another origin',
      '/vi/verify-token?token=t',
      'https://evil.test/verify-token?token=t',
    ],
    ['a lost token', '/vi/verify-token?token=t', '/verify-token'],
    ['the finished handoff', '/vi/verify-token?token=t', '/demo'],
    [
      'an unlocalized handoff',
      '/verify-token?token=t',
      '/verify-token?token=t',
    ],
    ['another page', '/vi/demo', '/demo'],
    [
      'the same address',
      '/vi/verify-token?token=t',
      '/vi/verify-token?token=t',
    ],
    ['another locale', '/en/verify-token?token=t', '/vi/verify-token?token=t'],
  ])('keeps the redirect for %s', (_, path, location) => {
    expect(read(path, location)).toBeNull();
  });

  it('keeps the redirect for a write', () => {
    expect(
      read('/vi/verify-token?token=t', '/verify-token?token=t', 'POST')
    ).toBeNull();
  });
});
