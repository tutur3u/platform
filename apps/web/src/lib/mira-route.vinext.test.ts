import { describe, expect, it, vi } from 'vitest';

vi.mock('next/server', async () => import('vinext/shims/server'));

import { NextRequest } from 'vinext/shims/server';
import { miraPersonalRequest, rewriteMiraBuildInfoRequest } from './mira-route';

describe('mira-route under vinext NextRequest', () => {
  it('preserves the production origin and /personal path when rewriting /mira', () => {
    const req = new NextRequest('https://tuturuuu.com/mira?chat=1', {
      headers: { cookie: 'NEXT_LOCALE=en' },
    });

    const rewritten = miraPersonalRequest(
      req as unknown as Parameters<typeof miraPersonalRequest>[0]
    );

    expect(rewritten).not.toBeNull();
    expect(rewritten?.url).toBe('https://tuturuuu.com/personal?chat=1');
    expect(rewritten?.nextUrl.origin).toBe('https://tuturuuu.com');
    expect(rewritten?.nextUrl.pathname).toBe('/personal');
    expect(rewritten?.nextUrl.search).toBe('?chat=1');
    expect(rewritten?.headers.get('cookie')).toBe('NEXT_LOCALE=en');
  });

  it('returns null for localized /vi/mira so locale middleware canonicalizes first', () => {
    const req = new NextRequest('https://tuturuuu.com/vi/mira?chat=1');

    const rewritten = miraPersonalRequest(
      req as unknown as Parameters<typeof miraPersonalRequest>[0]
    );

    expect(rewritten).toBeNull();
  });

  it('rewrites /mira/api/build-info on the same origin without auth headers', () => {
    const req = new NextRequest('https://tuturuuu.com/mira/api/build-info', {
      headers: {
        cookie: 'sb-auth-token=secret',
        authorization: 'Bearer secret',
      },
    });

    const response = rewriteMiraBuildInfoRequest(
      req as unknown as Parameters<typeof rewriteMiraBuildInfoRequest>[0]
    );

    expect(response.headers.get('x-middleware-rewrite')).toBe(
      'https://tuturuuu.com/api/build-info'
    );
    expect(response.headers.get('x-middleware-request-cookie')).toBeNull();
    expect(
      response.headers.get('x-middleware-request-authorization')
    ).toBeNull();
  });
});
