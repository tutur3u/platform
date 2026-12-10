/**
 * Save, test and revoke for workspace provider keys. Each runs only inside
 * this Worker: the plaintext key arrives once on save, is checked with one
 * fixed read-only provider call, then sealed; test decrypts it for one check;
 * nothing returns key material beyond `last4`. Every action writes an audit
 * event through its RPC.
 */
import {
  type AiProviderKeyRevokeInput,
  type AiProviderKeyRevokeResult,
  type AiProviderKeySaveInput,
  type AiProviderKeySaveResult,
  type AiProviderKeyTestInput,
  type AiProviderKeyTestResult,
  isAiProvider,
  type WorkspaceAiKeyRollout,
  workspaceAiProviderSecretName,
} from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import { toByteaHex } from '../db';
import { sealAndVerify, type ServiceDeps } from '../service';
import { verifyProviderCredential } from '../platform-provider/verify';
import { REGISTRY_PROVIDER } from './platform';
import { sendUnderGrant, WorkspaceKeyGrantEnded } from './rollout-grant';
import {
  admitWorkspaceKeyProbe,
  readWorkspaceKeyMeta,
  withWorkspaceKey,
  workspaceKeyRef,
} from './workspace-keys';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const KEY_FORMAT = /^[!-~]{8,4096}$/u;

type Verify = typeof verifyProviderCredential;

export interface ManageDeps extends ServiceDeps {
  env: ServiceDeps['env'] & WorkspaceAiKeyRollout;
  verify?: Verify;
  now?: () => number;
}

interface ExistingRow {
  secret_id: string;
  value_rev: number | string;
}

type WriteRow = ExistingRow & { status: string };

function ids(...values: unknown[]) {
  return values.every((value) => typeof value === 'string' && UUID.test(value));
}

function unavailable(): { status: 'unavailable' } {
  console.error('workspace_ai_provider_key_unavailable');
  return { status: 'unavailable' };
}

/** A grant that ended before the provider check refuses like the entry gate. */
function failure(error: unknown): { status: 'forbidden' | 'unavailable' } {
  return error instanceof WorkspaceKeyGrantEnded
    ? { status: 'forbidden' }
    : unavailable();
}

export async function saveWorkspaceAiProviderKey(
  deps: ManageDeps,
  input: AiProviderKeySaveInput
): Promise<AiProviderKeySaveResult> {
  if (
    !ids(input?.wsId, input?.actorUserId, input?.requestId) ||
    !isAiProvider(input.provider) ||
    typeof input.apiKey !== 'string' ||
    !KEY_FORMAT.test(input.apiKey)
  ) {
    return { status: 'invalid' };
  }
  const name = workspaceAiProviderSecretName(input.provider);
  try {
    const admitted = await deps.db.rpc<boolean>(
      'begin_workspace_ai_provider_key_save',
      { p_request_id: input.requestId, p_ws_id: input.wsId }
    );
    if (admitted !== true) return { status: 'rate_limited' };
    const existing = (
      await deps.db.rpc<ExistingRow[]>('get_workspace_secret_credential', {
        p_name: name,
        p_ws_id: input.wsId,
      })
    )[0];
    const currentRev =
      existing === undefined ? null : Number(existing.value_rev);
    if (currentRev !== null && !Number.isSafeInteger(currentRev)) {
      return unavailable();
    }
    const verdict = await sendUnderGrant(deps.env, input.wsId, () =>
      (deps.verify ?? verifyProviderCredential)({
        provider: REGISTRY_PROVIDER[input.provider],
        apiKey: input.apiKey,
      })
    );
    if (verdict === 'rejected') {
      return { errorClass: 'auth', status: 'key_rejected' };
    }
    if (verdict !== 'success') return { status: 'provider_unavailable' };

    const secretId =
      existing?.secret_id ?? (deps.randomUUID ?? (() => crypto.randomUUID()))();
    const sealed = await sealAndVerify(
      deps.env,
      { name, secretId, wsId: input.wsId },
      currentRev === null ? 0 : currentRev + 1,
      input.apiKey
    );
    const [written] = await deps.db.rpc<WriteRow[]>(
      'put_workspace_ai_provider_key',
      {
        p_actor_user_id: input.actorUserId,
        p_ciphertext: toByteaHex(sealed.ciphertext),
        p_expected_rev: currentRev,
        p_kek_version: sealed.kekVersion,
        p_last4: sealed.last4 || null,
        p_provider: input.provider,
        p_request_id: input.requestId,
        p_secret_id: secretId,
        p_wrapped_dek: toByteaHex(sealed.wrappedDek),
        p_ws_id: input.wsId,
      }
    );
    const valueRev = Number(written?.value_rev ?? -1);
    if (
      !written ||
      (written.status !== 'ok' && written.status !== 'replayed') ||
      !Number.isSafeInteger(valueRev) ||
      valueRev < 0
    )
      return unavailable();
    return {
      keyRef: workspaceKeyRef({ secretId: written.secret_id, valueRev }),
      last4: sealed.last4,
      status: 'ok',
    };
  } catch (error) {
    return failure(error);
  }
}

