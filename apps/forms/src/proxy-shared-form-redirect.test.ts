import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pageAdapterMocks } from '../../../packages/auth/src/proxy/page-adapter-test-fixture';

vi.mock('next-intl/middleware', () => ({
  default: () => pageAdapterMocks.continuation,
}));
vi.mock('next-intl/navigation', () => ({
  createNavigation: () => ({}),
}));

import { proxy } from './proxy';

const signedIn = { cookie: 'sb-fixture-auth-token=shared' };

describe('legacy /shared/forms/<code> links', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://fixture.supabase.co');
    pageAdapterMocks.continuation.mockImplementation(() => NextResponse.next());
    pageAdapterMocks.refresh.mockResolvedValue({
      ok: false,
      error: 'Token expired',
    });
  });

  it.each([
    ['/shared/forms/xdEukB2AXhjE', {}],
    ['/shared/forms/xdEukB2AXhjE', signedIn],
    ['/vi/shared/forms/xdEukB2AXhjE?next=https://evil.com', signedIn],
  ])('308s %s to /f/<code> for any visitor', async (path, headers) => {
    const response = await proxy(
      new NextRequest(`https://forms.tuturuuu.com${path}`, { headers })
    );
    expect(response.status).toBe(308);
    expect(response.headers.get('location')).toBe(
      'https://forms.tuturuuu.com/f/xdEukB2AXhjE'
    );
    expect(pageAdapterMocks.refresh).not.toHaveBeenCalled();
  });

  it('keeps the /forms base on the tuturuuu.com mount', async () => {
    const response = await proxy(
      new NextRequest('https://tuturuuu.com/forms/shared/forms/xdEukB2AXhjE', {
        nextConfig: { basePath: '/forms' },
      })
    );
    expect(response.status).toBe(308);
    expect(response.headers.get('location')).toBe(
      'https://tuturuuu.com/forms/f/xdEukB2AXhjE'
    );
  });

  it('leaves invalid codes and other methods alone', async () => {
    for (const [path, method] of [
      ['/shared/forms/abc', 'GET'],
      ['/shared/forms/abcdef%2fevil', 'GET'],
      ['/shared/forms/xdEukB2AXhjE', 'POST'],
    ] as const) {
      const response = await proxy(
        new NextRequest(`https://forms.tuturuuu.com${path}`, { method })
      );
      expect(response.status).not.toBe(308);
      expect(response.headers.get('location') ?? '').not.toContain('/f/');
    }
  });
});
