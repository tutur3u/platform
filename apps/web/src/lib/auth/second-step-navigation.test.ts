// @vitest-environment node
import { NextRequest, NextResponse } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getSafeLocalReturnPath } from '@/app/[locale]/(auth)/login/return-url-helpers';
import { withWebProxyGuards } from '../web-proxy-guards';

vi.mock('../web-identity-abuse-guard', () => ({
  configureWebIdentityAbuseGuard: vi.fn(),
}));
vi.mock('../office/office-page-gate', () => ({
  guardOfficePage: (_request: NextRequest, response: NextResponse) => response,
}));

const CLI =
  '/api/cli/auth/start?state=abc&redirect_uri=http%3A%2F%2F127.0.0.1%3A4000%2Fcallback';
const SAML =
  '/api/v1/sso/saml/client-1/sso?SAMLRequest=fZJ%2BaQ%3D%3D&RelayState=a%2Fb&Signature=x%2By%3D';
const navigation = {
  'sec-fetch-dest': 'document',
  'sec-fetch-mode': 'navigate',
};

function assurance(status: 'required' | 'unavailable') {
  const response = NextResponse.json(
    { code: status === 'required' ? 'MFA_REQUIRED' : 'AUTH_UNAVAILABLE' },
    {
      status: status === 'required' ? 403 : 503,
      headers: { 'X-Tuturuuu-Auth-Assurance': status },
    }
  );
  response.cookies.set('sb-project-auth-token', 'renewed');
  return response;
}
function open(
  path: string,
  init: { headers?: Record<string, string>; method?: string } = {},
  answer: NextResponse = assurance('required')
) {
  vi.stubEnv('NEXT_PUBLIC_TUTURUUU_STAGING', '0');
  return withWebProxyGuards(async () => answer)(
    new NextRequest(`https://tuturuuu.com${path}`, {
      headers: navigation,
      ...init,
    })
  );
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('page loads that need the second step first', () => {
  it.each([
    ['CLI sign-in', CLI],
    ['CLI sign-in with a fresh code', `${CLI}&fresh_mfa=1`],
    ['single sign-on', SAML],
  ])('sends %s to the step and back', async (_name, path) => {
    const response = await open(path);
    expect(response.status).toBe(307);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const login = new URL(response.headers.get('location') ?? '');
    expect(login.origin).toBe('https://tuturuuu.com');
    expect(login.pathname).toBe('/login');
    expect(login.searchParams.get('mfa')).toBe('required');
    // The sign-in page accepts the address, unchanged to the byte.
    const next = login.searchParams.get('nextUrl');
    expect(next).toBe(path);
    expect(getSafeLocalReturnPath(next)).toBe(path);
  });

  it('keeps the renewed session and drops the old approval', async () => {
    const cookies = (await open(CLI)).headers.getSetCookie().join('\n');
    expect(cookies).toContain('sb-project-auth-token=renewed');
    expect(cookies).toContain('ttr_mfa_mobile_approval=;');
  });

  it.each([
    ['a fetch', CLI, { headers: { 'sec-fetch-mode': 'cors' } }],
    [
      'a frame',
      CLI,
      { headers: { ...navigation, 'sec-fetch-dest': 'iframe' } },
    ],
    ['a client without fetch metadata', CLI, { headers: {} }],
    ['a form', SAML, { method: 'POST' }],
    ['another API path', '/api/v1/users/me', {}],
    ['a longer path', '/api/cli/auth/start/more?state=abc', {}],
    ['a path inside another', '/api/v1/sso/saml/a/b/sso', {}],
  ])('keeps the API answer for %s', async (_name, path, init) => {
    const response = await open(path, init);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'MFA_REQUIRED' });
  });

  it('keeps an answer that asks to try again', async () => {
    const response = await open(CLI, {}, assurance('unavailable'));
    expect(response.status).toBe(503);
  });

  it('keeps a refusal that is about something else', async () => {
    const response = await open(
      CLI,
      {},
      NextResponse.json({ error: 'Blocked' }, { status: 403 })
    );
    expect(response.status).toBe(403);
  });

  it('always returns to this site, whatever the address holds', async () => {
    const response = await open(
      `${CLI}&nextUrl=https%3A%2F%2Fexample.org&returnUrl=%2F%2Fexample.org`
    );
    const login = new URL(response.headers.get('location') ?? '');
    expect(login.origin).toBe('https://tuturuuu.com');
    expect([...login.searchParams.keys()]).toEqual(['mfa', 'nextUrl']);
    expect(login.searchParams.get('nextUrl')).toMatch(
      /^\/api\/cli\/auth\/start\?/
    );
    for (const foreign of ['https://example.org/api/', '//example.org/api/'])
      expect(getSafeLocalReturnPath(foreign)).toBeNull();
  });
});
