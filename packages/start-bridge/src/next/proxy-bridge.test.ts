import { NextRequest } from 'next/dist/server/web/spec-extension/request';
import { NextResponse } from 'next/dist/server/web/spec-extension/response';
import { describe, expect, it, vi } from 'vitest';
import {
  bridgeRequest,
  cookies,
  headers,
  withBridgeRequest,
} from '../server/request-context';
import { defaultProxyMatches, dispatchThroughProxy } from './proxy-bridge';

const waitUntil = (promise: Promise<unknown>) => {
  void promise;
};

describe('proxy bridge (ported from Meet)', () => {
  it.each([503, 403])(
    'passes terminal %i through without cookies or dispatch',
    async (status) => {
      const terminal = NextResponse.json(
        {
          error:
            status === 503 ? 'App session refresh unavailable' : 'MFA required',
        },
        { status, headers: { 'cache-control': 'no-store' } }
      );
      const response = await dispatchThroughProxy({
        request: new Request('https://meet.tuturuuu.com/en/personal/meetings'),
        waitUntil,
        proxy: async () => {
          (await cookies()).set('pending', 'must-not-escape');
          bridgeRequest().responseHeaders.set('location', '/login');
          return terminal;
        },
        dispatch: async () => {
          throw new Error('Terminal auth response must stop dispatch');
        },
      });
      expect(response).toBe(terminal);
      expect(response.status).toBe(status);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.getSetCookie()).toEqual([]);
      expect(response.headers.get('location')).toBeNull();
      expect(await response.json()).toEqual({
        error:
          status === 503 ? 'App session refresh unavailable' : 'MFA required',
      });
    }
  );

  it('retains redirects, status, query and multiple response cookies', async () => {
    const response = await dispatchThroughProxy({
      request: new Request(
        'https://meet.tuturuuu.com/vi/login?next=%2Fr%2Fcode'
      ),
      waitUntil,
      proxy: async () => {
        const result = NextResponse.redirect(
          'https://tuturuuu.com/login?returnUrl=meet',
          307
        );
        result.cookies.set('app', 'one', { httpOnly: true, secure: true });
        result.cookies.set('refresh', 'two', { httpOnly: true, path: '/' });
        return result;
      },
      dispatch: async () => {
        throw new Error('Redirect must terminate dispatch');
      },
    });
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'https://tuturuuu.com/login?returnUrl=meet'
    );
    expect(response.headers.getSetCookie()).toHaveLength(2);
    expect(response.headers.getSetCookie().join('\n')).toContain('HttpOnly');
  });

  it.each([
    [307, 'session', 'private, no-store'],
    [403, 'session', 'private, no-store'],
    [307, 'NEXT_LOCALE', 'public, max-age=60'],
  ])(
    'caches a terminal %i that writes %s as %s',
    async (status, cookie, expected) => {
      const response = await dispatchThroughProxy({
        request: new Request('https://docs.tuturuuu.com/vi/login'),
        waitUntil,
        proxy: async () => {
          const result = new NextResponse(null, {
            status,
            headers: {
              'cache-control': 'public, max-age=60',
              'cdn-cache-control': 'max-age=60',
            },
          });
          result.cookies.set(cookie, 'value', { path: '/' });
          return result;
        },
        dispatch: async () => {
          throw new Error('A terminal response must stop dispatch');
        },
      });
      expect(response.status).toBe(status);
      expect(response.headers.get('cache-control')).toBe(expected);
      expect(response.headers.has('cdn-cache-control')).toBe(
        cookie === 'NEXT_LOCALE'
      );
      expect(response.headers.getSetCookie()).toEqual([
        `${cookie}=value; Path=/`,
      ]);
      expect(response.headers.has('x-middleware-set-cookie')).toBe(false);
    }
  );

  it('lets a sign-out route clear a session the middleware renewed', async () => {
    const response = await dispatchThroughProxy({
      request: new Request('https://docs.tuturuuu.com/api/auth/logout', {
        method: 'POST',
      }),
      waitUntil,
      proxy: async () => {
        const result = NextResponse.next();
        result.cookies.set('session', 'renewed', { path: '/' });
        return result;
      },
      dispatch: async () => {
        const result = NextResponse.json({ success: true });
        result.cookies.set('session', '', { maxAge: 0, path: '/' });
        return result;
      },
    });
    expect(response.headers.getSetCookie()).toEqual([
      'session=renewed; Path=/',
      'session=; Path=/; Max-Age=0',
    ]);
  });

  it.each([
    ['public, max-age=0, s-maxage=30', 'session', 'private, no-store'],
    [null, 'session', 'private, no-store'],
    ['private, max-age=60', 'session', 'private, no-store'],
    ['no-store', 'session', 'private, no-store'],
    ['public, s-maxage=30', 'NEXT_LOCALE', 'public, s-maxage=30'],
  ])(
    'caches %s with a %s cookie as %s',
    async (routePolicy, name, expected) => {
      const response = await dispatchThroughProxy({
        request: new Request('https://mail.tuturuuu.com/api/v1/public/pricing'),
        waitUntil,
        proxy: async () => {
          const result = NextResponse.next();
          result.cookies.set(name, 'value', { path: '/' });
          return result;
        },
        dispatch: async () =>
          new Response('{}', {
            headers: {
              'cdn-cache-control': 'public, max-age=30',
              ...(routePolicy && { 'cache-control': routePolicy }),
            },
          }),
      });
      expect(response.headers.get('cache-control')).toBe(expected);
      expect(response.headers.has('cdn-cache-control')).toBe(
        name === 'NEXT_LOCALE'
      );
    }
  );

  it.each([
    ['GET', '/vi/api/build-info', 404],
    ['POST', '/vi/demo', 405],
    ['GET', '/vi/demo', 307],
  ])(
    'answers %s %s with %i when the proxy redirects',
    async (method, path, status) => {
      const response = await dispatchThroughProxy({
        request: new Request(`https://tuturuuu.com/store${path}`, { method }),
        basePath: '/store',
        waitUntil,
        proxy: async (incoming) => {
          const target = new URL(incoming.url);
          target.pathname = target.pathname.replace('/vi/', '/');
          const result = NextResponse.redirect(target);
          result.cookies.set('NEXT_LOCALE', 'vi', { path: '/' });
          return result;
        },
        dispatch: async () => {
          throw new Error('A proxy redirect must not reach the app');
        },
      });
      expect(response.status).toBe(status);
      expect(response.headers.has('location')).toBe(status === 307);
      expect(response.headers.getSetCookie()).toEqual([
        'NEXT_LOCALE=vi; Path=/',
      ]);
    }
  );

  it.each([
    '/vi/api/v1/private',
    '/vi//api/v1/private',
    '/vi/%61pi/v1/private',
    '/vi/%2561pi/v1/private',
    '/vi%2Fapi/v1/private',
    '/VI/API/v1/private',
    '/vi/./api/v1/private',
    '/vi/%2e%2e/api/v1/private',
    '/vi/verify-token/../api/v1/private',
    '/vi/api/verify-token',
    '/vi/verify-token%2F..%2Fapi',
    '/vi/vi/vi/verify-token',
    '//evil.test/vi/verify-token',
  ])('never lets %s past a proxy that redirects it', async (path) => {
    const seen: string[] = [];
    const response = await dispatchThroughProxy({
      request: new Request(`https://store.tuturuuu.com${path}?token=once`),
      waitUntil,
      proxy: async (incoming) => {
        seen.push(incoming.nextUrl.pathname);
        const target = new URL(incoming.url);
        target.pathname = target.pathname.startsWith('/vi/')
          ? target.pathname.slice(3)
          : '/login';
        return NextResponse.redirect(target);
      },
      dispatch: async () => {
        throw new Error('A redirected request must not reach the app');
      },
    });
    expect(response.status).not.toBe(200);
    expect(new Set(seen).size).toBe(seen.length);
    const location = response.headers.get('location');
    if (location)
      expect(new URL(location).origin).toBe('https://store.tuturuuu.com');
  });

  it('runs a localized token handoff on the first request', async () => {
    const seen: string[] = [];
    const response = await dispatchThroughProxy({
      request: new Request(
        'https://store.tuturuuu.com/vi/verify-token?token=once',
        { headers: { cookie: 'NEXT_LOCALE=en; cart=1' } }
      ),
      waitUntil,
      proxy: async (incoming) => {
        seen.push(
          `${incoming.nextUrl.pathname}${incoming.nextUrl.search} ${incoming.headers.get('cookie')}`
        );
        const target = new URL(incoming.url);
        if (target.pathname.startsWith('/vi/')) {
          (await cookies()).set('session', 'renewed', { path: '/' });
          target.pathname = '/verify-token';
          const result = NextResponse.redirect(target);
          result.cookies.set('NEXT_LOCALE', 'vi', { path: '/' });
          return result;
        }
        const result = NextResponse.redirect(new URL('/demo', target));
        result.cookies.set('session', 'minted', { path: '/' });
        return result;
      },
      dispatch: async () => {
        throw new Error('A finished handoff must not reach the app');
      },
    });
    expect(seen).toEqual([
      '/vi/verify-token?token=once NEXT_LOCALE=en; cart=1',
      '/verify-token?token=once NEXT_LOCALE=vi; cart=1',
    ]);
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'https://store.tuturuuu.com/demo'
    );
    expect(response.headers.getSetCookie()).toEqual([
      'NEXT_LOCALE=vi; Path=/',
      'session=renewed; Path=/',
      'session=minted; Path=/',
    ]);
  });

  it('forwards middleware refreshed identity headers and locale rewrites', async () => {
    const response = await dispatchThroughProxy({
      request: new Request(
        'https://meet.tuturuuu.com/personal/meetings?page=2',
        { headers: { cookie: 'app=old', 'x-remove': 'old' } }
      ),
      waitUntil,
      proxy: async () => {
        const result = NextResponse.rewrite(
          'https://meet.tuturuuu.com/en/personal/meetings?page=2',
          {
            request: {
              headers: new Headers({
                cookie: 'app=refreshed',
                'x-locale': 'en',
              }),
            },
          }
        );
        result.cookies.set('app', 'refreshed', { httpOnly: true });
        result.headers.set('content-language', 'en');
        return result;
      },
      dispatch: async (request) => {
        expect(request.nextUrl.pathname).toBe('/en/personal/meetings');
        expect(request.nextUrl.search).toBe('?page=2');
        expect((await headers()).get('cookie')).toBe('app=refreshed');
        expect(request.headers.has('x-remove')).toBe(false);
        (await cookies()).set('second', 'value', {
          secure: true,
          sameSite: 'lax',
        });
        return Response.json({ ok: true });
      },
    });
    expect(await response.json()).toEqual({ ok: true });
    expect(response.headers.get('content-language')).toBe('en');
    expect(response.headers.get('x-middleware-rewrite')).toBeNull();
    expect(response.headers.getSetCookie()).toHaveLength(2);
  });

  it('preserves POST bodies and handler errors instead of replaying', async () => {
    let calls = 0;
    await expect(
      dispatchThroughProxy({
        request: new Request('https://meet.tuturuuu.com/api/meet-live/memory', {
          method: 'POST',
          body: '{"consent":true}',
        }),
        waitUntil,
        proxy: async () => NextResponse.next(),
        dispatch: async (request) => {
          calls++;
          expect(await request.json()).toEqual({ consent: true });
          throw new Error('unconfirmed write');
        },
      })
    ).rejects.toThrow('unconfirmed write');
    expect(calls).toBe(1);
  });

  it('keeps cookies and identity isolated across interleaved requests', async () => {
    let release: () => void = () => {
      throw new Error('Missing request barrier');
    };
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = withBridgeRequest(
      {
        request: new NextRequest('https://meet.tuturuuu.com/', {
          headers: { cookie: 'actor=first' },
        }),
        responseHeaders: new Headers(),
        waitUntil,
      },
      async () => {
        await barrier;
        expect((await cookies()).get('actor')?.value).toBe('first');
      }
    );
    await withBridgeRequest(
      {
        request: new NextRequest('https://meet.tuturuuu.com/', {
          headers: { cookie: 'actor=second' },
        }),
        responseHeaders: new Headers(),
        waitUntil,
      },
      async () => {
        expect((await cookies()).get('actor')?.value).toBe('second');
        release();
        await first;
        expect((await cookies()).get('actor')?.value).toBe('second');
      }
    );
    expect(() => bridgeRequest()).toThrow(
      'Start bridge request context unavailable'
    );
  });

  it('does not run document authentication for excluded assets', async () => {
    expect(defaultProxyMatches('/api/build-info')).toBe(true);
    for (const path of [
      '/favicon.ico',
      '/robots.txt',
      '/_next/static/a.js',
      '/media/a.png',
    ])
      expect(defaultProxyMatches(path)).toBe(false);
    const response = await dispatchThroughProxy({
      request: new Request('https://meet.tuturuuu.com/media/a.png'),
      waitUntil,
      proxy: async () => {
        throw new Error('Asset must bypass proxy');
      },
      dispatch: async () => new Response('asset'),
    });
    expect(await response.text()).toBe('asset');
  });

  it('rejects an external rewrite before dispatch', async () => {
    await expect(
      dispatchThroughProxy({
        request: new Request('https://meet.tuturuuu.com/'),
        waitUntil,
        proxy: async () => NextResponse.rewrite('https://external.example/'),
        dispatch: async () => {
          throw new Error('Must not dispatch');
        },
      })
    ).rejects.toThrow('Unexpected external middleware rewrite');
  });
});

