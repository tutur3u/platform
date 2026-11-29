import { describe, expect, it } from 'vitest';
import { deriveVaultChallenge } from '../stepup';

const nonce = new Uint8Array(32).fill(17);
const scope = {
  act: 'vault.item-read',
  vaultUserId: 'owner',
  sessionId: 'vault-child',
  sessionGeneration: 2,
  operationId: 'operation',
  itemId: 'item',
  itemVersion: 3,
  parameters: { clientKey: 'key', format: 'note' },
} satisfies Parameters<typeof deriveVaultChallenge>[1];

describe('Vault WebAuthn challenge', () => {
  it('derives a stable challenge using canonical operation parameters', async () => {
    const challenge = await deriveVaultChallenge(nonce, scope);
    expect(challenge).toBe('ujMVOy_nAlh6SF1wsjEzVHZHqfpNAD6SzEe6hwh6E2Y');
    expect(
      await deriveVaultChallenge(nonce, {
        ...scope,
        parameters: { format: 'note', clientKey: 'key' },
      })
    ).toBe(challenge);
  });

  it.each([
    { act: 'vault.item-write' as const },
    { vaultUserId: 'other-owner' },
    { sessionId: 'other-session' },
    { sessionGeneration: 3 },
    { operationId: 'other-operation' },
    { itemId: 'other-item' },
    { itemVersion: 4 },
    { parameters: { clientKey: 'other-key', format: 'note' } },
  ])('binds scope change %j', async (change) => {
    const changed = await deriveVaultChallenge(nonce, { ...scope, ...change });
    expect(changed).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(changed).not.toBe(await deriveVaultChallenge(nonce, scope));
  });

  it('derives a different challenge for each nonce', async () => {
    await expect(
      deriveVaultChallenge(new Uint8Array(32).fill(18), scope)
    ).resolves.not.toBe(await deriveVaultChallenge(nonce, scope));
  });

  it('rejects malformed inputs', async () => {
    await expect(
      deriveVaultChallenge(nonce.slice(1), scope)
    ).resolves.toBeNull();
    for (const change of [
      { itemVersion: -1 },
      { sessionGeneration: NaN },
      { sessionId: '' },
      { parameters: { clientKey: undefined } },
    ]) {
      await expect(
        deriveVaultChallenge(nonce, { ...scope, ...change })
      ).resolves.toBeNull();
    }
  });
});
