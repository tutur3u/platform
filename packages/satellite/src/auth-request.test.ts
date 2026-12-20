import type { AppCoordinationTokenClaims } from '@tuturuuu/auth/app-coordination';
import { signedInLoaderTiming } from '@tuturuuu/utils/signed-in-loader-timing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  claims: vi.fn(),
  user: vi.fn(),
  profile: vi.fn(),
  forward: vi.fn(),
}));

vi.mock('@tuturuuu/auth/app-session', () => ({
  APP_SESSION_SCOPE: 'app-session',
  getAppSessionClaimsFromRequest: mocks.claims,
  getAppSessionUserFromRequest: mocks.user,
}));
vi.mock('@tuturuuu/internal-api', () => ({
  getCurrentUserProfile: mocks.profile,
  withForwardedInternalApiAuth: mocks.forward,
}));

import {
  getSatelliteAppSessionFromRequest,
  getSatelliteAppSessionUserFromRequest,
  getSatelliteCurrentUserFromRequest,
  isRefreshRequested,
  readSatelliteCurrentUserFromRequest,
} from './auth-request';

const claims = {
  aud: 'tuturuuu-api',
  email: 'synthetic@example.com',
  exp: 1_800_000_000,
  iat: 1_700_000_000,
  iss: 'tuturuuu',
  jti: 'synthetic-session',
  origin_app: 'web',
  scopes: ['app-session'],
  sub: 'synthetic-user',
  target_app: 'tools',
  typ: 'app_coordination',
} satisfies AppCoordinationTokenClaims;

function context() {
  return {
    request: new Request('https://tools.example.com', {
      headers: { authorization: 'Bearer synthetic-session' },
    }),
    targetApp: 'tools' as const,
    getSupabaseSessionUser: vi.fn().mockResolvedValue(null),
  };
}