it('passes the navigation observer through initial and forwarded contexts', async () => {
  const { redirect } = await import('./navigation');
  const { isRedirect } = await import('@tanstack/react-router');
  const observed: string[] = [];
  const observeNavigation = (href: string) => {
    observed.push(href);
  };
  const result = await dispatchThroughProxy({
    request: new Request('https://meet.tuturuuu.com/login'),
    waitUntil,
    observeNavigation,
    proxy: async () => {
      expect(bridgeRequest().observeNavigation).toBe(observeNavigation);
      return NextResponse.rewrite('https://meet.tuturuuu.com/en/login');
    },
    dispatch: async () => {
      expect(bridgeRequest().observeNavigation).toBe(observeNavigation);
      try {
        redirect('https://tuturuuu.com/login?next=x');
      } catch (error) {
        expect(isRedirect(error)).toBe(true);
      }
      return new Response('ok');
    },
  });
  expect(await result.text()).toBe('ok');
  expect(observed).toEqual(['https://tuturuuu.com/login?next=x']);
});

it('presents an app-relative nextUrl under a basePath', async () => {
  const response = await dispatchThroughProxy({
    request: new Request('https://tuturuuu.com/meet/r/abc?x=1'),
    basePath: '/meet',
    waitUntil,
    proxy: async (request) => {
      expect(request.nextUrl.pathname).toBe('/r/abc');
      expect(request.nextUrl.basePath).toBe('/meet');
      const target = request.nextUrl.clone();
      target.pathname = '/login';
      return NextResponse.redirect(target);
    },
    dispatch: async () => {
      throw new Error('Redirect must terminate dispatch');
    },
  });
  expect(response.headers.get('location')).toBe(
    'https://tuturuuu.com/meet/login?x=1'
  );
});

