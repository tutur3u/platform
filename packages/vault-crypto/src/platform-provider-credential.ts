import {
  decodeSymmetricEnvelope,
  encodeSymmetricEnvelope,
  KEY_BYTES,
  openSymmetric,
  sealSymmetric,
} from './aead';
import { randomBytes, requireLength } from './bytes';
import type { CanonicalObject } from './canonical';
import { contextBytes } from './context';
import { VaultCryptoError } from './errors';
import { hmacSha256 } from './kdf';

export const PLATFORM_CREDENTIAL_MAX_BYTES = 32 * 1024;

export type PlatformCredentialBinding = {
  credentialId: string;
  environment: 'development' | 'staging' | 'production';
  provider: string;
  secretRevision: number;
};

export type PlatformCredentialKey = {
  version: number;
  bytes: Uint8Array;
};

export type PlatformCredentialEnvelope = {
  kekVersion: number;
  wrappedDek: Uint8Array;
  ciphertext: Uint8Array;
};

function wrapContext(binding: PlatformCredentialBinding, kekVersion: number) {
  if (
    !Number.isSafeInteger(binding.secretRevision) ||
    binding.secretRevision < 1 ||
    !Number.isSafeInteger(kekVersion) ||
    kekVersion < 1
  ) {
    throw new VaultCryptoError('invalid_input', 'Invalid credential version');
  }
  return { ...binding, kekVersion };
}

async function wrapKey(
  key: PlatformCredentialKey,
  binding: PlatformCredentialBinding,
  dek: Uint8Array
) {
  return encodeSymmetricEnvelope(
    await sealSymmetric(
      key.bytes,
      'platform-provider/wrap',
      wrapContext(binding, key.version),
      dek
    )
  );
}

async function unwrapKey(
  key: PlatformCredentialKey,
  binding: PlatformCredentialBinding,
  envelope: PlatformCredentialEnvelope
) {
  if (key.version !== envelope.kekVersion) {
    throw new VaultCryptoError(
      'decrypt_failed',
      'Credential key version mismatch'
    );
  }
  const dek = await openSymmetric(
    key.bytes,
    'platform-provider/wrap',
    wrapContext(binding, envelope.kekVersion),
    decodeSymmetricEnvelope(envelope.wrappedDek)
  );
  if (dek.byteLength !== KEY_BYTES) {
    dek.fill(0);
    throw new VaultCryptoError('decrypt_failed', 'Invalid credential data key');
  }
  return dek;
}

export async function sealPlatformCredential(
  key: PlatformCredentialKey,
  binding: PlatformCredentialBinding,
  plaintext: Uint8Array
): Promise<PlatformCredentialEnvelope> {
  if (
    plaintext.byteLength === 0 ||
    plaintext.byteLength > PLATFORM_CREDENTIAL_MAX_BYTES
  ) {
    throw new VaultCryptoError('invalid_input', 'Invalid credential size');
  }
  const dek = randomBytes(KEY_BYTES);
  try {
    const wrappedDek = await wrapKey(key, binding, dek);
    const ciphertext = encodeSymmetricEnvelope(
      await sealSymmetric(dek, 'platform-provider/value', binding, plaintext)
    );
    return { kekVersion: key.version, wrappedDek, ciphertext };
  } finally {
    dek.fill(0);
  }
}

export async function openPlatformCredential(
  key: PlatformCredentialKey,
  binding: PlatformCredentialBinding,
  envelope: PlatformCredentialEnvelope
): Promise<Uint8Array> {
  const dek = await unwrapKey(key, binding, envelope);
  try {
    return await openSymmetric(
      dek,
      'platform-provider/value',
      binding,
      decodeSymmetricEnvelope(envelope.ciphertext)
    );
  } finally {
    dek.fill(0);
  }
}

export async function rewrapPlatformCredential(
  from: PlatformCredentialKey,
  to: PlatformCredentialKey,
  binding: PlatformCredentialBinding,
  envelope: PlatformCredentialEnvelope
): Promise<PlatformCredentialEnvelope> {
  if (from.version === to.version) {
    throw new VaultCryptoError(
      'invalid_input',
      'Credential key versions must differ'
    );
  }
  const dek = await unwrapKey(from, binding, envelope);
  try {
    return {
      ...envelope,
      kekVersion: to.version,
      wrappedDek: await wrapKey(to, binding, dek),
    };
  } finally {
    dek.fill(0);
  }
}

/** The key stays within the credential broker and is independent of the rotating KEK. */
export function fingerprintPlatformCredentialMutation(
  key: Uint8Array,
  canonicalRequest: CanonicalObject
): Uint8Array {
  requireLength(key, KEY_BYTES, 'Credential idempotency key');
  const input = contextBytes('platform-provider/idempotency', canonicalRequest);
  try {
    return hmacSha256(key, input);
  } finally {
    input.fill(0);
  }
}
