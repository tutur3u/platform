import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NOW,
  rpc,
  store,
  auth,
  session,
  sessionRow,
  request,
  storedRefreshToken,
  encryptCalls,
  cookieWrites,
  verifyFixtureToken,
} from './vault-test-fixture';

describe('switchWebAccount', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    store.devices = [
      {
        active_user_id: 'user-a',
        id: 'device-1',
        revoked_at: null,
        secret_hash: 'hashed:secret-1',
        last_seen_at: NOW,
      },
    ];
    store.profiles = [];
    store.sessions = [
      sessionRow('user-a', 'refresh-a-stored'),
      sessionRow('user-b', 'refresh-b-stored'),
    ];
    auth.getUser.mockResolvedValue({ data: { user: { id: 'user-a' } } });
  });

  // Regression: the vault wrote an account's session when it was added and then
  // only when it was switched *to*, never when it was switched away from. Supabase
  // rotates the refresh token on every refresh, so the copy for whoever was
  // signed in went stale within the hour; switching back then failed and deleted
  // the row, and the retry reported "Account not found".
  it('captures the outgoing account live session before handing over', async () => {
    // The browser has refreshed user A several times since the row was written.
    auth.getSession.mockResolvedValue({
      data: { session: session('user-a', 'refresh-a-rotated') },
    });
    auth.setSession.mockResolvedValue({
      data: { session: session('user-b', 'refresh-b-fresh') },
      error: null,
    });

    const { switchWebAccount } = await import('./vault');
    const result = await switchWebAccount(request(), 'user-b');

    expect(result.success).toBe(true);
    expect(storedRefreshToken('user-a')).toBe('refresh-a-rotated');
    // And the account we moved to keeps whatever Supabase just handed back.
    expect(storedRefreshToken('user-b')).toBe('refresh-b-fresh');
  });

  it('switches using the stored tokens of the target account', async () => {
    auth.getSession.mockResolvedValue({
      data: { session: session('user-a', 'refresh-a-rotated') },
    });
    auth.setSession.mockResolvedValue({
      data: { session: session('user-b', 'refresh-b-fresh') },
      error: null,
    });

    const { switchWebAccount } = await import('./vault');
    await switchWebAccount(request(), 'user-b');

    expect(auth.setSession).toHaveBeenCalledWith({
      access_token: 'access-refresh-b-stored',
      refresh_token: 'refresh-b-stored',
    });
    expect(
      store.devices.find((device) => device.id === 'device-1')?.active_user_id
    ).toBe('user-b');
  });

  it('does not save a satellite route as the outgoing Web route', async () => {
    auth.getSession.mockResolvedValue({
      data: { session: session('user-a', 'refresh-a-rotated') },
    });
    auth.setSession.mockResolvedValue({
      data: { session: session('user-b', 'refresh-b-fresh') },
      error: null,
    });

    const { switchWebAccount } = await import('./vault');
    await switchWebAccount(
      request('https://mail.tuturuuu.localhost'),
      'user-b',
      { currentRoute: '/personal/transactions' }
    );

    expect(
      store.sessions.find((row) => row.user_id === 'user-a')?.last_route
    ).toBe('/user-a-workspace');
  });

  it('saves a same-origin Web route before switching accounts', async () => {
    auth.getSession.mockResolvedValue({
      data: { session: session('user-a', 'refresh-a-rotated') },
    });
    auth.setSession.mockResolvedValue({
      data: { session: session('user-b', 'refresh-b-fresh') },
      error: null,
    });

    const { switchWebAccount } = await import('./vault');
    await switchWebAccount(request(), 'user-b', {
      currentRoute: '/user-a-workspace/tasks',
    });

    expect(
      store.sessions.find((row) => row.user_id === 'user-a')?.last_route
    ).toBe('/user-a-workspace/tasks');
  });

  it('does not save a route when the request has no Origin header', async () => {
    auth.getSession.mockResolvedValue({
      data: { session: session('user-a', 'refresh-a-rotated') },
    });
    auth.setSession.mockResolvedValue({
      data: { session: session('user-b', 'refresh-b-fresh') },
      error: null,
    });

    const { switchWebAccount } = await import('./vault');
    await switchWebAccount(request(null), 'user-b', {
      currentRoute: '/user-a-workspace/tasks',
    });

    expect(
      store.sessions.find((row) => row.user_id === 'user-a')?.last_route
    ).toBe('/user-a-workspace');
  });

  it('leaves the signed-in account alone when its session is not the active one', async () => {
    // A mismatch means the cookie no longer belongs to the account the device
    // thinks is active; overwriting the row would hand out the wrong session.
    auth.getSession.mockResolvedValue({
      data: { session: session('user-c', 'refresh-c') },
    });
    auth.setSession.mockResolvedValue({
      data: { session: session('user-b', 'refresh-b-fresh') },
      error: null,
    });

    const { switchWebAccount } = await import('./vault');
    await switchWebAccount(request(), 'user-b');

    expect(storedRefreshToken('user-a')).toBe('refresh-a-stored');
  });

  it('flags a dead stored session as needing a fresh sign-in', async () => {
    auth.getSession.mockResolvedValue({
      data: { session: session('user-a', 'refresh-a-rotated') },
    });
    auth.setSession.mockResolvedValue({
      data: { session: null },
      error: { message: 'Invalid Refresh Token' },
    });

    const { switchWebAccount } = await import('./vault');
    const result = await switchWebAccount(request(), 'user-b');

    expect(result).toMatchObject({
      error: 'Stored session is no longer valid',
      requiresReauth: true,
      success: false,
    });
    expect(storedRefreshToken('user-b')).toBe('refresh-b-stored');
    expect(result.accounts.map((account) => account.id)).toEqual([
      'user-a',
      'user-b',
    ]);
  });

  it('reports an unknown account as needing a fresh sign-in too', async () => {
    auth.getSession.mockResolvedValue({
      data: { session: session('user-a', 'refresh-a-rotated') },
    });

    const { switchWebAccount } = await import('./vault');
    const result = await switchWebAccount(request(), 'user-z');

    expect(result).toMatchObject({
      error: 'Account not found',
      requiresReauth: true,
      success: false,
    });
    expect(auth.setSession).not.toHaveBeenCalled();
  });

  it.each(['v1.legacy-entry', 'v2.corrupt-entry'])(
    'lists and switches as if %s were absent, including for the active user',
    async (ciphertext) => {
      const active = sessionRow('user-a', 'refresh-a-stored');
      active.session_ciphertext = ciphertext;
      store.sessions = [active, sessionRow('user-b', 'refresh-b-stored')];
      auth.getSession.mockResolvedValue({
        data: { session: session('user-a', 'refresh-a-rotated') },
      });

      const { listWebAccounts, switchWebAccount } = await import('./vault');
      const listed = await listWebAccounts(request());
      expect(listed.accounts.map((account) => account.id)).toEqual(['user-b']);
      expect(listed.activeAccountId).toBeNull();

      const result = await switchWebAccount(request(), 'user-a');
      expect(result).toMatchObject({
        accounts: listed.accounts,
        activeAccountId: null,
        requiresReauth: true,
        success: false,
      });
      expect(auth.getSession).not.toHaveBeenCalled();
      expect(auth.setSession).not.toHaveBeenCalled();
    }
  );

  it('can switch to a valid account when the outgoing entry is unreadable', async () => {
    const outgoing = sessionRow('user-a', 'refresh-a-stored');
    outgoing.session_ciphertext = 'v1.legacy-entry';
    store.sessions = [outgoing, sessionRow('user-b', 'refresh-b-stored')];
    auth.getSession.mockResolvedValue({
      data: { session: session('user-a', 'refresh-a-rotated') },
    });
    auth.setSession.mockResolvedValue({
      data: { session: session('user-b', 'refresh-b-fresh') },
      error: null,
    });

    const { switchWebAccount } = await import('./vault');
    expect(await switchWebAccount(request(), 'user-b')).toMatchObject({
      accountId: 'user-b',
      success: true,
    });
    expect(outgoing.session_ciphertext).toBe('v1.legacy-entry');
  });
});

