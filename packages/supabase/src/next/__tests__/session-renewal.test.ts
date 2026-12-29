import { createServerClient } from '@supabase/ssr';
import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { updateSession } from '../proxy';
import {
  isSessionRenewalDue,
  shouldRenewSessionEarly,
} from '../session-renewal';

const calls = vi.hoisted(() => [] as string[]);
const renewal = vi.hoisted(() => ({ error: null as Error | null }));
vi.mock('@supabase/ssr', () => ({
  createServerClient: vi.fn(() => ({
    auth: {
      getClaims: async () => {
        calls.push('getClaims');
        return { data: null };
      },
      refreshSession: async () => {
        calls.push('refreshSession');
        return { data: { session: null }, error: renewal.error };
      },
    },
  })),
}));

const now = 1_800_000_000_000;
const ending = (seconds: number, refresh_token = 'refresh') => ({
  expires_at: now / 1000 + seconds,
  refresh_token,
});

describe('session renewal times', () => {
  it.each([
    [-60, true, false],
    [89, true, false],
    [90, true, true],
    [329, true, true],
    [330, false, true],
    [389, false, true],
    [390, false, false],
    [3600, false, false],
  ])('%s s before the end: due %s, early %s', (seconds, due, early) => {
    expect(isSessionRenewalDue(ending(seconds), now)).toBe(due);
    expect(shouldRenewSessionEarly(ending(seconds), now)).toBe(early);
  });

  it('never applies to a session that cannot be renewed', () => {
    for (const session of [
      null,
      undefined,
      {},
      ending(10, ''),
      ending(200, ''),
      { refresh_token: 'refresh' },
    ]) {
      expect(isSessionRenewalDue(session, now)).toBe(false);
      expect(shouldRenewSessionEarly(session, now)).toBe(false);
    }
  });
});

describe('updateSession', () => {
  beforeEach(() => {
    calls.length = 0;
    renewal.error = null;
    vi.mocked(createServerClient).mockClear();
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'test-key');
  });

  it.each([
    ['ends in 5 min', 300, 'refresh', ['refreshSession', 'getClaims']],
    // `getClaims` renews this one. The stand-in does not, so the proxy asks why.
    ['ends in 1 min', 60, 'refresh', ['getClaims', 'refreshSession']],
    ['ends in 1 h', 3600, 'refresh', ['getClaims']],
    ['has no refresh token', 300, '', ['getClaims']],
  ])('handles a session that %s', async (_label, seconds, token, expected) => {
    const session = JSON.stringify({
      access_token: 'access',
      expires_at: Math.floor(Date.now() / 1000) + seconds,
      refresh_token: token,
    });
    await updateSession(
      new NextRequest('https://tuturuuu.com/api/v1/users/me', {
        headers: {
          cookie: `sb-project-auth-token=base64-${Buffer.from(session).toString('base64url')}`,
        },
      })
    );
    expect(calls).toEqual(expected);
  });

  const forwarded = async (seconds: number) => {
    const value = Buffer.from(
      JSON.stringify({
        access_token: 'access',
        expires_at: Math.floor(Date.now() / 1000) + seconds,
        refresh_token: 'refresh',
      })
    ).toString('base64url');
    const request = new NextRequest('https://tuturuuu.com/api/v1/users/me', {
      headers: {
        cookie: `sb-project-auth-token.0=base64-${value.slice(0, 20)}; sb-project-auth-token.1=${value.slice(20)}; theme=dark`,
      },
    });
    const { res } = await updateSession(request);
    const session = request.cookies
      .getAll()
      .filter(({ name }) => name.startsWith('sb-'))
      .map(({ value: part }) => part)
      .join('')
      .replace('base64-', '');
    return {
      response: res,
      theme: request.cookies.get('theme')?.value,
      session: JSON.parse(Buffer.from(session, 'base64url').toString()),
    };
  };

  it.each([60, 300])(
    'keeps only the access token once the refresh token is refused (%s s left)',
    async (seconds) => {
      renewal.error = new AuthApiError(
        'Invalid Refresh Token',
        400,
        'refresh_token_not_found'
      );
      const { response, session, theme } = await forwarded(seconds);
      expect(session).toMatchObject({
        access_token: 'access',
        refresh_token: '',
      });
      expect(isSessionRenewalDue(session)).toBe(false);
      expect(theme).toBe('dark');
      // The browser keeps its own cookies.
      expect(response.headers.getSetCookie().join()).not.toContain(
        'sb-project-auth-token='
      );
      expect(calls.filter((call) => call === 'refreshSession')).toHaveLength(1);
    }
  );

  it.each([60, 300])(
    'leaves the session due when the renewal can be tried again (%s s left)',
    async (seconds) => {
      renewal.error = new AuthRetryableFetchError('Service unavailable', 503);
      const { session } = await forwarded(seconds);
      expect(session.refresh_token).toBe('refresh');
      expect(isSessionRenewalDue(session)).toBe(true);
    }
  );
});
