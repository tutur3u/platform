/**
 * Workspace provider keys (BYOK). The key is a credential-tier workspace
 * secret named `AI_PROVIDER_KEY:<provider>`; its metadata row in
 * private.workspace_ai_provider_keys holds status, feature groups and the
 * platform-fallback setting. Keys are decrypted per request, only inside this
 * Worker, and only from an encrypted payload: a plaintext legacy value under a
 * reserved name is never served.
 */
import { openWorkspaceSecret } from '@tuturuuu/vault-crypto';
import {
  type AiKeyFeatureGroup,
  type AiProvider,
  type AiProviderKeyErrorClass,
  isAiKeyFeatureGroup,
  workspaceAiProviderSecretName,
} from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import { type Db, fromByteaHex } from '../db';
import { type KekEnv, loadKek } from '../kek';

export interface WorkspaceKeyMeta {
  secretId: string;
  valueRev: number;
  status: 'active' | 'invalid';
  groups: AiKeyFeatureGroup[];
  allowPlatformFallback: boolean;
}

interface MetaRow {
  secret_id: string | null;
  value_rev: number | string | null;
  status: string;
  enabled_groups: unknown;
  allow_platform_fallback: boolean | null;
}

interface CredentialRow {
  secret_id: string;
  status: string;
  enabled_groups: unknown;
  name: string;
  value_rev: number | string;
  kek_version: number | null;
  wrapped_dek: string | null;
  ciphertext: string | null;
}

export class WorkspaceKeyChanged extends Error {
  constructor() {
    super('workspace_key_changed');
    this.name = 'WorkspaceKeyChanged';
  }
}

export async function admitWorkspaceKeyUse(
  db: Db,
  input: {
    wsId: string;
    provider: AiProvider;
    keyRef: string;
    group: AiKeyFeatureGroup;
    feature: string;
    actorId: string | null;
  }
) {
  const [secretId, valueRev] = input.keyRef.split(':');
  return db.rpc<unknown>('admit_workspace_ai_provider_key_use', {
    p_use_id: crypto.randomUUID(),
    p_ws_id: input.wsId,
    p_provider: input.provider,
    p_secret_id: secretId,
    p_value_rev: Number(valueRev),
    p_feature_group: input.group,
    p_feature: input.feature,
    p_actor_user_id: input.actorId,
  });
}

function revision(value: number | string | null | undefined) {
  const parsed = typeof value === 'string' ? Number(value) : value;
  return typeof parsed === 'number' &&
    Number.isSafeInteger(parsed) &&
    parsed >= 0
    ? parsed
    : null;
}

export function workspaceKeyRef(meta: { secretId: string; valueRev: number }) {
  return `${meta.secretId}:${meta.valueRev}`;
}

export async function readWorkspaceKeyMeta(
  db: Db,
  wsId: string,
  provider: AiProvider
): Promise<WorkspaceKeyMeta | null> {
  const rows = await db.rpc<MetaRow[]>('get_workspace_ai_provider_key', {
    p_provider: provider,
    p_ws_id: wsId,
  });
  const row = rows[0];
  const valueRev = revision(row?.value_rev);
  if (
    !row?.secret_id ||
    valueRev === null ||
    (row.status !== 'active' && row.status !== 'invalid')
  ) {
    return null;
  }
  return {
    allowPlatformFallback: row.allow_platform_fallback !== false,
    groups: Array.isArray(row.enabled_groups)
      ? row.enabled_groups.filter(isAiKeyFeatureGroup)
      : [],
    secretId: row.secret_id,
    status: row.status,
    valueRev,
  };
}

/**
 * Decrypts the workspace key the caller resolved. A replaced, revoked or
 * invalid key since that resolution throws `WorkspaceKeyChanged`.
 */
export async function withWorkspaceKey<T>(
  deps: { db: Db; env: KekEnv },
  input: {
    wsId: string;
    provider: AiProvider;
    keyRef: string;
    /** The feature group the request serves; omitted only by Test key. */
    group?: AiKeyFeatureGroup;
    /** Test key also checks a key marked invalid, to restore it. */
    allowInvalid?: boolean;
  },
  operation: (apiKey: string) => Promise<T>
): Promise<T> {
  const rows = await deps.db.rpc<CredentialRow[]>(
    'get_workspace_ai_provider_key_payload',
    { p_provider: input.provider, p_ws_id: input.wsId }
  );
  const row = rows[0];
  const valueRev = revision(row?.value_rev);
  if (
    !row ||
    (row.status !== 'active' &&
      !(input.allowInvalid && row.status === 'invalid')) ||
    row.name !== workspaceAiProviderSecretName(input.provider) ||
    valueRev === null ||
    !row.ciphertext ||
    !row.wrapped_dek ||
    !row.kek_version ||
    (input.group !== undefined &&
      !(
        Array.isArray(row.enabled_groups) &&
        row.enabled_groups.includes(input.group)
      )) ||
    workspaceKeyRef({ secretId: row.secret_id, valueRev }) !== input.keyRef
  ) {
    throw new WorkspaceKeyChanged();
  }
  const kek = loadKek(deps.env, row.kek_version);
  let apiKey: string;
  try {
    apiKey = await openWorkspaceSecret({
      binding: { name: row.name, secretId: row.secret_id, wsId: input.wsId },
      ciphertext: fromByteaHex(row.ciphertext),
      kek,
      kekVersion: row.kek_version,
      sourceRev: valueRev,
      wrappedDek: fromByteaHex(row.wrapped_dek),
    });
  } finally {
    kek.fill(0);
  }
  return operation(apiKey);
}

/** Reserves the one verification probe shared by manual and automatic checks. */
export async function admitWorkspaceKeyProbe(
  db: Db,
  input: {
    wsId: string;
    provider: AiProvider;
    keyRef: string;
    actorUserId?: string;
  }
) {
  const [secretId, rev] = input.keyRef.split(':');
  return (
    (await db.rpc<boolean>('begin_workspace_ai_provider_key_test', {
      p_actor_user_id: input.actorUserId ?? null,
      p_expected_rev: Number(rev),
      p_expected_secret_id: secretId,
      p_provider: input.provider,
      p_ws_id: input.wsId,
    })) === true
  );
}

/** Records a provider refusal of the key so routing stops using it. */
export async function markWorkspaceKeyInvalid(
  db: Db,
  input: {
    wsId: string;
    provider: AiProvider;
    keyRef: string;
    errorClass: AiProviderKeyErrorClass;
  }
) {
  const [secretId, rev] = input.keyRef.split(':');
  await db.rpc('set_workspace_ai_provider_key_status', {
    p_action: 'marked_invalid',
    p_actor_kind: 'system',
    p_actor_user_id: null,
    p_error_class: input.errorClass,
    p_provider: input.provider,
    p_secret_id: secretId,
    p_status: 'invalid',
    p_value_rev: Number(rev),
    p_ws_id: input.wsId,
  });
}
