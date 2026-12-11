import {
  createRuntimeReader,
  type FeatureAudienceUser,
  isInternalFeatureAudience,
  type PrivateRpcResult,
  resolveRuntimeFlagEnvironment,
} from '@tuturuuu/feature-flags';
import { createAdminClient } from '@tuturuuu/supabase/next/server';

/** Runtime flag for the task navigation shell (catalog key). */
export const NAVIGATION_SHELL_FLAG = 'TASKS_NAVIGATION_SHELL';

interface AbortablePrivateRpcAdmin {
  schema: (name: 'private') => {
    rpc: (
      fn: string,
      args: Record<string, unknown>
    ) => {
      abortSignal: (signal: AbortSignal) => PromiseLike<PrivateRpcResult>;
    };
  };
}

// One service client per isolate; each call carries its own abort signal.
let adminClient: Promise<AbortablePrivateRpcAdmin> | undefined;

function getAdminClient(): Promise<AbortablePrivateRpcAdmin> {
  if (adminClient) return adminClient;
  const pending = (async () =>
    (await createAdminClient({
      noCookie: true,
    })) as unknown as AbortablePrivateRpcAdmin)();
  adminClient = pending;
  pending.catch(() => {
    if (adminClient === pending) adminClient = undefined;
  });
  return pending;
}

const reader = createRuntimeReader({
  rpc: async (name, args, signal) =>
    (await getAdminClient())
      .schema('private')
      .rpc(name, args)
      .abortSignal(signal),
  readEnv: (name) => process.env[name],
});

/**
 * Whether the task navigation shell (in-place task open, the navigation
 * guard and router-aware task history) is on for this actor and workspace.
 * The flag declares only the platform scope, so evaluation reads the
 * per-isolate cached platform snapshot. A `staff` platform rule turns it on
 * for verified internal accounts; a `rollout` rule at 0% with an allow-list
 * turns it on for named QA and staff accounts only. Off by default, and off
 * on any evaluation failure.
 */
export async function isNavigationShellEnabled({
  user,
  workspaceId,
}: {
  user: FeatureAudienceUser;
  workspaceId: string;
}) {
  try {
    const decision = await reader.evaluateFlag(NAVIGATION_SHELL_FLAG, {
      environment: resolveRuntimeFlagEnvironment({
        nodeEnv: process.env.NODE_ENV,
        vercelEnv: process.env.VERCEL_ENV,
      }),
      userId: user.id,
      workspaceId,
      isStaff: isInternalFeatureAudience(user),
    });
    return decision.enabled;
  } catch (error) {
    console.warn('Task navigation shell flag evaluation failed:', error);
    return false;
  }
}
