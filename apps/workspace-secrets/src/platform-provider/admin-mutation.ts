import {
  type CanonicalObject,
  fingerprintPlatformCredentialMutation,
  openPlatformCredential,
  sealPlatformCredential,
  type PlatformCredentialEnvelope,
} from '@tuturuuu/vault-crypto';
import { activeKekVersion, decodeKey, type KekEnv, loadKek } from '../kek';
import { type RegistryEnv, withRegistry } from './admin-registry';
import { type CredentialProvider, parseProviderCredential } from './config';
import { parseStoredCredential } from './credential-resolver';
import { type ProviderVerification, verifyProviderCredential } from './verify';

export type Mutation = {
  operation:
    | 'create'
    | 'rename'
    | 'set_default'
    | 'rotate'
    | 'enable'
    | 'disable'
    | 'verify';
  operationId: string;
  actorId: string;
  id: string;
  payload: {
    provider?: CredentialProvider;
    expectedEpoch: number;
    expectedRevision?: number;
    expectedSecretRevision?: number;
    credential?: CanonicalObject;
    displayName?: string;
  };
};

class MutationError extends Error {
  constructor(readonly status: 400 | 404 | 409 | 422 | 503) {
    super('provider_mutation_failed');
  }
}

function result(row: Record<string, unknown>) {
  return {
    revision: Number(row.revision),
    secretRevision: Number(row.secret_revision),
    epoch: Number(row.epoch),
    outcome: row.outcome,
    replayed: row.replayed,
  };
}

export async function mutateCredential(
  env: RegistryEnv & KekEnv,
  input: Mutation
) {
  try {
    const data = await withRegistry(env, 'admin', async (sql, environment) => {
      const { operation, operationId, actorId, id, payload } = input;
      const fingerprintKey = env.PLATFORM_PROVIDER_FINGERPRINT_KEY;
      if (typeof fingerprintKey !== 'string') throw new MutationError(503);
      const key = decodeKey(fingerprintKey);
      let fingerprint: Uint8Array;
      try {
        fingerprint = fingerprintPlatformCredentialMutation(key, {
          environment,
          operation,
          actorId,
          id,
          payload,
        });
      } catch {
        throw new MutationError(400);
      } finally {
        key.fill(0);
      }
      const [prior] =
        await sql`select now(),clock_timestamp(),* from private.replay_platform_provider_operation(
        ${operationId},${actorId},${id},${environment},${operation},${fingerprint})`;
      if (prior) return result(prior);
      const provider: CredentialProvider | undefined =
        operation === 'create'
          ? payload.provider
          : (
              await sql`select now(),clock_timestamp(),private.platform_provider_credential_provider(${id},${environment}) as provider`
            )[0]?.provider;
      if (!provider) throw new MutationError(404);
      let outcome: ProviderVerification | null = null;
      let envelope: PlatformCredentialEnvelope | null = null;
      if (operation === 'create' || operation === 'rotate') {
        const credential = parseProviderCredential({
          ...payload.credential,
          provider,
        });
        if (!credential) throw new MutationError(400);
        outcome = await verifyProviderCredential(credential);
        if (operation === 'create' && outcome !== 'success')
          throw new MutationError(outcome === 'rejected' ? 422 : 503);
        if (outcome === 'success') {
          const version = activeKekVersion(env);
          const bytes = loadKek(env, version);
          const plaintext = new TextEncoder().encode(
            JSON.stringify(credential)
          );
          try {
            envelope = await sealPlatformCredential(
              { version, bytes },
              {
                provider,
                environment,
                credentialId: id,
                secretRevision: (payload.expectedSecretRevision ?? 0) + 1,
              },
              plaintext
            );
          } finally {
            bytes.fill(0);
            plaintext.fill(0);
          }
        }
      } else if (operation === 'verify' || operation === 'enable') {
        const row = await withRegistry(
          env,
          'verify',
          async (verifySql) =>
            (
              await verifySql`select now(),clock_timestamp(),* from private.read_platform_provider_verification_envelope(
            ${id},${provider},${environment},${payload.expectedRevision ?? null})`
            )[0]
        );
        if (!row) throw new MutationError(409);
        const version = Number(row.kek_version);
        const bytes = loadKek(env, version);
        try {
          const plaintext = await openPlatformCredential(
            { version, bytes },
            {
              credentialId: id,
              provider,
              environment,
              secretRevision: Number(row.secret_revision),
            },
            {
              kekVersion: version,
              wrappedDek: row.wrapped_dek,
              ciphertext: row.ciphertext,
            }
          );
          try {
            outcome = await verifyProviderCredential(
              parseStoredCredential(plaintext, provider)
            );
          } finally {
            plaintext.fill(0);
          }
        } finally {
          bytes.fill(0);
        }
      }
      const [row] =
        await sql`select now(),clock_timestamp(),* from private.mutate_platform_provider_credential(
        ${operation},${operationId},${actorId},${id},${provider},${environment},
        ${payload.expectedRevision ?? null},${payload.expectedEpoch},${fingerprint},${payload.expectedSecretRevision ?? null},
        ${payload.displayName ?? null},${outcome},${envelope?.kekVersion ?? null},${envelope?.wrappedDek ?? null},${envelope?.ciphertext ?? null})`;
      if (!row) throw new MutationError(503);
      return result(row);
    });
    return { ok: true as const, data };
  } catch (error) {
    const code =
      error && typeof error === 'object' && 'code' in error ? error.code : null;
    const status =
      error instanceof MutationError
        ? error.status
        : code === '40001' || code === '23505'
          ? 409
          : code === '22023'
            ? 400
            : 503;
    return { ok: false as const, status };
  }
}
