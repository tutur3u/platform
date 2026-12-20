import { createHash } from 'node:crypto';
import { NextResponse } from 'next/dist/server/web/spec-extension/response';
import { describe, expect, it } from 'vitest';
import { withBridgeRequest } from '../server/request-context';
import { resolvePageLocation } from './page-location';
import { resolveBridgePage } from './page-render';
import { resolvePageScope } from './page-scope';

describe('server page partitions', () => {
  const load = (cookie: string, href = '/alpha/timer') =>
    withBridgeRequest(
      new Request('https://track.test/', { headers: { cookie } }),
      async () => {
        const result = await resolveBridgePage({
          href,
          pages: [
            {
              pattern: '/[wsId]/timer',
              file: 'timer',
              defaults: { locale: 'en' },
            },
          ],
          modules: {
            timer: {
              page: async () => ({ default: async () => 'timer' }),
              layouts: [],
            },
          },
        });
        return result?.scope;
      }
    );

  it.each([
    'tuturuuu_app_session',
    'tuturuuu_web_app_session',
    'sb-demo-auth-token.1',
    '__Host-ttr_session',
    '__Host-meet-guest',
    'ttr_mfa_mobile_approval',
    'CF_Authorization',
    'CF_AppSession',
    'CF_Binding',
    'tuturuuu_web_account_device',
    'sb-x-auth-token%2E0',
    '__Secure-sb-demo-auth-token.0',
    'future_auth_cookie',
  ])(
    'partitions concurrent requests by %s without exposing credentials',
    async (name) => {
      const cookie = name + '=synthetic-private-value';
      const [a, b, same, outside, signedOut] = await Promise.all([
        load(cookie),
        load(name + '=replacement'),
        load(cookie + '; NEXT_LOCALE=vi'),
        load(cookie, '/vi/beta/timer'),
        load(''),
      ]);
      expect(a?.session).toMatch(/^[a-f0-9]{64}$/u);
      expect(a?.session).not.toBe(b?.session);
      expect(a?.session).not.toBe(signedOut?.session);
      expect(a).toEqual(same);
      expect(a?.workspace).toBe('alpha');
      expect(outside).toEqual({ session: a?.session, workspace: 'beta' });
    }
  );

  it.each([
    'NEXT_LOCALE',
    'NEXT_THEME',
    'theme',
    'sidebar_state',
    'sidebar-collapsed',
    'NEXT_SIDEBAR_COLLAPSED',
    'NEXT_SIDEBAR_SIZE',
    'sidebar-size',
    'sidebar-behavior',
    'sidebar-behavior-updated-at',
    'main-content-size',
    'ws-setup-attempted',
    '__cf_bm',
    '__cfseq',
    '_cfuvid',
  ])('keeps the session stable across %s changes', async (name) => {
    expect(await load('actor=one; ' + name + '=changed')).toEqual(
      await load('actor=one')
    );
  });

  it('separates the signed-out partition and canonicalizes names, order and chunks', async () => {
    expect(await load('')).not.toEqual(await load('__Host-ttr_session=one'));
    expect(
      await load('sb-x-auth-token%2E0=left; sb-x-auth-token.1=right')
    ).toEqual(
      await load('sb-x-auth-token.1=right; sb-x-auth-token.0=left; theme=dark')
    );
    expect(
      await load('sb-x-auth-token.0=left; sb-x-auth-token.1=right')
    ).not.toEqual(
      await load('sb-x-auth-token.0=left; sb-x-auth-token.1=other')
    );
    expect(await load('odd%name=a')).not.toEqual(await load('odd%name=b'));
    expect(await load('x=a; x=b')).not.toEqual(await load('x=b; x=a'));
  });

  it.each([
    'authorization',
    'cf-access-jwt-assertion',
    'cf-access-authenticated-user-email',
    'cf-access-client-id',
    'cf-access-client-secret',
  ])('includes %s without exposing it', async (name) => {
    const read = (value: string) =>
      withBridgeRequest(
        new Request('https://track.test/', { headers: { [name]: value } }),
        () => resolvePageScope('alpha')
      );
    const first = await read('one-synthetic');
    expect(first).not.toEqual(await read('two-synthetic'));
    expect(JSON.stringify(first)).not.toContain('one-synthetic');
  });

  it('uses a separate domain for the digest and never shares missing contexts', async () => {
    const inputs = [[], null, null, null, null, null];
    const expected = createHash('sha256')
      .update(JSON.stringify(['bridge-page', inputs, inputs, inputs]))
      .digest('hex');
    expect((await load(''))?.session).toBe(expected);
    expect(await resolvePageScope('alpha')).not.toEqual(
      await resolvePageScope('alpha')
    );
  });

  it('distinguishes effective proxy overrides even for identical function requests', async () => {
    const read = (cookie: string) =>
      withBridgeRequest(
        new Request('https://track.test/_serverFn/page'),
        async () => {
          await resolvePageLocation('/alpha/timer', {
            proxy: async () =>
              NextResponse.next({
                request: { headers: new Headers({ cookie }) },
              }),
          });
          return resolvePageScope('alpha');
        }
      );
    expect(await read('actor=one')).not.toEqual(await read('actor=two'));
  });

  it('partitions query capabilities without remounting on ordinary query edits', async () => {
    const first = await load('', '/alpha/timer?token=one');
    const second = await load('', '/alpha/timer?token=two');
    expect(first?.session).toBe(second?.session);
    expect(first?.capability).not.toEqual(second?.capability);
    expect(first?.capability).toMatch(/^[a-f0-9]{64}$/u);
    expect(await load('', '/alpha/timer?tab=one')).toEqual(
      await load('', '/alpha/timer?tab=two')
    );
  });
});
