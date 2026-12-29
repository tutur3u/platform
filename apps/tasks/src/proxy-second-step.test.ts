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
vi.mock('@tuturuuu/internal-api', () => ({
  withForwardedInternalApiAuth: () => ({}),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  isPersonalWorkspace: vi.fn(),
}));
vi.mock('next-intl/middleware', () => ({
  default: () => () => NextResponse.next(),
}));

import { proxy } from './proxy';

const SESSION = 'eyJheader.payload.signature';
const cookie = `sb-project-auth-token=base64-${Buffer.from(
  JSON.stringify({ access_token: SESSION })
).toString('base64url')}`;
const PATH = '/api/v1/workspaces/personal/tasks';

const addresses: Record<
  string,
  (headers: Record<string, string>) => NextRequest
> = {
  'its own address': (headers) =>
    new NextRequest(`https://tasks.tuturuuu.com${PATH}`, { headers }),
  'the shared address': (headers) =>
    new NextRequest(`https://tuturuuu.com/tasks${PATH}`, {
      headers,
      nextConfig: { basePath: '/tasks' },
    }),
};
const carriers: Record<string, Record<string, string>> = {
  'a sign-in token': { authorization: `Bearer ${SESSION}` },
  'a key beside a browser session': {
    authorization: 'Bearer ttr_synthetic',
    cookie,
  },
};
const cases = Object.keys(addresses).flatMap((address) =>
  Object.keys(carriers).map((carrier) => [carrier, address] as const)
);

function call(carrier: string, address: string) {
  return proxy(addresses[address]!(carriers[carrier]!));
}

function session(aal: 'aal1' | 'aal2') {
  mocks.getUser.mockResolvedValue({
    data: {
      user: {
        id: 'member',
        app_metadata: {},
        factors: [{ factor_type: 'totp', status: 'verified' }],
      },
    },
    error: null,
  });
  mocks.getClaims.mockResolvedValue({
    data: { claims: { sub: 'member', aal, session_id: 'session' } },
    error: null,
  });
}

describe('Tasks API second step', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
  });

  const writes = Object.entries(carriers);
  it.each(writes)('checks writes with %s', async (_, headers) => {
    session('aal1');
    const response = await proxy(
      new NextRequest(`https://tasks.tuturuuu.com${PATH}`, {
        method: 'POST',
        headers,
      })
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'MFA_REQUIRED' });
    expect(response.headers.get('x-middleware-next')).toBeNull();
  });

  it.each(cases)('asks for it with %s at %s', async (carrier, address) => {
    session('aal1');
    const response = await call(carrier, address);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'MFA_REQUIRED' });
    expect(response.headers.get('x-middleware-next')).toBeNull();
  });

  it.each(cases)('passes %s at %s afterwards', async (carrier, address) => {
    session('aal2');
    const response = await call(carrier, address);
    expect(response.headers.get('x-middleware-next')).toBe('1');
  });
});
