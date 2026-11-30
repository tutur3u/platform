import { sealPlatformCredential } from '@tuturuuu/vault-crypto';
import { expect, it, vi } from 'vitest';
import {
  createPlatformCredentialResolver,
  type ProviderClaim,
  type ProviderSlot,
} from './credential-resolver';

const slot = { provider: 'openai', environment: 'staging' } as const;
const credentialId = 'c2f1b29e-77b1-4e9e-92f5-1beba4498454';
const key = { version: 1, bytes: new Uint8Array(32).fill(7) };

async function activeClaim(
  epoch: number,
  value: string
): Promise<ProviderClaim> {
  const plaintext = new TextEncoder().encode(
    JSON.stringify({ provider: 'openai', apiKey: value })
  );
  return {
    state: 'active',
    epoch,
    credentialId,
    secretRevision: epoch,
    envelope: await sealPlatformCredential(
      key,
      { ...slot, credentialId, secretRevision: epoch },
      plaintext
    ),
  };
}

function setup(initial: ProviderClaim) {
  let now = 0;
  let current = initial;
  const claim = vi.fn(async (_slot: ProviderSlot, expectedEpoch?: number) =>
    expectedEpoch !== undefined && expectedEpoch !== current.epoch
      ? ({ state: 'stale', epoch: current.epoch } as const)
      : current
  );
  const loadKey = vi.fn(() => ({
    version: key.version,
    bytes: key.bytes.slice(),
  }));
  const readLegacy = vi.fn(
    () => ({ provider: 'openai', apiKey: 'legacy-fixture' }) as const
  );
  const resolver = createPlatformCredentialResolver({
    claim,
    loadKey,
    readLegacy,
    now: () => now,
  });

  return {
    claim,
    loadKey,
    readLegacy,
    advance: (ms: number) => {
      now += ms;
    },
    setClaim: (value: ProviderClaim) => {
      current = value;
    },
    async observe() {
      return resolver.run(slot, async (config) =>
        'apiKey' in config ? config.apiKey : null
      );
    },
  };
}

it('coalesces fills and checks the authoritative epoch on each caller', async () => {
  const test = setup(await activeClaim(1, 'first-fixture'));

  await expect(Promise.all([test.observe(), test.observe()])).resolves.toEqual([
    'first-fixture',
    'first-fixture',
  ]);
  await expect(test.observe()).resolves.toBe('first-fixture');
  expect(test.loadKey).toHaveBeenCalledOnce();
  expect(test.claim).toHaveBeenCalledTimes(3);
  expect(test.claim).toHaveBeenLastCalledWith(slot, 1);

  test.advance(30_000);
  await expect(test.observe()).resolves.toBe('first-fixture');
  expect(test.loadKey).toHaveBeenCalledTimes(2);
});

it('switches to a rotated revision and refuses the old key after disable', async () => {
  const test = setup(await activeClaim(1, 'first-fixture'));
  await expect(test.observe()).resolves.toBe('first-fixture');

  test.setClaim(await activeClaim(2, 'second-fixture'));
  await expect(test.observe()).resolves.toBe('second-fixture');
  expect(test.claim).toHaveBeenLastCalledWith(slot, undefined);
  expect(test.loadKey).toHaveBeenCalledTimes(2);

  test.setClaim({ state: 'unavailable', epoch: 3 });
  await expect(test.observe()).rejects.toThrow('credential unavailable');
  expect(test.readLegacy).not.toHaveBeenCalled();
});

it('allows deployment fallback for an unmigrated slot only', async () => {
  const test = setup({ state: 'unmigrated', epoch: 0 });
  await expect(test.observe()).resolves.toBe('legacy-fixture');
  test.setClaim({ state: 'unavailable', epoch: 1 });
  await expect(test.observe()).rejects.toThrow('credential unavailable');
  expect(test.readLegacy).toHaveBeenCalledOnce();
});

it('does not use decrypted cache bytes if authorization becomes unavailable', async () => {
  const test = setup(await activeClaim(1, 'first-fixture'));
  await expect(test.observe()).resolves.toBe('first-fixture');
  test.claim.mockRejectedValueOnce(new Error('claim unavailable'));
  await expect(test.observe()).rejects.toThrow('credential unavailable');
  expect(test.readLegacy).not.toHaveBeenCalled();
});

