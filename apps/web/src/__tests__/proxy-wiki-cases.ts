import { NextRequest, NextResponse } from 'next/server';
import { afterEach, expect, it, type Mock, vi } from 'vitest';

export function registerWikiProxyCases(mocks: {
  authProxy: Mock;
  isPersonalWorkspace: Mock;
}) {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  const navigationHeaders = {
    accept: 'text/html',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-dest': 'document',
  };

  it.each(['GET', 'HEAD'])(
    'redirects mounted Wiki %s before auth and personal normalization',
    async (method) => {
      vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'tasks,wiki');
      const { proxy } = await import('../proxy');
      const workspace = '11111111-1111-4111-8111-111111111111';
      const response = await proxy(
        new NextRequest(
          `https://tuturuuu.com/vi/${workspace}/wiki/space/page?ref=a&ref=b`,
          { method, headers: navigationHeaders }
        )
      );

      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe(
        `https://tuturuuu.com/wiki/${workspace}/space/page?ref=a&ref=b`
      );
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('vary')?.toLowerCase().split(/,\s*/)).toEqual(
        expect.arrayContaining([
          'accept',
          'sec-fetch-mode',
          'sec-fetch-dest',
          'upgrade',
          'rsc',
          'next-router-state-tree',
          'next-router-prefetch',
        ])
      );
      expect(response.cookies.get('NEXT_LOCALE')?.value).toBe('vi');
      expect(mocks.authProxy).not.toHaveBeenCalled();
      expect(mocks.isPersonalWorkspace).not.toHaveBeenCalled();
    }
  );

  it.each(['en', 'vi'])(
    'sets a secure host-only shared preference for explicit %s',
    async (locale) => {
      vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'wiki');
      const { proxy } = await import('../proxy');
      const response = await proxy(
        new NextRequest(`https://tuturuuu.com/${locale}/acme/wiki`, {
          headers: navigationHeaders,
        })
      );
      expect(response.headers.get('location')).toBe(
        'https://tuturuuu.com/wiki/acme'
      );
      const cookie = response.headers.get('set-cookie');
      expect(cookie).toContain(`NEXT_LOCALE=${locale};`);
      expect(cookie).toMatch(/; Path=\/(?:;|$)/i);
      expect(cookie).toMatch(/; Secure(?:;|$)/i);
      expect(cookie).toMatch(/; SameSite=Lax(?:;|$)/i);
      expect(cookie).not.toMatch(/domain=|max-age=|expires=/i);
    }
  );

  it.each([
    '/acme/wiki',
    '/ab/wiki',
    // RESERVED_WORKSPACE_HANDLES in @tuturuuu/utils/workspace-handle
    // includes both locales and the lookup is case-insensitive.
    '/EN/wiki',
    '/VI/wiki',
    '/Vi/wiki',
    '/en-US/wiki',
    '/xx/acme/wiki',
    '/EN/acme/wiki',
    '/en-US/acme/wiki',
    '/vi;/acme/wiki',
    '//acme/wiki',
  ])('does not set a locale from %s', async (path) => {
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'wiki');
    const { proxy } = await import('../proxy');
    const login = 'https://tuturuuu.com/login';
    mocks.authProxy.mockResolvedValue(NextResponse.redirect(login));
    const response = await proxy(
      new NextRequest('https://tuturuuu.com' + path, {
        headers: navigationHeaders,
      })
    );
    expect(response.headers.get('location')).toBe(
      path === '/acme/wiki' || path === '/ab/wiki' || path === '/en-US/wiki'
        ? 'https://tuturuuu.com/wiki/' + path.split('/')[1]
        : login
    );
    expect(response.cookies.get('NEXT_LOCALE')).toBeUndefined();
  });

  it.each([
    ['POST', {}, ''],
    ['PUT', {}, ''],
    ['DELETE', {}, ''],
    ['GET', { 'sec-fetch-mode': 'cors' }, ''],
    ['GET', { 'sec-fetch-mode': 'no-cors' }, ''],
    ['GET', { 'sec-fetch-dest': 'empty' }, ''],
    ['GET', { 'sec-fetch-dest': 'iframe' }, ''],
    ['GET', { accept: 'text/x-component, text/html;q=0.2' }, ''],
    ['GET', { upgrade: 'websocket' }, ''],
    ['GET', { RSC: '1' }, ''],
    ['GET', { 'Next-Router-State-Tree': 'tree' }, ''],
    ['GET', { 'Next-Router-Prefetch': '1' }, ''],
    ['GET', {}, '?_rsc=flight'],
  ] as const)('leaves %s %j %s with Web', async (method, headers, query) => {
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'wiki');
    const { proxy } = await import('../proxy');
    const login = 'https://tuturuuu.com/login';
    mocks.authProxy.mockResolvedValue(NextResponse.redirect(login));
    const response = await proxy(
      new NextRequest('https://tuturuuu.com/team/wiki/page' + query, {
        method,
        headers: { ...navigationHeaders, ...headers },
      })
    );
    expect(response.headers.get('location')).toBe(login);
  });

  it('keeps Web auth in control when Wiki is unmounted', async () => {
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'tasks');
    const { proxy } = await import('../proxy');
    const login = 'https://tuturuuu.com/login';
    mocks.authProxy.mockResolvedValue(NextResponse.redirect(login));

    const response = await proxy(
      new NextRequest('https://tuturuuu.com/personal/wiki/space/page', {
        headers: navigationHeaders,
      })
    );

    expect(mocks.authProxy).toHaveBeenCalledOnce();
    expect(response.headers.get('location')).toBe(login);
  });
}
