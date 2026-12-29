import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { provider } from './__tests__/auth-provider';
import {
  auth,
  cookieWrites,
  NOW,
  request,
  rpc,
  session,
  sessionRow,
  store,
} from './vault-test-fixture';

const openSessions = () => provider.sessions.map(({ name }) => name);

/** A is signed in here, B is saved here, and both are signed in on a phone. */
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('SUPABASE_SERVER_URL', 'https://test.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'test-key');
  cookieWrites.length = 0;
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
  store.sessions = [sessionRow('user-a', 'a-old'), sessionRow('user-b', 'b')];
  provider.down = false;
  provider.sessions = [
    { name: 'A here', refresh: 'a-new', user: 'user-a' },
    { name: 'A on the phone', refresh: 'a-phone', user: 'user-a' },
    { name: 'B here', refresh: 'b', user: 'user-b', expired: true },
    { name: 'B on the phone', refresh: 'b-phone', user: 'user-b' },
  ];
  // The browser has renewed A's session since the saved copy was written.
  auth.getSession.mockResolvedValue({
    data: { session: session('user-a', 'a-new') },
  });
  auth.getUser.mockResolvedValue({ data: { user: { id: 'user-a' } } });
  auth.signOut.mockImplementation(async () => {
    if (provider.down) return { error: { message: 'fetch failed' } };
    provider.sessions = provider.sessions.filter(
      ({ name }) => name !== 'A here'
    );
    return { error: null };
  });
  auth.setSession.mockImplementation(async () => {
    const saved = provider.sessions.find(({ name }) => name === 'B here');
    if (saved) Object.assign(saved, { expired: false, refresh: 'b-renewed' });
    return { data: { session: session('user-b', 'b-renewed') }, error: null };
  });
  rpc.mockResolvedValue({ error: null });
});

afterEach(() => vi.unstubAllEnvs());

describe('removing an account ends the session it had in this browser', () => {
  it('when signing out while another account stays saved', async () => {
    const { logoutCurrentWebAccount } = await import('./vault');

    const result = await logoutCurrentWebAccount(request());

    expect(result).toMatchObject({ accountId: 'user-b', success: true });
    expect(result.revocationUnconfirmed).toBeUndefined();
    expect(cookieWrites).toContain('installed');
    expect(openSessions()).toEqual([
      'A on the phone',
      'B here',
      'B on the phone',
    ]);
  });

  it('when removing the account that is signed in', async () => {
    const { removeWebAccount } = await import('./vault');

    const result = await removeWebAccount(request(), 'user-a');

    expect(result).toMatchObject({ accountId: 'user-b', success: true });
    expect(openSessions()).toEqual([
      'A on the phone',
      'B here',
      'B on the phone',
    ]);
  });

  it('when removing a saved account that is not signed in', async () => {
    const { removeWebAccount } = await import('./vault');

    const result = await removeWebAccount(request(), 'user-b');

    expect(result).toMatchObject({ activeAccountId: 'user-a', success: true });
    expect(result.revocationUnconfirmed).toBeUndefined();
    expect(cookieWrites).toEqual([]);
    expect(openSessions()).toEqual([
      'A here',
      'A on the phone',
      'B on the phone',
    ]);
  });

  it('when the next account cannot be opened, and leaves that account alone', async () => {
    auth.setSession.mockResolvedValue({
      data: { session: null },
      error: { message: 'unavailable' },
    });
    const { removeWebAccount } = await import('./vault');

    const result = await removeWebAccount(request(), 'user-a');

    expect(result).toMatchObject({ redirectTo: '/login', success: false });
    expect(cookieWrites).toContain('signed-out');
    expect(openSessions()).toEqual([
      'A on the phone',
      'B here',
      'B on the phone',
    ]);
  });

  it('when the saved copy belongs to an earlier sign-in', async () => {
    store.sessions = [sessionRow('user-a', 'a-earlier')];
    provider.sessions.push({
      name: 'A here, earlier',
      refresh: 'a-earlier',
      user: 'user-a',
    });
    const { logoutCurrentWebAccount } = await import('./vault');

    await logoutCurrentWebAccount(request());

    expect(openSessions()).toEqual([
      'A on the phone',
      'B here',
      'B on the phone',
    ]);
  });

  it('for every saved account when signing out of all', async () => {
    const { logoutAllWebAccounts } = await import('./vault');

    const result = await logoutAllWebAccounts(request());

    expect(result.success).toBe(true);
    expect(result.revocationUnconfirmed).toBeUndefined();
    expect(store.devices).toEqual([]);
    expect(openSessions()).toEqual(['A on the phone', 'B on the phone']);
  });
});

