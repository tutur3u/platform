// Synthetic fixtures only. No real accounts, tokens or client IDs.
import {
  type NativeProviderSignIn,
  NativeProviderIdentity,
} from '../src/auth/provider-identity';

const clientIds = { ios: 'ios-client', web: 'web-client' };
const raw = (n: number) => String(n).padStart(43, 'r');
const hash = (n: number) => String(n).padStart(64, 'a');

function module(answer: () => Promise<Record<string, unknown>>) {
  let nonces = 0;
  return {
    createNonce: jest.fn(() => ({ raw: raw(++nonces), hash: hash(nonces) })),
    isAvailable: jest.fn(() => true),
    signIn: jest.fn<
      ReturnType<NativeProviderSignIn['signIn']>,
      Parameters<NativeProviderSignIn['signIn']>
    >(answer),
    cancel: jest.fn(async () => undefined),
    signOut: jest.fn(async () => undefined),
  };
}

test('every attempt sends a new hash out and keeps its raw value', async () => {
  const native = module(async () => ({ outcome: 'token', idToken: 'id' }));
  const identity = new NativeProviderIdentity(native, clientIds);
  expect(await identity.request('google')).toEqual({
    outcome: 'token',
    idToken: 'id',
    nonce: raw(1),
  });
  native.signIn.mockResolvedValueOnce({ outcome: 'failed' });
  await identity.request('google');
  expect(await identity.request('apple')).toMatchObject({ nonce: raw(3) });
  expect(native.signIn.mock.calls.map(([options]) => options)).toEqual([
    {
      provider: 'google',
      nonceHash: hash(1),
      iosClientId: 'ios-client',
      webClientId: 'web-client',
    },
    expect.objectContaining({ provider: 'google', nonceHash: hash(2) }),
    expect.objectContaining({ provider: 'apple', nonceHash: hash(3) }),
  ]);
  // Google and Apple never see the raw value.
  expect(JSON.stringify(native.signIn.mock.calls)).not.toContain(raw(1));
});

test.each([
  ['a short raw value', { raw: 'r'.repeat(42), hash: hash(1) }],
  ['other characters', { raw: `${'r'.repeat(43)}+`, hash: hash(1) }],
  ['a hash in capitals', { raw: raw(1), hash: 'A'.repeat(64) }],
  ['the raw value as hash', { raw: raw(1), hash: raw(1) }],
])('a nonce with %s asks nobody', async (_name, nonce) => {
  const native = module(async () => ({ outcome: 'token', idToken: 'id' }));
  native.createNonce.mockReturnValue(nonce);
  const identity = new NativeProviderIdentity(native, clientIds);
  expect(await identity.request('google')).toEqual({ outcome: 'failed' });
  expect(native.signIn).not.toHaveBeenCalled();
});

test('only the fields that belong to the provider are read', async () => {
  const native = module(async () => ({
    outcome: 'token',
    idToken: 'id',
    accessToken: 'access',
    fullName: 'Synthetic Person',
    serverAuthCode: 'code',
  }));
  const identity = new NativeProviderIdentity(native, clientIds);
  const token = { outcome: 'token', idToken: 'id' };
  expect(await identity.request('google')).toEqual({
    ...token,
    nonce: raw(1),
    accessToken: 'access',
  });
  expect(await identity.request('apple')).toEqual({
    ...token,
    nonce: raw(2),
    fullName: 'Synthetic Person',
  });
});

test('a name the server would refuse is left out', async () => {
  const native = module(async () => ({
    outcome: 'token',
    idToken: 'id',
    fullName: 'n'.repeat(101),
  }));
  const identity = new NativeProviderIdentity(native, clientIds);
  expect(await identity.request('apple')).not.toHaveProperty('fullName');
});

test.each([
  [{ outcome: 'cancelled' }, 'cancelled'],
  [{ outcome: 'offline' }, 'offline'],
  [{ outcome: 'unavailable' }, 'unavailable'],
  [{ outcome: 'failed' }, 'failed'],
  [{ outcome: 'token' }, 'failed'],
  [{ outcome: 'token', idToken: '' }, 'failed'],
  [{ outcome: 'something new', idToken: 'id' }, 'failed'],
  [{}, 'failed'],
])('%j ends as %s', async (answer, outcome) => {
  const identity = new NativeProviderIdentity(
    module(async () => answer),
    clientIds
  );
  expect(await identity.request('google')).toEqual({ outcome });
});

test('an error of the module is a failure and is not logged', async () => {
  const logs = (['log', 'warn', 'error'] as const).map((level) =>
    jest.spyOn(console, level).mockImplementation(() => undefined)
  );
  const identity = new NativeProviderIdentity(
    module(async () => {
      throw new Error('p@example.test');
    }),
    clientIds
  );
  expect(await identity.request('google')).toEqual({ outcome: 'failed' });
  for (const log of logs) {
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  }
});

test('offers only what the build and the phone support', async () => {
  const native = module(async () => ({ outcome: 'token', idToken: 'id' }));
  const providers = (ids = clientIds, from: typeof native | null = native) =>
    new NativeProviderIdentity(from, ids).providers;
  expect(providers()).toEqual(['google', 'apple']);
  expect(providers({ ios: 'ios-client', web: '' })).toEqual(['apple']);
  expect(providers(clientIds, null)).toEqual([]);
  native.isAvailable.mockImplementation(() => {
    throw new Error('synthetic');
  });
  expect(providers()).toEqual([]);

  const identity = new NativeProviderIdentity(native, clientIds);
  expect(await identity.request('apple')).toEqual({ outcome: 'unavailable' });
  expect(native.signIn).not.toHaveBeenCalled();
});

test('signing out and cancelling reach the module', async () => {
  const native = module(async () => ({}));
  const identity = new NativeProviderIdentity(native, clientIds);
  await identity.signOut();
  expect(native.signOut).toHaveBeenCalledTimes(1);
  native.cancel.mockRejectedValue(new Error('synthetic'));
  identity.cancel();
  expect(native.cancel).toHaveBeenCalledTimes(1);
  await new NativeProviderIdentity(null, clientIds).signOut();
});
