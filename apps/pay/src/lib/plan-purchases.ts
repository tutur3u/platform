import 'server-only';

import {
  createRuntimeReader,
  type PrivateRpcResult,
  resolveRuntimeFlagEnvironment,
} from '@tuturuuu/feature-flags';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { NextResponse } from 'next/server';
import { PLAN_PURCHASES_PAUSED_CODE } from './plan-purchases-paused';

/** Runtime flag that opens plan purchases and plan changes (catalog key). */
const PLAN_PURCHASES_FLAG = 'PLAN_PURCHASES_OPEN';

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

const reader = createRuntimeReader({
  rpc: async (name, args, signal) => {
    const admin = (await createAdminClient({
      noCookie: true,
    })) as unknown as AbortablePrivateRpcAdmin;
    return admin.schema('private').rpc(name, args).abortSignal(signal);
  },
});

/**
 * Whether a workspace may start or change a paid plan. Closed unless the stored
 * platform rule is `on`. When the store fails, the reader keeps its last good
 * copy for up to ten minutes and then counts as closed. Seats, credit packs,
 * cancellation, renewals and webhooks do not depend on it.
 */
export async function arePlanPurchasesOpen(): Promise<boolean> {
  try {
    const decision = await reader.evaluateFlag(PLAN_PURCHASES_FLAG, {
      environment: resolveRuntimeFlagEnvironment({
        nodeEnv: process.env.NODE_ENV,
        vercelEnv: process.env.VERCEL_ENV,
      }),
    });
    return decision.enabled;
  } catch {
    console.warn('Plan purchases flag could not be evaluated');
    return false;
  }
}

export function planPurchasesPausedResponse() {
  return NextResponse.json(
    {
      error:
        'Upgrades are paused for a short time while we prepare the new plans.',
      code: PLAN_PURCHASES_PAUSED_CODE,
    },
    { status: 409 }
  );
}