describe('saveCurrentWebAccount account cap', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    encryptCalls.n = 0;
    cookieWrites.length = 0;
    store.devices = [
      {
        active_user_id: 'user-1',
        id: 'device-1',
        revoked_at: null,
        secret_hash: 'hashed:secret-1',
        last_seen_at: NOW,
      },
    ];
    store.profiles = [];
    store.sessions = [];
    store.queried = [];
    store.rejectUpserts = false;
    auth.getClaims.mockReset().mockImplementation(verifyFixtureToken);
  });

  it('saves 10 synthetic accounts and refuses the 11th before encrypting it', async () => {
    const { saveCurrentWebAccount } = await import('./vault');

    for (let index = 1; index <= 10; index += 1) {
      auth.getSession.mockResolvedValue({
        data: { session: session(`user-${index}`, `refresh-${index}`) },
      });
      const result = await saveCurrentWebAccount(request(), {
        route: '/en/personal/tasks',
      });
      expect(result.success).toBe(true);
    }

    expect(store.sessions).toHaveLength(10);
    const encryptCallsAfterTen = encryptCalls.n;

    auth.getSession.mockResolvedValue({
      data: { session: session('user-11', 'refresh-11') },
    });
    const limited = await saveCurrentWebAccount(request(), {
      route: '/en/personal/tasks',
    });

    expect(limited).toMatchObject({
      errorCode: 'account_limit',
      success: false,
    });
    expect(store.sessions).toHaveLength(10);
    expect(store.sessions.map((row) => row.user_id)).not.toContain('user-11');
    expect(encryptCalls.n).toBe(encryptCallsAfterTen);
    expect(cookieWrites.join('')).not.toContain('refresh-11');
  });

  it('re-links an account without counting legacy entries against the quota', async () => {
    store.sessions = Array.from({ length: 10 }, (_, index) => ({
      ...sessionRow(`legacy-${index}`, 'legacy-refresh'),
      session_ciphertext: 'v1.legacy-entry',
    }));
    auth.getSession.mockResolvedValue({
      data: { session: session('legacy-0', 'fresh-refresh') },
    });

    const { saveCurrentWebAccount } = await import('./vault');
    const result = await saveCurrentWebAccount(request());

    expect(result).toMatchObject({ accountId: 'legacy-0', success: true });
    expect(result.accounts.map((account) => account.id)).toEqual(['legacy-0']);
    expect(storedRefreshToken('legacy-0')).toBe('fresh-refresh');
  });

  it.each([
    ['a token nothing signed', () => 'unsigned'],
    [
      'a token for another account',
      () => session('user-2', 'own').access_token,
    ],
  ])('refuses a session cookie with %s', async (_case, accessToken) => {
    store.devices = [];
    store.profiles = [
      { id: 'user-z', display_name: 'Profile Z', avatar_url: '/z.png' },
    ];
    auth.getSession.mockResolvedValue({
      data: {
        session: {
          ...session('user-z', 'forged-z'),
          access_token: accessToken(),
        },
      },
    });

    const { saveCurrentWebAccount } = await import('./vault');
    const result = await saveCurrentWebAccount(request());

    expect(result).toMatchObject({
      errorCode: 'session_missing',
      success: false,
    });
    expect(JSON.stringify(result)).not.toContain('Profile Z');
    expect(store.queried).toEqual([]);
    expect(store.devices).toEqual([]);
    expect(store.sessions).toEqual([]);
    expect(encryptCalls.n).toBe(0);
  });

  it.each([
    ['no claims', { data: null, error: null }],
    [
      'claims without a subject',
      { data: { claims: { role: 'anon' } }, error: null },
    ],
  ])(
    'refuses a session without a user id when verification returns %s',
    async (_case, claims) => {
      store.devices = [];
      auth.getClaims.mockResolvedValueOnce(claims);
      auth.getSession.mockResolvedValue({
        data: { session: { ...session('user-z', 'forged-z'), user: {} } },
      });

      const { saveCurrentWebAccount } = await import('./vault');

      expect(await saveCurrentWebAccount(request())).toMatchObject({
        errorCode: 'session_missing',
        success: false,
      });
      expect(store.queried).toEqual([]);
      expect(store.devices).toEqual([]);
      expect(encryptCalls.n).toBe(0);
    }
  );

  it('keeps the saved session when the current one cannot be renewed', async () => {
    store.sessions = [sessionRow('user-1', 'saved-refresh')];
    auth.getSession.mockResolvedValue({
      data: { session: { ...session('user-1', 'current'), refresh_token: '' } },
    });

    const { saveCurrentWebAccount } = await import('./vault');

    expect(await saveCurrentWebAccount(request())).toMatchObject({
      errorCode: 'session_missing',
      success: false,
    });
    expect(storedRefreshToken('user-1')).toBe('saved-refresh');
    expect(encryptCalls.n).toBe(0);
  });

  it('does not verify a session without an access token', async () => {
    auth.getSession.mockResolvedValue({
      data: { session: { ...session('user-z', 'forged-z'), access_token: '' } },
    });

    const { saveCurrentWebAccount } = await import('./vault');

    expect(await saveCurrentWebAccount(request())).toMatchObject({
      errorCode: 'session_missing',
    });
    expect(auth.getClaims).not.toHaveBeenCalled();
    expect(store.queried).toEqual([]);
  });

  it('refuses a session returned with an error', async () => {
    auth.getSession.mockResolvedValue({
      data: { session: session('user-2', 'refresh-2') },
      error: { message: 'session error' },
    });

    const { saveCurrentWebAccount } = await import('./vault');

    expect(await saveCurrentWebAccount(request())).toMatchObject({
      errorCode: 'session_missing',
    });
    expect(store.queried).toEqual([]);
  });

  it('refuses a session cookie it cannot read', async () => {
    auth.getSession.mockRejectedValue(new TypeError('malformed session'));

    const { saveCurrentWebAccount } = await import('./vault');

    expect(await saveCurrentWebAccount(request())).toMatchObject({
      errorCode: 'session_missing',
    });
    expect(store.queried).toEqual([]);
  });

  it('does not make an account active when its entry was not written', async () => {
    store.rejectUpserts = true;
    auth.getSession.mockResolvedValue({
      data: { session: session('user-2', 'refresh-2') },
    });

    const { saveCurrentWebAccount } = await import('./vault');

    await expect(saveCurrentWebAccount(request())).rejects.toThrow();
    expect(store.devices[0]!.active_user_id).toBe('user-1');
  });
});