it('forwards a middleware rewrite to an allowed central origin only', async () => {
  const fetchSpy = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (input) => {
      const request = input as Request;
      expect(request.redirect).toBe('manual');
      expect(request.headers.get('host')).toBeNull();
      expect(await request.text()).toBe('{"a":1}');
      return new Response(`central ${request.method} ${request.url}`, {
        headers: { 'set-cookie': 'c=1; Path=/', connection: 'keep-alive' },
      });
    });
  const response = await dispatchThroughProxy({
    request: new Request('https://contacts.tuturuuu.com/api/topics/x', {
      method: 'POST',
      body: '{"a":1}',
      headers: { host: 'contacts.tuturuuu.com' },
    }),
    waitUntil,
    rewriteOrigins: ['https://tuturuuu.com'],
    proxy: async () =>
      NextResponse.rewrite('https://tuturuuu.com/api/v1/topics/x'),
    dispatch: async () => {
      throw new Error('Central rewrites must not dispatch locally');
    },
  });
  expect(await response.text()).toBe(
    'central POST https://tuturuuu.com/api/v1/topics/x'
  );
  expect(response.headers.getSetCookie()).toEqual(['c=1; Path=/']);
  expect(response.headers.get('connection')).toBeNull();
  fetchSpy.mockRestore();
  await expect(
    dispatchThroughProxy({
      request: new Request('https://contacts.tuturuuu.com/'),
      waitUntil,
      rewriteOrigins: ['https://tuturuuu.com'],
      proxy: async () => NextResponse.rewrite('https://evil.example/'),
      dispatch: async () => new Response('no'),
    })
  ).rejects.toThrow('Unexpected external middleware rewrite');
});
