import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ home: vi.fn() }));

vi.mock('@tuturuuu/auth/proxy', () => ({
  createCentralizedAuthProxy: () => async () => NextResponse.next(),
  propagateAuthCookies: vi.fn(),
}));
vi.mock('../lib/workspace-home-redirect', () => ({
  defaultWorkspaceHomeRedirectUrl: mocks.home,
}));

async function visit(path: string, cookie = '') {
  const { proxy } = await import('../proxy');
  return proxy(
    new NextRequest(`http://localhost${path}`, {
      headers: { cookie, 'user-agent': 'Mozilla/5.0' },
    })
  );
}

const rewrite = (response: Response) =>
  new URL(response.headers.get('x-middleware-rewrite')!).pathname;

describe('landing page at the app root', () => {
  beforeEach(() => {
    mocks.home.mockReset().mockResolvedValue(null);
  });

  it('serves a signed-out visitor in English and in Vietnamese', async () => {
    expect(rewrite(await visit('/'))).toBe('/en');
    const vietnamese = await visit('/vi');
    expect(vietnamese.headers.get('location')).toBeNull();
    expect(vietnamese.headers.get('set-cookie')).toContain('NEXT_LOCALE=vi');
  });

  it('keeps a saved Vietnamese choice on the root', async () => {
    const response = await visit('/', 'NEXT_LOCALE=vi');
    const location = response.headers.get('location');
    if (location) expect(new URL(location).pathname).toBe('/vi');
    else expect(rewrite(response)).toBe('/vi');
  });

  it('does not redirect /vi again for a saved Vietnamese choice', async () => {
    const response = await visit('/vi', 'NEXT_LOCALE=vi');
    expect(response.headers.get('location')).toBeNull();
  });

  it('sends a signed-in visitor on to their workspace', async () => {
    mocks.home.mockResolvedValue(new URL('http://localhost/personal'));
    const response = await visit('/');
    expect(response.headers.get('location')).toBe('http://localhost/personal');
  });

  it.each(['/?hash-nav=1', '/?no-redirect=1', '/vi?hash-nav=1'])(
    'lets a signed-in visitor stay on %s',
    async (path) => {
      mocks.home.mockResolvedValue(new URL('http://localhost/personal'));
      expect((await visit(path)).headers.get('location')).toBeNull();
    }
  );
});