it('ends no session when a switch fails', async () => {
  auth.setSession.mockResolvedValue({
    data: { session: null },
    error: { message: 'unavailable' },
  });
  const before = openSessions();
  const { switchWebAccount } = await import('./vault');

  const result = await switchWebAccount(request(), 'user-b');

  expect(result.success).toBe(false);
  expect(cookieWrites).toEqual([]);
  expect(openSessions()).toEqual(before);
});

it('signs out of an account that this browser holds without listing it as active', async () => {
  Object.assign(store.devices[0] ?? {}, { active_user_id: 'user-b' });
  const { removeWebAccount } = await import('./vault');

  await removeWebAccount(request(), 'user-a');

  expect(cookieWrites).toContain('installed');
  expect(openSessions()).not.toContain('A here');
});

describe('without an answer from the auth server', () => {
  beforeEach(() => {
    provider.down = true;
  });

  it('still removes the saved account and says that its session may be open', async () => {
    const { removeWebAccount } = await import('./vault');

    const result = await removeWebAccount(request(), 'user-b');

    expect(result).toMatchObject({
      revocationUnconfirmed: true,
      success: true,
    });
    expect(store.sessions.map(({ user_id }) => user_id)).toEqual(['user-a']);
  });

  it('still leaves the signed-in account and says that its session may be open', async () => {
    const { logoutCurrentWebAccount } = await import('./vault');

    const result = await logoutCurrentWebAccount(request());

    expect(result).toMatchObject({
      accountId: 'user-b',
      revocationUnconfirmed: true,
    });
    expect(cookieWrites).toContain('installed');
  });

  it('still signs out of all accounts and says that sessions may be open', async () => {
    const { logoutAllWebAccounts } = await import('./vault');

    const result = await logoutAllWebAccounts(request());

    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(store.devices).toEqual([]);
    expect(result).toMatchObject({
      revocationUnconfirmed: true,
      success: true,
    });
  });
});

it('signs out of all accounts when the browser session cannot be read', async () => {
  auth.getSession.mockRejectedValue(new Error('unreadable'));
  const { logoutAllWebAccounts } = await import('./vault');

  const result = await logoutAllWebAccounts(request());

  expect(result).toMatchObject({ revocationUnconfirmed: true, success: true });
  expect(cookieWrites).toContain('signed-out');
  expect(store.devices).toEqual([]);
  expect(openSessions()).not.toContain('B here');
});

describe('when a session cannot be read', () => {
  it('says so for a damaged saved copy', async () => {
    store.sessions = [
      sessionRow('user-a', 'a-old'),
      { ...sessionRow('user-b', 'b'), session_ciphertext: 'damaged' },
    ];
    const { removeWebAccount } = await import('./vault');

    const result = await removeWebAccount(request(), 'user-b');

    expect(result).toMatchObject({
      revocationUnconfirmed: true,
      success: true,
    });
    expect(store.sessions.map(({ user_id }) => user_id)).toEqual(['user-a']);
  });

  it('signs out and says so when the copy of the active account is damaged', async () => {
    store.sessions = [
      { ...sessionRow('user-a', 'a-old'), session_ciphertext: 'damaged' },
      sessionRow('user-b', 'b'),
    ];
    const { logoutCurrentWebAccount } = await import('./vault');

    expect(await logoutCurrentWebAccount(request())).toMatchObject({
      accountId: 'user-b',
      revocationUnconfirmed: true,
    });
    expect(store.sessions.map(({ user_id }) => user_id)).toEqual(['user-b']);
    expect(openSessions()).not.toContain('A here');
  });

  describe('because the session cookie is damaged', () => {
    beforeEach(() => {
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://test.supabase.co');
      store.sessions = [sessionRow('user-a', 'a-new')];
      const jar = new Map([
        ['device-cookie', 'device-1.secret-1'],
        ['sb-test-auth-token', 'base64-damaged'],
      ]);
      const entries = () => [...jar].map(([name, value]) => ({ name, value }));
      store.cookies = {
        get: (name: string) => entries().find((c) => c.name === name),
        getAll: entries,
        set: (name: string, value: string) => jar.set(name, value),
      } as unknown as NonNullable<typeof store.cookies>;
    });
    afterEach(() => {
      delete store.cookies;
    });

    it.each(['logoutCurrentWebAccount', 'logoutAllWebAccounts'] as const)(
      'still ends the saved copy and says so (%s)',
      async (action) => {
        const vault = await import('./vault');

        const result = await vault[action](request());

        expect(result).toMatchObject({
          redirectTo: '/login',
          revocationUnconfirmed: true,
          success: true,
        });
        expect(openSessions()).not.toContain('A here');
        expect(openSessions()).toContain('A on the phone');
      }
    );

    it('says so when no account is saved', async () => {
      store.devices = [];
      store.sessions = [];
      const { logoutCurrentWebAccount } = await import('./vault');
      expect(await logoutCurrentWebAccount(request())).toMatchObject({
        revocationUnconfirmed: true,
      });
    });
  });
});
