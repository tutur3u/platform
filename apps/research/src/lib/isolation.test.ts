import { assertMountIsolationConfig } from '@tuturuuu/start-bridge/mount-isolation';
import { describe, expect, it } from 'vitest';
import {
  isolateResearchRequest,
  RESEARCH_ISOLATION,
  refuseResearchMutation,
  scopeResearchResponse,
} from '../../cloudflare/isolation';

const URL_ = 'https://tuturuuu.com/research/en/internal';
const AUTH = 'sb-fixture-auth-token';
const encode = (value: unknown) =>
  `base64-${Buffer.from(JSON.stringify(value)).toString('base64url')}`;
const decode = (value: string) =>
  JSON.parse(
    Buffer.from(value.replace(/^base64-/u, ''), 'base64url').toString()
  );
const session = encode({
  access_token: 'access-fixture',
  provider_refresh_token: 'provider-refresh-fixture',
  provider_token: 'provider-fixture',
  refresh_token: 'refresh-fixture',
});

function cookiesSeen(cookie: string) {
  const isolated = isolateResearchRequest(
    new Request(URL_, { headers: { cookie } })
  );
  return Object.fromEntries(
    (isolated.headers.get('cookie') ?? '')
      .split('; ')
      .filter(Boolean)
      .map((pair) => [
        pair.slice(0, pair.indexOf('=')),
        pair.slice(pair.indexOf('=') + 1),
      ])
  );
}

describe('Research mount isolation', () => {
  it('owns only its locale and last-workspace cookies', () => {
    expect(RESEARCH_ISOLATION).toEqual({
      ownedCookies: ['NEXT_LOCALE', 'research_last_ws'],
    });
    expect(() => assertMountIsolationConfig(RESEARCH_ISOLATION)).not.toThrow();
  });

  it('hands app code its own cookies, the sign-out markers and an access-token-only session', () => {
    const seen = cookiesSeen(
      [
        `${AUTH}=${session}`,
        'NEXT_LOCALE=vi',
        'research_last_ws=ws',
        '__Host-tuturuuu_app_signed_out=1',
        'tuturuuu_ended_sessions=ended',
        '__Host-ttr_session=handle',
        'tuturuuu_app_session=app',
        'finance_filter=foreign',
        `${AUTH}-code-verifier=pkce`,
      ].join('; ')
    );
    expect(Object.keys(seen).sort()).toEqual(
      [
        'NEXT_LOCALE',
        '__Host-tuturuuu_app_signed_out',
        'research_last_ws',
        AUTH,
        'tuturuuu_ended_sessions',
      ].sort()
    );
    expect(decode(seen[AUTH]!)).toEqual({
      access_token: 'access-fixture',
      expires_at: 0,
      refresh_token: '',
    });
  });

  it('reduces a chunked session and withholds a malformed one', () => {
    const seen = cookiesSeen(
      `${AUTH}.0=${session.slice(0, 40)}; ${AUTH}.1=${session.slice(40)}`
    );
    expect(Object.keys(seen)).toEqual([AUTH]);
    expect(decode(seen[AUTH]!).refresh_token).toBe('');
    expect(cookiesSeen(`${AUTH}=base64-nope`)).toEqual({});
  });

  it('drops session and foreign writes and scopes its own to the mount', () => {
    const headers = new Headers({ 'Clear-Site-Data': '"cookies"' });
    for (const value of [
      `${AUTH}=rotated; Path=/; HttpOnly`,
      `${AUTH}=; Path=/; Max-Age=0`,
      '__Host-ttr_session=handle; Path=/; Secure',
      'tuturuuu_ended_sessions=ended; Path=/',
      'finance_filter=foreign; Path=/',
      'NEXT_LOCALE=vi; Path=/; Domain=tuturuuu.com',
      'research_last_ws=ws; Max-Age=60; Path=/research; HttpOnly; Secure; SameSite=Lax',
    ])
      headers.append('Set-Cookie', value);
    const scoped = scopeResearchResponse(new Response('ok', { headers }));
    expect(scoped.headers.getSetCookie()).toEqual([
      'NEXT_LOCALE=vi; Path=/research; Secure',
      'research_last_ws=ws; Max-Age=60; HttpOnly; SameSite=Lax; Path=/research; Secure',
    ]);
    expect(scoped.headers.has('Clear-Site-Data')).toBe(false);
  });

  it('refuses a cross-origin or ambiguous signed-in mutation only', () => {
    const refuse = (method: string, cookie: string, origin: string) =>
      refuseResearchMutation(
        new Request(URL_, { method, headers: { cookie, origin } }),
        '/en/internal'
      )?.status ?? null;
    const own = 'https://tuturuuu.com';
    const signedIn = `${AUTH}=${session}`;
    expect(refuse('POST', signedIn, own)).toBeNull();
    expect(refuse('POST', signedIn, 'https://evil.example')).toBe(403);
    expect(refuse('POST', `${signedIn}; ${signedIn}`, own)).toBe(400);
    expect(refuse('GET', `${signedIn}; ${signedIn}`, own)).toBeNull();
  });
});
