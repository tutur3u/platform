/**
 * The last check before a request that carries a workspace key leaves the
 * Worker. Entry checks run before key loading, admission and fence calls, and
 * the rollout grant can end during any of them.
 */
import {
  allowsWorkspaceAiProviderKeys,
  type WorkspaceAiKeyRollout,
} from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';

export class WorkspaceKeyGrantEnded extends Error {
  constructor() {
    super('workspace_key_grant_ended');
    this.name = 'WorkspaceKeyGrantEnded';
  }
}

/**
 * Runs `send` only while the workspace's grant holds, and throws
 * `WorkspaceKeyGrantEnded` otherwise. `send` must start its request before its
 * first await. It receives the checked time and the instant the grant ends.
 */
export function sendUnderGrant<T>(
  env: WorkspaceAiKeyRollout,
  wsId: string,
  send: (grant: { now: number; expiresAt: number }) => T
): T {
  const now = Date.now();
  if (!allowsWorkspaceAiProviderKeys(env, wsId, now))
    throw new WorkspaceKeyGrantEnded();
  return send({
    expiresAt: Date.parse(String(env.AI_BYOK_ALLOWLIST_EXPIRES_AT)),
    now,
  });
}