it('refuses both coalesced dispatches when disable overtakes their decryption', async () => {
  const test = setup(await activeClaim(1, 'synthetic'));
  const first = test.observe();
  const second = test.observe();
  await Promise.resolve();
  test.setClaim({ state: 'unavailable', epoch: 2 });
  const results = await Promise.allSettled([first, second, test.observe()]);
  expect(results.map((r) => r.status)).toEqual([
    'rejected',
    'rejected',
    'rejected',
  ]);
  expect(test.loadKey).toHaveBeenCalledOnce();
  expect(test.readLegacy).not.toHaveBeenCalled();
});

it('rejects malformed environment credentials before dispatch', async () => {
  const test = setup({ state: 'unmigrated', epoch: 0 });
  test.readLegacy.mockReturnValueOnce({
    provider: 'openai',
    apiKey: '',
  } as never);
  await expect(test.observe()).rejects.toThrow('credential unavailable');
});

it('evicts a cache hit that fails to parse and decrypts again on retry', async () => {
  const test = setup(await activeClaim(1, 'fixture'));
  await test.observe();
  const decode = vi
    .spyOn(TextDecoder.prototype, 'decode')
    .mockImplementationOnce(() => '{');
  try {
    await expect(test.observe()).rejects.toThrow('credential unavailable');
  } finally {
    decode.mockRestore();
  }
  await expect(test.observe()).resolves.toBe('fixture');
  expect(test.loadKey).toHaveBeenCalledTimes(2);
});

it('drops bytes that expire during the claim before attempting a failed refill', async () => {
  const active = await activeClaim(1, 'fixture');
  const test = setup(active);
  await test.observe();
  test.claim.mockImplementationOnce(async () => {
    test.advance(30_000);
    return active;
  });
  test.loadKey.mockImplementationOnce(() => {
    throw new Error();
  });
  await expect(test.observe()).rejects.toThrow('credential unavailable');
  test.advance(-1);
  await expect(test.observe()).resolves.toBe('fixture');
  expect(test.loadKey).toHaveBeenCalledTimes(3);
  expect(test.claim).toHaveBeenLastCalledWith(slot, undefined);
});

function windowed(initial: ProviderClaim, authorizationWindowMs: number) {
  let now = 0;
  let current = initial;
  const claim = vi.fn(async (_slot: ProviderSlot, expectedEpoch?: number) =>
    expectedEpoch !== undefined && expectedEpoch !== current.epoch
      ? ({ state: 'stale', epoch: current.epoch } as const)
      : current
  );
  const resolver = createPlatformCredentialResolver({
    claim,
    loadKey: () => ({ version: key.version, bytes: key.bytes.slice() }),
    readLegacy: () => null,
    now: () => now,
    authorizationWindowMs,
  });
  return {
    claim,
    resolver,
    advance: (ms: number) => {
      now += ms;
    },
    setClaim: (value: ProviderClaim) => {
      current = value;
    },
    observe: () =>
      resolver.run(slot, async (config) =>
        'apiKey' in config ? config.apiKey : null
      ),
  };
}

it('serves dispatches inside the authorization window without a claim', async () => {
  const test = windowed(await activeClaim(1, 'first-fixture'), 10_000);
  await expect(test.observe()).resolves.toBe('first-fixture');
  await expect(test.observe()).resolves.toBe('first-fixture');
  await expect(test.observe()).resolves.toBe('first-fixture');
  expect(test.claim).toHaveBeenCalledOnce();

  test.advance(10_000);
  await expect(test.observe()).resolves.toBe('first-fixture');
  expect(test.claim).toHaveBeenCalledTimes(2);
});

it('picks up a rotation once the window ends, and at once after invalidate', async () => {
  const test = windowed(await activeClaim(1, 'first-fixture'), 10_000);
  await test.observe();
  test.setClaim(await activeClaim(2, 'second-fixture'));
  await expect(test.observe()).resolves.toBe('first-fixture');
  test.resolver.invalidate(slot);
  await expect(test.observe()).resolves.toBe('second-fixture');

  test.setClaim({ state: 'unavailable', epoch: 3 });
  test.advance(10_000);
  await expect(test.observe()).rejects.toThrow('credential unavailable');
});
