import { NextRequest } from '@tuturuuu/start-bridge/next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TTR_URL } from './constants/common';
import { proxy } from './proxy';

const mocks = vi.hoisted(() => ({
  guardApiProxyRequest: vi.fn(),
  refreshAppSessionForRequest: vi.fn(),
}));

vi.mock('@tuturuuu/auth/app-session', () => ({
  clearSupabaseAuthCookies: (_req: unknown, res: unknown) => res,
}));
vi.mock('@tuturuuu/auth/proxy', () => ({
  appSessionFailureResponse: () =>
    new Response('unauthorized', { status: 401 }),
  preserveMfaRecoveryCookies: (_req: unknown, res: unknown) => res,
  propagateAuthCookies: vi.fn(),
  refreshAppSessionForRequest: mocks.refreshAppSessionForRequest,
}));
vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  guardApiProxyRequest: mocks.guardApiProxyRequest,
}));

describe('rewise proxy build identity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.refreshAppSessionForRequest.mockResolvedValue({
      error: 'unauthorized',
      ok: false,
      response: new Response('unauthorized', { status: 401 }),
    });
  });

  it.each(['GET', 'HEAD'])(
    'admits an anonymous %s /api/build-info without a session check',
    async (method) => {
      const response = await proxy(
        new NextRequest('https://rewise.tuturuuu.com/api/build-info', {
          headers: { authorization: 'Bearer x', cookie: 'a=b' },
          method,
        })
      );
      expect(response.status).toBe(200);
      expect(mocks.refreshAppSessionForRequest).not.toHaveBeenCalled();
      expect(mocks.guardApiProxyRequest).toHaveBeenCalledOnce();
    }
  );

  it('applies the API rate limit to the build identity', async () => {
    mocks.guardApiProxyRequest.mockResolvedValueOnce(
      new Response('limited', { status: 429 })
    );
    const response = await proxy(
      new NextRequest('https://rewise.tuturuuu.com/api/build-info')
    );
    expect(response.status).toBe(429);
    expect(mocks.refreshAppSessionForRequest).not.toHaveBeenCalled();
  });

  it('keeps other API routes behind the session check', async () => {
    const response = await proxy(
      new NextRequest('https://rewise.tuturuuu.com/api/v1/chats')
    );
    expect(response.status).toBe(401);
    expect(mocks.refreshAppSessionForRequest).toHaveBeenCalledOnce();
  });

  it('does not exempt a write to the build identity path', async () => {
    const response = await proxy(
      new NextRequest('https://rewise.tuturuuu.com/api/build-info', {
        method: 'POST',
      })
    );
    expect(response.status).toBe(401);
    expect(mocks.refreshAppSessionForRequest).toHaveBeenCalledOnce();
  });
});

describe('rewise proxy Mira redirect', () => {
  it.each([
    ['https://rewise.tuturuuu.com/', '/mira'],
    [
      'https://rewise.tuturuuu.com/personal/c/chat-1?utm_source=x&x=1',
      '/mira?utm_source=x',
    ],
    ['https://rewise.tuturuuu.com/vi/personal/new', '/vi/mira'],
  ])('sends the page %s to Mira on Web', async (url, path) => {
    const response = await proxy(new NextRequest(url));
    expect(response.status).toBe(308);
    expect(response.headers.get('location')).toBe(new URL(path, TTR_URL).href);
    expect(mocks.refreshAppSessionForRequest).not.toHaveBeenCalled();
  });

  it.each([
    ['/', '*, vi-VN;q=0.9', '/vi/mira'],
    ['/', 'invalid_tag, *', '/mira'],
    ['/en/personal/new', 'vi-VN', '/en/mira'],
  ])(
    'uses the path locale or negotiates %s with %s',
    async (path, header, destination) => {
      const response = await proxy(
        new NextRequest(new URL(path, 'https://rewise.tuturuuu.com'), {
          headers: { 'accept-language': header },
        })
      );
      expect(response.headers.get('location')).toBe(
        new URL(destination, TTR_URL).href
      );
      if (path === '/')
        expect(response.headers.get('vary')).toContain('Accept-Language');
    }
  );

  it.each([
    ['/verify-token?token=abc&nextUrl=%2Fx', '/mira'],
    ['/vi/verify-token?token=abc&utm_source=mail', '/vi/mira'],
    ['/auth/confirm?token_hash=abc&type=email', '/mira'],
    ['/auth/confirm?token_hash=abc&utm_source=mail', '/mira'],
    ['/vi/auth/confirm?token_hash=abc&ref=x', '/vi/mira'],
    ['//vi/verify-token?utm_source=mail&ref=x', '/vi/mira'],
    ['/Verify-Token?utm_source=mail', '/mira'],
    ['/%76erify-token?utm_source=mail', '/mira'],
    ['/AUTH/confirm?ref=x', '/mira'],
    ['/VI//%61uth%2Fconfirm?ref=x', '/vi/mira'],
    ['/%ZZ?ref=x', '/mira'],
  ])(
    'drops the whole query when redirecting the auth page %s to Mira',
    async (path, destination) => {
      const response = await proxy(
        new NextRequest(`https://rewise.tuturuuu.com${path}`)
      );
      expect(response.status).toBe(308);
      expect(response.headers.get('location')).toBe(
        new URL(destination, TTR_URL).href
      );
    }
  );

  it.each([
    [
      '/personal/new?utm_source=mail&ref=x%20y',
      '/mira?utm_source=mail&ref=x+y',
    ],
    [
      '/personal?utm_source=a&utm_medium=b&utm_campaign=c&utm_term=d&utm_content=e&utm_id=f',
      '/mira?utm_source=a&utm_medium=b&utm_campaign=c&utm_term=d&utm_content=e&utm_id=f',
    ],
    ['/personal?utm_source=a&utm_source=b', '/mira?utm_source=a&utm_source=b'],
    // Every other name is dropped, including ones a block-list would miss.
    [
      '/personal?sig=s&utm_source=a&jwt=j&auth=x&ticket=t&ref=r&key=k&email=e%40example.com',
      '/mira?utm_source=a&ref=r',
    ],
    ['/vi?tab=chat', '/vi/mira'],
    ['/personal?q=a&q=b', '/mira'],
    ['/personal?token=only', '/mira'],
    ['/personal?utm_source=mail;token=secret', '/mira'],
    ['/personal?ref=a%3Bcode%3Db&utm_medium=email', '/mira?utm_medium=email'],
    [
      '/personal/c/1?token=t&code=c&access_token=a&state=s&nextUrl=%2Fx&returnUrl=y&redirect_uri=z&secret=s&sessionId=s&API_KEY=k&otp=1',
      '/mira',
    ],
    // Near misses of the allow-list: wrong case, empty or misspelt prefix,
    // and names that only contain an allowed one.
    [
      '/personal?UTM_SOURCE=a&Utm_source=b&REF=c&Ref=d&utm_=e&utm-source=f&utmsource=g&my_utm_source=h&referrer=i&ref_token=j&%72ef%0A=k&xref=l&utm_source-x=m&utm_X=n',
      '/mira',
    ],
  ])(
    'forwards only utm_* and ref when redirecting %s to Mira',
    async (path, destination) => {
      const response = await proxy(
        new NextRequest(new URL(path, 'https://rewise.tuturuuu.com'), {
          headers: { 'accept-language': 'en' },
        })
      );
      expect(response.status).toBe(308);
      expect(response.headers.get('location')).toBe(
        new URL(destination, TTR_URL).href
      );
    }
  );
});
