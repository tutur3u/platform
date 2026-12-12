import {
  evaluateRuntimeFlag,
  type FeatureAudienceUser,
  featureFlagCatalog,
  isInternalFeatureAudience,
  type PrivateRpcResult,
  RULE_ENVIRONMENTS,
  type RuleEnvironment,
  type RuntimeSnapshot,
  type RuntimeSnapshotRead,
  readRuntimePlatformSnapshot,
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

const rpc = async (
  name: string,
  args: Record<string, unknown>,
  signal: AbortSignal
) =>
  (await getAdminClient())
    .schema('private')
    .rpc(name, args)
    .abortSignal(signal);

const SNAPSHOT_TTL_MS = 60_000;
const snapshots = new Map<
  RuleEnvironment,
  { readAt: number; snapshot: RuntimeSnapshot }
>();
/** Order of reads started in this isolate, and the newest one to finish. */
let readsStarted = 0;
const newestOutcome = new Map<RuleEnvironment, number>();

/**
 * The platform rule snapshot, read again once a minute (measured from the
 * start of the read that produced it). A read that fails drops the cached
 * snapshot instead of serving it, so an outage after the rule was turned off
 * never keeps the shell on.
 *
 * Only the settled snapshot is shared across requests. Each request runs its
 * own read: a Worker request cannot await I/O another request started, so a
 * shared in-flight read would never settle for later requests once the
 * request that started it ended. Concurrent reads update the cache in the
 * order they started: a read that finishes after a newer one has finished,
 * successfully or not, changes nothing, so a slow older read can neither
 * overwrite a newer snapshot nor evict one, nor restore a snapshot a newer
 * failed read dropped.
 */
async function freshPlatformSnapshot(environment: RuleEnvironment) {
  const cached = snapshots.get(environment);
  if (cached && Date.now() - cached.readAt < SNAPSHOT_TTL_MS)
    return cached.snapshot;
  readsStarted += 1;
  const order = readsStarted;
  const startedAt = Date.now();
  const result: RuntimeSnapshotRead = await readRuntimePlatformSnapshot(
    rpc,
    environment
  );
  if (order > (newestOutcome.get(environment) ?? 0)) {
    newestOutcome.set(environment, order);
    if (result.status === 'ready')
      snapshots.set(environment, {
        readAt: startedAt,
        snapshot: result.snapshot,
      });
    else snapshots.delete(environment);
  }
  return result.status === 'ready' ? result.snapshot : null;
}

/**
 * Whether the task navigation shell (in-place task open, the navigation
 * guard and router-aware task history) is on for this actor and workspace.
 * The flag declares only the platform scope. A `staff` platform rule turns it
 * on for verified internal accounts; a `rollout` rule at 0% with an
 * allow-list turns it on for named QA and staff accounts only. Off by
 * default, and off whenever the platform snapshot cannot be read fresh or
 * the evaluation fails.
 */
export async function isNavigationShellEnabled({
  user,
  workspaceId,
}: {
  user: FeatureAudienceUser;
  workspaceId: string;
}) {
  try {
    const flag = featureFlagCatalog.flags.find(
      (entry) => entry.key === NAVIGATION_SHELL_FLAG
    );
    const environment = resolveRuntimeFlagEnvironment({
      nodeEnv: process.env.NODE_ENV,
      vercelEnv: process.env.VERCEL_ENV,
    });
    if (!flag || !isIncludedEnvironment(environment)) return false;
    const snapshot = await freshPlatformSnapshot(environment);
    if (!snapshot) return false;
    return evaluateRuntimeFlag({
      flag,
      context: {
        userId: user.id,
        workspaceId,
        isStaff: isInternalFeatureAudience(user),
      },
      rules: snapshot.rules,
    }).enabled;
  } catch (error) {
    console.warn('Task navigation shell flag evaluation failed:', error);
    return false;
  }
}

function isIncludedEnvironment(
  environment: string
): environment is RuleEnvironment {
  return (RULE_ENVIRONMENTS as readonly string[]).includes(environment);
}