describe('request-scoped satellite authentication', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.claims.mockReturnValue(null);
    mocks.user.mockReturnValue(null);
    mocks.forward.mockImplementation((headers: Headers) => ({ headers }));
  });

  it('does not restore an app-only signed-out actor from the shared session', async () => {
    const options = context();
    options.request.headers.set('cookie', '__Host-tuturuuu_app_signed_out=1');
    options.getSupabaseSessionUser.mockResolvedValue({ id: 'fixture-central' });
    await expect(
      getSatelliteAppSessionFromRequest(options)
    ).resolves.toBeNull();
    await expect(
      getSatelliteAppSessionUserFromRequest(options)
    ).resolves.toBeNull();
    await expect(
      getSatelliteCurrentUserFromRequest(options)
    ).resolves.toBeNull();
    expect(options.getSupabaseSessionUser).not.toHaveBeenCalled();
    expect(mocks.profile).not.toHaveBeenCalled();
  });

  it('passes the explicit request and target to the claims verifier', async () => {
    const options = context();
    mocks.claims.mockReturnValue(claims);
    await expect(getSatelliteAppSessionFromRequest(options)).resolves.toBe(
      claims
    );
    expect(mocks.claims).toHaveBeenCalledWith(
      { headers: options.request.headers },
      { targetApp: 'tools' }
    );
    expect(options.getSupabaseSessionUser).not.toHaveBeenCalled();
  });

  it('returns the verified app user without consulting the fallback', async () => {
    const options = context();
    const user = { id: claims.sub };
    mocks.user.mockReturnValue(user);
    await expect(getSatelliteAppSessionUserFromRequest(options)).resolves.toBe(
      user
    );
    expect(mocks.user).toHaveBeenCalledWith(
      { headers: options.request.headers },
      { targetApp: 'tools' }
    );
    expect(options.getSupabaseSessionUser).not.toHaveBeenCalled();
  });

  it('does not manufacture an actor when verification and fallback reject', async () => {
    const options = context();
    await expect(
      getSatelliteAppSessionFromRequest(options)
    ).resolves.toBeNull();
    await expect(
      getSatelliteAppSessionUserFromRequest(options)
    ).resolves.toBeNull();
    await expect(
      getSatelliteCurrentUserFromRequest(options)
    ).resolves.toBeNull();
    expect(mocks.profile).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'starts the profile before Supabase resolves only with verified app claims (%s)',
    async (hasAppSession) => {
      const options = context();
      if (hasAppSession) mocks.claims.mockReturnValue(claims);
      const session = Promise.withResolvers<{ id: string }>();
      options.getSupabaseSessionUser.mockReturnValue(session.promise);
      mocks.profile.mockResolvedValue({ id: claims.sub });

      const result = getSatelliteCurrentUserFromRequest(options);
      expect(mocks.profile).toHaveBeenCalledTimes(hasAppSession ? 1 : 0);

      session.resolve({ id: claims.sub });
      await expect(result).resolves.toMatchObject({ id: claims.sub });
      expect(mocks.profile).toHaveBeenCalledTimes(1);
    }
  );

  it('records the central fetch and session phases without changing the profile', async () => {
    const options = context();
    const responseHeaders = new Headers();
    const timing = signedInLoaderTiming(
      new Request('https://tuturuuu.com/calendar/personal', {
        headers: {
          'sec-fetch-dest': 'document',
          'tuturuuu-qa-timing': '1',
        },
      }),
      responseHeaders
    );
    mocks.claims.mockReturnValue(claims);
    mocks.forward.mockImplementation((_headers, config) => config);
    mocks.profile.mockImplementation(async ({ fetch }) => {
      const response = await fetch(
        'data:application/json,%7B%22id%22%3A%22fixture%22%7D'
      );
      return response.json();
    });

    await expect(
      getSatelliteCurrentUserFromRequest({ ...options, timing })
    ).resolves.toMatchObject({ id: 'fixture' });
    expect(mocks.forward).toHaveBeenCalledWith(options.request.headers, {
      fetch: expect.any(Function),
    });
    await timing.appendToResponse(async () => true);
    for (const phase of ['profile-session', 'profile-fetch', 'profile-api']) {
      expect(responseHeaders.get('server-timing')).toContain(`${phase};dur=`);
    }
  });

  it('retains a verified app actor when the profile service is unavailable', async () => {
    mocks.claims.mockReturnValue(claims);
    mocks.profile.mockRejectedValue(new Error('synthetic outage'));
    const options = context();
    await expect(getSatelliteCurrentUserFromRequest(options)).resolves.toEqual({
      id: claims.sub,
      email: claims.email,
    });
    expect(mocks.forward).toHaveBeenCalledWith(options.request.headers);
  });

  it('keeps interleaved request headers separate at the profile boundary', async () => {
    mocks.claims.mockReturnValue(claims);
    mocks.profile.mockImplementation(
      async ({ headers }: { headers: Headers }) => {
        await Promise.resolve();
        return { id: headers.get('x-synthetic-actor') };
      }
    );
    const first = context();
    const second = context();
    first.request.headers.set('x-synthetic-actor', 'first');
    second.request.headers.set('x-synthetic-actor', 'second');
    const [a, b] = await Promise.all([
      getSatelliteCurrentUserFromRequest(first),
      getSatelliteCurrentUserFromRequest(second),
    ]);
    expect(a?.id).toBe('first');
    expect(b?.id).toBe('second');
  });

  it('marks only an answered profile read as a saved profile', async () => {
    mocks.claims.mockReturnValue(claims);
    mocks.profile.mockResolvedValue({ id: claims.sub, display_name: 'Saved' });
    await expect(
      readSatelliteCurrentUserFromRequest(context())
    ).resolves.toMatchObject({
      user: { id: claims.sub, display_name: 'Saved' },
      profileRead: true,
    });

    mocks.profile.mockRejectedValue(new Error('synthetic outage'));
    const metadataFallback = context();
    metadataFallback.getSupabaseSessionUser.mockResolvedValue({
      id: claims.sub,
      email: claims.email,
      user_metadata: { display_name: 'Metadata only' },
    });
    await expect(
      readSatelliteCurrentUserFromRequest(metadataFallback)
    ).resolves.toMatchObject({
      user: { id: claims.sub, display_name: 'Metadata only' },
      profileRead: false,
    });
    await expect(
      readSatelliteCurrentUserFromRequest(context())
    ).resolves.toEqual({
      user: { id: claims.sub, email: claims.email },
      profileRead: false,
    });

    mocks.claims.mockReturnValue(null);
    await expect(
      readSatelliteCurrentUserFromRequest(context())
    ).resolves.toEqual({ user: null, profileRead: false });
  });
});

describe('isRefreshRequested', () => {
  const accepted: ReadonlyArray<[unknown]> = [
    [1],
    [1.0],
    ['1'],
    ['1.0'],
    ['1.00'],
    ['1e0'],
    ['1E+0'],
    ['1e-0'],
    ['0.1e1'],
    ['10e-1'],
    [' 1 '],
    ['\t1\n'],
    [decodeURIComponent('%31')],
  ];

  it.each(accepted)('accepts %j as a refresh request', (value) => {
    expect(isRefreshRequested(value)).toBe(true);
  });

  const rejected: ReadonlyArray<[unknown]> = [
    [0],
    [-1],
    [1.1],
    [Number.NaN],
    [Number.POSITIVE_INFINITY],
    ['0'],
    ['-0'],
    ['-1'],
    ['1.1'],
    ['01'],
    ['+1'],
    ['0x1'],
    ['1.'],
    ['.1'],
    [''],
    [' '],
    ['true'],
    [true],
    [false],
    ['"1"'],
    ['[1,1]'],
    ['\u00a01'],
    ['\v1'],
    [['1']],
    [['1', '1']],
    [[]],
    [null],
    [undefined],
    [{}],
    [{ valueOf: () => 1 }],
  ];

  it.each(rejected)('rejects %j as a refresh request', (value) => {
    expect(isRefreshRequested(value)).toBe(false);
  });
});
