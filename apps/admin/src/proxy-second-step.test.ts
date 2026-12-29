import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getClaims: vi.fn(),
  getUser: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/proxy', () => ({
  updateSession: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => {
    // No approval on the phone.
    const query: Record<string, unknown> = {
      maybeSingle: async () => ({ data: null, error: null }),
    };
    for (const method of ['select', 'eq', 'not', 'order', 'limit'])
      query[method] = () => query;
    return {
      auth: { getClaims: mocks.getClaims, getUser: mocks.getUser },
      from: () => query,
    };
  },
  createClient: vi.fn(),
}));
vi.mock('@tuturuuu/utils/offline-download-guard', () => ({
  guardOfflineDownloadRequest: async () => null,
}));
vi.mock('./lib/admin-access/page-gate', () => ({
  runAdminAccessPageGate: async () => ({ kind: 'continue' }),
}));
vi.mock('next-intl/middleware', () => ({
  default: () => () => NextResponse.next(),
}));
vi.mock('next-intl/navigation', () => ({
  createNavigation: () => ({}),
}));

import { proxy } from './proxy';

const SESSION = 'eyJheader.payload.signature';
const cookie = `sb-project-auth-token=base64-${Buffer.from(
  JSON.stringify({ access_token: SESSION })
).toString('base64url')}`;

function call(headers: Record<string, string>) {
  return proxy(
    new NextRequest(
      'https://infrastructure.tuturuuu.com/api/v1/infrastructure/users',
      { headers }
    )
  );
}
function session(aal: 'aal1' | 'aal2') {
  mocks.getUser.mockResolvedValue({
    data: {
      user: {
        id: 'operator',
        app_metadata: {},
        factors: [{ factor_type: 'totp', status: 'verified' }],
      },
    },
    error: null,
  });
  mocks.getClaims.mockResolvedValue({
    data: { claims: { sub: 'operator', aal, session_id: 'session' } },
    error: null,
  });
}

describe('Admin API second step', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
  });

  const carriers: [string, Record<string, string>][] = [
    ['a sign-in token', { authorization: `Bearer ${SESSION}` }],
    [
      'a key beside a browser session',
      { authorization: 'Bearer ttr_synthetic', cookie },
    ],
  ];

  it.each(carriers)('asks for it with %s', async (_name, headers) => {
    session('aal1');
    const response = await call(headers);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'MFA_REQUIRED' });
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it.each(carriers)('passes %s once it is done', async (_name, headers) => {
    session('aal2');
    const response = await call(headers);
    expect(response.headers.get('x-middleware-next')).toBe('1');
  });

  it('leaves a key on its own to the route', async () => {
    const response = await call({ authorization: 'Bearer ttr_synthetic' });
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(mocks.getUser).not.toHaveBeenCalled();
  });
});
