import { createHash } from 'node:crypto';
import { sealWorkspaceSecret } from '@tuturuuu/vault-crypto';
import { vi } from 'vitest';
import { type Db, toByteaHex } from '../db';

function base64(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes));
}
const kekBytes = crypto.getRandomValues(new Uint8Array(32));
export const WS = '39120000-0000-4000-8000-0000000000b1';
export const COHORT_PEER = '39120000-0000-4000-8000-0000000000b9';
// The real pin names real workspaces, so tests mock the approval module with
// one for this two-workspace fixture cohort.
export const byokApprovalFixture = {
  cohortSha256: createHash('sha256')
    .update([WS, COHORT_PEER].sort().join(','))
    .digest('hex'),
  cohortSize: 2,
  expiresAt: '2026-12-12T11:00:00Z',
};
export const rolloutTestTime = Date.parse('2026-12-01T08:00:00Z');
export const env = {
  AI_BYOK_ENABLED: 'true',
  AI_BYOK_WORKSPACE_ALLOWLIST: `${WS},${COHORT_PEER}`,
  AI_BYOK_ALLOWLIST_EXPIRES_AT: '2026-12-07T17:00:00Z',
  WORKSPACE_SECRETS_KEK_ACTIVE_VERSION: '1',
  WORKSPACE_SECRETS_KEK_V1: base64(kekBytes),
};

export const SECRET = '39120000-0000-4000-8000-0000000000c1';
export const USER = '39120000-0000-4000-8000-0000000000d1';
export const KEY = 'fixture-provider-key-0001';
const NAME = 'AI_PROVIDER_KEY:openai';

export async function payloadRow(
  status = 'active',
  groups = ['chat', 'mira'],
  name = NAME
) {
  const sealed = await sealWorkspaceSecret({
    binding: { name, secretId: SECRET, wsId: WS },
    kek: kekBytes.slice(),
    kekVersion: 1,
    sourceRev: 2,
    value: KEY,
  });
  return {
    ciphertext: toByteaHex(sealed.ciphertext),
    enabled_groups: groups,
    kek_version: 1,
    name,
    secret_id: SECRET,
    status,
    value_rev: 2,
    wrapped_dek: toByteaHex(sealed.wrappedDek),
  };
}

export function fakeDb(
  handlers: Record<string, (args: Record<string, unknown>) => unknown>
) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const db: Db = {
    rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      calls.push({ args, name });
      const handler = handlers[name];
      if (!handler && name === 'admit_workspace_ai_provider_key_use')
        return 'admitted';
      if (!handler) throw new Error(`unexpected rpc ${name}`);
      return handler(args);
    }) as Db['rpc'],
  };
  return { calls, db };
}