describe('canonical profile identity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    store.devices = [
      {
        active_user_id: 'user-a',
        id: 'device-1',
        revoked_at: null,
        secret_hash: 'hashed:secret-1',
        last_seen_at: NOW,
      },
    ];
    store.profiles = [
      {
        avatar_url: 'https://cdn.test/profile-a.png',
        display_name: 'Profile Ada',
        id: 'user-a',
      },
      {
        avatar_url: 'https://cdn.test/profile-b.png',
        display_name: 'Profile Bao',
        id: 'user-b',
      },
    ];
    store.sessions = [
      {
        ...sessionRow('user-a', 'refresh-a-stored'),
        avatar_url: 'https://oauth.test/stale-a.png',
        display_name: 'OAuth Ada',
      },
      {
        ...sessionRow('user-b', 'refresh-b-stored'),
        avatar_url: 'https://oauth.test/stale-b.png',
        display_name: 'OAuth Bao',
      },
    ];
  });

  it('lists the Settings profile avatar and name instead of the stored oauth copy', async () => {
    const { listWebAccounts } = await import('./vault');
    const result = await listWebAccounts(request());

    expect(result.accounts.map((account) => account.metadata)).toEqual([
      expect.objectContaining({
        avatarUrl: 'https://cdn.test/profile-a.png',
        displayName: 'Profile Ada',
      }),
      expect.objectContaining({
        avatarUrl: 'https://cdn.test/profile-b.png',
        displayName: 'Profile Bao',
      }),
    ]);
  });

  it('refreshes the switched account from the profile source', async () => {
    auth.getSession.mockResolvedValue({
      data: { session: session('user-a', 'refresh-a-rotated') },
    });
    auth.setSession.mockResolvedValue({
      data: { session: session('user-b', 'refresh-b-fresh') },
      error: null,
    });

    const { switchWebAccount } = await import('./vault');
    const result = await switchWebAccount(request(), 'user-b');

    expect(
      result.accounts.find((account) => account.id === 'user-b')?.metadata
    ).toMatchObject({
      avatarUrl: 'https://cdn.test/profile-b.png',
      displayName: 'Profile Bao',
    });
    expect(
      store.sessions.find((row) => row.user_id === 'user-b')
    ).toMatchObject({
      avatar_url: 'https://cdn.test/profile-b.png',
      display_name: 'Profile Bao',
    });
  });
});