export async function testWorkspaceAiProviderKey(
  deps: ManageDeps,
  input: AiProviderKeyTestInput
): Promise<AiProviderKeyTestResult> {
  if (!ids(input?.wsId, input?.actorUserId) || !isAiProvider(input.provider)) {
    return { status: 'invalid' };
  }
  const now = deps.now ?? Date.now;
  try {
    const meta = await readWorkspaceKeyMeta(
      deps.db,
      input.wsId,
      input.provider
    );
    if (!meta) return { status: 'not_found' };
    const allowed = await admitWorkspaceKeyProbe(deps.db, {
      actorUserId: input.actorUserId,
      keyRef: workspaceKeyRef(meta),
      provider: input.provider,
      wsId: input.wsId,
    });
    if (!allowed) return { status: 'rate_limited' };
    const started = now();
    const verdict = await withWorkspaceKey(
      deps,
      {
        allowInvalid: true,
        keyRef: workspaceKeyRef(meta),
        provider: input.provider,
        wsId: input.wsId,
      },
      async (apiKey) =>
        sendUnderGrant(deps.env, input.wsId, () =>
          (deps.verify ?? verifyProviderCredential)({
            provider: REGISTRY_PROVIDER[input.provider],
            apiKey,
          })
        )
    );
    const latencyMs = Math.max(0, Math.round(now() - started));
    if (verdict === 'unavailable') {
      return { errorClass: 'unavailable', latencyMs, status: 'failed' };
    }
    const ok = verdict === 'success';
    await deps.db.rpc('set_workspace_ai_provider_key_status', {
      p_action: ok
        ? meta.status === 'invalid'
          ? 'restored'
          : 'validated'
        : 'validation_failed',
      p_actor_kind: 'user',
      p_actor_user_id: input.actorUserId,
      p_error_class: ok ? null : 'auth',
      p_provider: input.provider,
      p_secret_id: meta.secretId,
      p_status: ok ? 'active' : 'invalid',
      p_value_rev: meta.valueRev,
      p_ws_id: input.wsId,
    });
    return ok
      ? { latencyMs, status: 'ok' }
      : { errorClass: 'auth', latencyMs, status: 'failed' };
  } catch (error) {
    return failure(error);
  }
}

export async function revokeWorkspaceAiProviderKey(
  deps: ManageDeps,
  input: AiProviderKeyRevokeInput
): Promise<AiProviderKeyRevokeResult> {
  if (
    !ids(input?.wsId, input?.actorUserId) ||
    !isAiProvider(input.provider) ||
    (input.actorKind !== 'user' && input.actorKind !== 'operator')
  ) {
    return { status: 'invalid' };
  }
  try {
    const status = await deps.db.rpc<string>(
      'revoke_workspace_ai_provider_key',
      {
        p_actor_kind: input.actorKind,
        p_actor_user_id: input.actorUserId,
        p_provider: input.provider,
        p_ws_id: input.wsId,
      }
    );
    return status === 'ok' || status === 'not_found'
      ? { status }
      : unavailable();
  } catch {
    return unavailable();
  }
}
