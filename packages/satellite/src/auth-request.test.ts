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
  deferSatelliteCurrentUserFromRequest,
  getSatelliteAppSessionFromRequest,
  getSatelliteAppSessionUserFromRequest,
  getSatelliteCurrentUserFromRequest,
  isRefreshRequested,
  readSatelliteCurrentUserFromRequest,
  satelliteUserForActor,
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

describe('current user for a page sent before the profile', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.claims.mockReturnValue(claims);
    mocks.forward.mockImplementation((_headers, options) => options);
  });

  it('settles with the session check while the profile is still pending', async () => {
    const session = Promise.withResolvers<null>();
    const profile = Promise.withResolvers<{ id: string }>();
    const options = context();
    options.getSupabaseSessionUser.mockReturnValue(session.promise);
    mocks.profile.mockReturnValue(profile.promise);

    const deferred = deferSatelliteCurrentUserFromRequest(options);
    const settled = vi.fn();
    deferred.then(settled);
    await new Promise((resolve) => setTimeout(resolve, 0));
    // A renewed session cookie still needs an unsent response.
    expect(settled).not.toHaveBeenCalled();

    session.resolve(null);
    const { read } = await deferred;
    expect(options.getSupabaseSessionUser).toHaveBeenCalledTimes(1);
    expect(mocks.profile).toHaveBeenCalledTimes(1);

    profile.resolve({ id: claims.sub });
    await expect(read).resolves.toMatchObject({
      user: { id: claims.sub },
      profileRead: true,
    });
  });

  it.each([
    ['signed out', () => mocks.claims.mockReturnValue(null), ''],
    [
      'signed out of this app only',
      () => undefined,
      '__Host-tuturuuu_app_signed_out=1',
    ],
  ])('asks for no profile when %s', async (_state, arrange, cookie) => {
    arrange();
    const options = context();
    if (cookie) options.request.headers.set('cookie', cookie);
    const { read } = await deferSatelliteCurrentUserFromRequest(options);
    await expect(read).resolves.toEqual({ user: null, profileRead: false });
    expect(mocks.profile).not.toHaveBeenCalled();
  });

  it('never rejects when the profile or the session check fails', async () => {
    mocks.profile.mockRejectedValue(new Error('synthetic outage'));
    const outage = await deferSatelliteCurrentUserFromRequest(context());
    await expect(outage.read).resolves.toEqual({
      user: { id: claims.sub, email: claims.email },
      profileRead: false,
    });

    const options = context();
    options.getSupabaseSessionUser.mockRejectedValue(new Error('no session'));
    const failed = await deferSatelliteCurrentUserFromRequest(options);
    await expect(failed.read).resolves.toEqual({
      user: null,
      profileRead: false,
    });
  });

  it('stops waiting for a profile that never answers', async () => {
    const limit = new AbortController();
    const timeout = vi
      .spyOn(AbortSignal, 'timeout')
      .mockReturnValue(limit.signal);
    mocks.profile.mockImplementation(
      ({ signal }: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason));
        })
    );
    const { read } = await deferSatelliteCurrentUserFromRequest(context());
    limit.abort();
    await expect(read).resolves.toMatchObject({ profileRead: false });
    timeout.mockRestore();
  });

  it('keeps a profile only for the actor of the page', async () => {
    const read = Promise.resolve({
      user: { id: 'other', display_name: 'Other' },
      profileRead: true,
    });
    await expect(satelliteUserForActor(read, claims.sub)).resolves.toEqual({
      user: null,
      profileRead: false,
    });
    await expect(satelliteUserForActor(read, 'other')).resolves.toMatchObject({
      user: { display_name: 'Other' },
      profileRead: true,
    });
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