describe('web account logout revokes derived credentials before sign-out', () => {
  beforeEach(() => {
    cookieWrites.length = 0;
    store.deviceDeletes = 0;
    delete store.deviceFailure;
    delete store.cookieFailure;
    vi.clearAllMocks();
    store.devices = [
      {
        active_user_id: 'user-a',
        id: 'device-1',
        revoked_at: null,
        secret_hash: 'hashed:secret-1',
        last_seen_at: NOW,
      },
    ];
    store.profiles = [];
    store.sessions = [sessionRow('user-a', 'refresh-a-stored')];
    auth.getUser.mockResolvedValue({ data: { user: { id: 'user-a' } } });
    auth.signOut.mockResolvedValue({ error: null });
    rpc.mockResolvedValue({ error: null });
  });

  afterEach(() => {
    store.vaultConfigured = true;
  });

  async function expectRevokedThenSignedOut() {
    const { revokeUserAiTempAuthTokens } =
      await import('@tuturuuu/utils/ai-temp-auth');

    expect(revokeUserAiTempAuthTokens).toHaveBeenCalledWith('user-a');
    expect(rpc).toHaveBeenCalledWith('revoke_all_cross_app_tokens', {
      p_user_id: 'user-a',
    });
    expect(auth.getUser).toHaveBeenCalledTimes(1);
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(rpc.mock.invocationCallOrder[0]).toBeLessThan(
      auth.signOut.mock.invocationCallOrder[0] as number
    );
  }

  it('signing out of the last account on the device (logout)', async () => {
    const { logoutCurrentWebAccount } = await import('./vault');

    await logoutCurrentWebAccount(request());

    await expectRevokedThenSignedOut();
  });

  it('signing out without a stored device (satellite menu logout)', async () => {
    store.devices = [];
    const { logoutCurrentWebAccount } = await import('./vault');

    await logoutCurrentWebAccount(request());

    await expectRevokedThenSignedOut();
  });

  it('signing out of every account (logout-all)', async () => {
    const { logoutAllWebAccounts } = await import('./vault');

    await expect(logoutAllWebAccounts(request())).resolves.toEqual({
      accounts: [],
      activeAccountId: null,
      redirectTo: '/login',
      success: true,
    });
    expect(store.devices).toHaveLength(0);
    expect(cookieWrites).toEqual(
      expect.arrayContaining(['signed-out', 'device-cookie='])
    );
    await expectRevokedThenSignedOut();
  });

  it.each([
    ['error', null],
    ['throw', null],
    [null, 'delete'],
    [null, 'throw'],
    ['throw', 'throw'],
    [null, 'read'],
    ['lookup', null],
  ] as const)(
    'rejects incomplete logout (provider %s, device %s)',
    async (provider, device) => {
      const { logoutAllWebAccounts } = await import('./vault');
      if (provider === 'error')
        auth.signOut.mockResolvedValueOnce({
          error: { message: 'provider failed' },
        });
      if (provider === 'throw')
        auth.signOut.mockRejectedValueOnce(new Error('provider failed'));
      if (provider === 'lookup')
        auth.getUser.mockRejectedValueOnce(new Error('lookup failed'));
      if (device) store.deviceFailure = device;

      await expect(logoutAllWebAccounts(request())).rejects.toThrow(
        /^Account logout incomplete$/
      );
      expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
      expect(store.deviceDeletes).toBe(device === 'read' ? 0 : 1);
      expect(store.devices).toHaveLength(device ? 1 : 0);
      expect(cookieWrites).toContain('signed-out');
      expect(cookieWrites.includes('device-cookie=')).toBe(!device);
    }
  );

  it.each(['session', 'device'] as const)(
    'still clears the other cookie when %s cleanup fails',
    async (failure) => {
      const { logoutAllWebAccounts } = await import('./vault');
      store.cookieFailure = failure;
      await expect(logoutAllWebAccounts(request())).rejects.toThrow(
        /^Account logout incomplete$/
      );
      expect(cookieWrites).toContain(
        failure === 'session' ? 'device-cookie=' : 'signed-out'
      );
    }
  );

  it('accepts a retry when the device is already gone', async () => {
    const { logoutAllWebAccounts } = await import('./vault');
    auth.signOut.mockRejectedValueOnce(new Error('provider failed'));
    await expect(logoutAllWebAccounts(request())).rejects.toThrow();
    await expect(logoutAllWebAccounts(request())).resolves.toMatchObject({
      success: true,
    });
    expect(auth.signOut).toHaveBeenCalledTimes(2);
    expect(store.deviceDeletes).toBe(1);
  });

  it('disables saved-account operations but still signs out the current session', async () => {
    store.vaultConfigured = false;
    const {
      listWebAccounts,
      logoutCurrentWebAccount,
      saveCurrentWebAccount,
      switchWebAccount,
    } = await import('./vault');

    expect(await listWebAccounts(request())).toEqual({
      accounts: [],
      activeAccountId: null,
    });
    expect(await saveCurrentWebAccount(request())).toMatchObject({
      errorCode: 'device_unavailable',
      success: false,
    });
    expect(await switchWebAccount(request(), 'user-a')).toMatchObject({
      requiresReauth: true,
      success: false,
    });
    expect(auth.getSession).not.toHaveBeenCalled();
    expect(auth.setSession).not.toHaveBeenCalled();
    await logoutCurrentWebAccount(request());
    await expectRevokedThenSignedOut();
    expect(store.sessions).toHaveLength(1);
  });

  it('still signs out when the cross-app revocation fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    rpc.mockResolvedValue({ error: { message: 'unavailable' } });
    const { logoutAllWebAccounts } = await import('./vault');

    await logoutAllWebAccounts(request());

    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });
});
