import { encodeBase64Url } from '../encoding';
import { digestActParams } from './params-digest';

export const VAULT_RP_ID = 'vault.tuturuuu.com';
export const VAULT_ORIGIN = `https://${VAULT_RP_ID}`;

type VaultOperationScope = {
  vaultUserId: string;
  sessionId: string;
  sessionGeneration: number;
  operationId: string;
  parameters: unknown;
} & (
  | {
      act: 'vault.item-read' | 'vault.item-write' | 'vault.item-delete';
      itemId: string;
      itemVersion: number;
    }
  | { act: 'vault.method-manage'; itemId?: never; itemVersion?: never }
);

/** Derives the WebAuthn challenge from a Keeper-issued, persisted 32-byte nonce. */
export async function deriveVaultChallenge(
  nonce: Uint8Array,
  scope: VaultOperationScope
): Promise<string | null> {
  const {
    vaultUserId,
    sessionId,
    sessionGeneration,
    operationId,
    act,
    itemId,
    itemVersion,
    parameters,
  } = scope;
  if (
    nonce.length !== 32 ||
    ![vaultUserId, sessionId, operationId].every(
      (id) => typeof id === 'string' && id.length > 0
    ) ||
    !Number.isSafeInteger(sessionGeneration) ||
    sessionGeneration < 0
  ) {
    return null;
  }

  switch (act) {
    case 'vault.item-read':
    case 'vault.item-write':
    case 'vault.item-delete':
      if (
        typeof itemId !== 'string' ||
        !itemId ||
        typeof itemVersion !== 'number' ||
        !Number.isSafeInteger(itemVersion) ||
        itemVersion < 0
      ) {
        return null;
      }
      break;
    case 'vault.method-manage':
      if (itemId !== undefined || itemVersion !== undefined) return null;
      break;
    default:
      return null;
  }

  const input = new Uint8Array(64);
  input.set(nonce);
  const digest = await digestActParams(act, {
    protocol: 'vault-webauthn/v1',
    rpId: VAULT_RP_ID,
    vaultUserId,
    sessionId,
    sessionGeneration,
    operationId,
    itemId: itemId ?? null,
    itemVersion: itemVersion ?? null,
    parameters,
  });
  if (!digest) return null;
  input.set(digest.hash, 32);
  return encodeBase64Url(
    new Uint8Array(await crypto.subtle.digest('SHA-256', input))
  );
}
