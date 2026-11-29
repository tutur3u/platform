import { expect, it } from 'vitest';
import {
  fingerprintPlatformCredentialMutation,
  openPlatformCredential,
  PLATFORM_CREDENTIAL_MAX_BYTES,
  type PlatformCredentialBinding,
  rewrapPlatformCredential,
  sealPlatformCredential,
} from './platform-provider-credential';

const binding: PlatformCredentialBinding = {
  credentialId: 'c2f1b29e-77b1-4e9e-92f5-1beba4498454',
  environment: 'production',
  provider: 'google_vertex',
  secretRevision: 7,
};
const key = { bytes: new Uint8Array(32).fill(3), version: 1 };
const nextKey = { bytes: new Uint8Array(32).fill(4), version: 2 };
const plaintext = new TextEncoder().encode('provider config test bytes');

it('round-trips a credential and rewraps its data key without replacing ciphertext', async () => {
  const original = await sealPlatformCredential(key, binding, plaintext);
  await expect(openPlatformCredential(key, binding, original)).resolves.toEqual(
    plaintext
  );

  const next = await rewrapPlatformCredential(key, nextKey, binding, original);
  expect(next.kekVersion).toBe(2);
  expect(next.ciphertext).toEqual(original.ciphertext);
  expect(next.wrappedDek).not.toEqual(original.wrappedDek);
  await expect(openPlatformCredential(nextKey, binding, next)).resolves.toEqual(
    plaintext
  );
  await expect(
    openPlatformCredential(key, binding, next)
  ).rejects.toMatchObject({ code: 'decrypt_failed' });
});

const foreignBindings = [
  { credentialId: '661e311a-d7a5-482b-bfa3-182abceb3a6f' },
  { environment: 'staging' },
  { provider: 'google_ai_studio' },
  { secretRevision: 6 },
] as const;

it.each(foreignBindings)(
  'rejects an envelope outside its binding (%o)',
  async (change) => {
    const envelope = await sealPlatformCredential(key, binding, plaintext);
    await expect(
      openPlatformCredential(key, { ...binding, ...change }, envelope)
    ).rejects.toMatchObject({ code: 'decrypt_failed' });
  }
);

it('rejects empty and oversized credential input', async () => {
  for (const length of [0, PLATFORM_CREDENTIAL_MAX_BYTES + 1]) {
    await expect(
      sealPlatformCredential(key, binding, new Uint8Array(length))
    ).rejects.toMatchObject({ code: 'invalid_input' });
  }
});

it('binds operation retries to the canonical request and its secret bytes', async () => {
  const request = { operation: 'rotate', revision: 3, plaintext };
  const fingerprint = await fingerprintPlatformCredentialMutation(
    key.bytes,
    request
  );
  await expect(
    fingerprintPlatformCredentialMutation(key.bytes, {
      plaintext,
      revision: 3,
      operation: 'rotate',
    })
  ).resolves.toEqual(fingerprint);
  await expect(
    fingerprintPlatformCredentialMutation(key.bytes, {
      ...request,
      plaintext: new Uint8Array([1]),
    })
  ).resolves.not.toEqual(fingerprint);
});
