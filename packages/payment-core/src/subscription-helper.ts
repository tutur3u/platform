import type { Polar, Subscription } from '@tuturuuu/payment/polar';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/next/client';
import { sanitizeLogValue } from '@tuturuuu/utils/log-sanitizer';
import {
  isAiCreditPackProduct,
  isCustomDomainAddonProduct,
} from './polar-product-metadata';
import { SEAT_ACTIVE_STATUSES } from './subscription-constants';

function privateSchema(supabase: TypedSupabaseClient) {
  return supabase.schema('private');
}

const FREE_PRODUCT_MISSING_HINT =
  'Seed an active (archived=false) pricing_model=free row, or an active pricing_model=fixed price=0 row, in private.workspace_subscription_products whose id matches a real Polar zero-cost product.';

export type CreateFreeSubscriptionResult =
  | {
      status: 'created';
      subscription: Subscription;
    }
  | { status: 'already_active'; subscription: Subscription }
  | { status: 'error'; message: string; reason?: 'qa_managed' };

/** Provider id prefix of the local tier grants `ttr qa users create --tier` makes. */
export const QA_TEST_SUBSCRIPTION_PREFIX = 'qa_test_';

/**
 * Whether a QA test run's tier grant manages this workspace. Those grants
 * exist only in `workspace_subscriptions` (no Polar record), so the Polar
 * check above cannot see them; a Free subscription created on top would be
 * newer and replace the QA tier in every plan lookup. A failed lookup counts
 * as unknown so provisioning fails closed, like the Polar check.
 */
async function qaTestSubscriptionState(
  supabase: TypedSupabaseClient,
  wsId: string
): Promise<'none' | 'qa_managed' | 'unknown'> {
  const { data, error } = await supabase
    .from('workspace_subscriptions')
    .select('polar_subscription_id')
    .eq('ws_id', wsId)
    .eq('status', 'active');

  if (error) return 'unknown';
  return (data ?? []).some((row) =>
    row.polar_subscription_id?.startsWith(QA_TEST_SUBSCRIPTION_PREFIX)
  )
    ? 'qa_managed'
    : 'none';
}

async function findFreeSubscriptionProduct(supabase: TypedSupabaseClient) {
  const freeProductResult = await privateSchema(supabase)
    .from('workspace_subscription_products')
    .select('*')
    .eq('archived', false)
    .eq('pricing_model', 'free')
    .limit(1)
    .maybeSingle();

  if (freeProductResult.error || freeProductResult.data) {
    return freeProductResult;
  }

  return privateSchema(supabase)
    .from('workspace_subscription_products')
    .select('*')
    .eq('archived', false)
    .eq('pricing_model', 'fixed')
    .eq('price', 0)
    .limit(1)
    .maybeSingle();
}

/** One page of the provider's list; a workspace has far fewer subscriptions. */
const SUBSCRIPTION_PAGE_SIZE = 100;

/** Credit packs and domain add-ons run beside a plan and never replace it. */
function isPlanSubscription(subscription: Subscription) {
  const metadata = subscription.product?.metadata ?? {};
  return (
    !isAiCreditPackProduct(metadata) && !isCustomDomainAddonProduct(metadata)
  );
}

/** Whether a workspace has a running plan at the provider. */
export async function hasActiveSubscription(
  polar: Polar,
  supabase: TypedSupabaseClient,
  wsId: string
) {
  // First check if workspace exists
  const { data: workspace } = await supabase
    .from('workspaces')
    .select('*')
    .eq('id', wsId)
    .eq('deleted', false)
    .maybeSingle();

  if (!workspace) {
    console.error(
      `Workspace ${sanitizeLogValue(wsId)} not found, cannot check active subscriptions`
    );

    return { hasWorkspace: false, hasActive: false, subscription: null };
  }

  try {
    const { result } = await polar.subscriptions.list({
      metadata: { wsId },
      limit: SUBSCRIPTION_PAGE_SIZE,
    });

    if (!Array.isArray(result?.items)) {
      console.warn(
        'Unexpected Polar subscriptions response: items is not an array; failing closed'
      );
      return { hasWorkspace: true, hasActive: true, subscription: null };
    }
    const activeSubscription = result.items.find(
      (sub) =>
        SEAT_ACTIVE_STATUSES.some((status) => status === sub.status) &&
        isPlanSubscription(sub)
    );

    // A full page may hide an older plan, so the answer stays unknown.
    if (!activeSubscription && result.items.length >= SUBSCRIPTION_PAGE_SIZE)
      return { hasWorkspace: true, hasActive: true, subscription: null };

    // Check if there's at least one active subscription
    return {
      hasWorkspace: true,
      hasActive: !!activeSubscription,
      subscription: activeSubscription ?? null,
    };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    console.error(
      'Error checking active subscriptions:',
      sanitizeLogValue(errorMessage)
    );
    // Fail-closed: treat API errors as "active" to prevent duplicate subscriptions
    return { hasWorkspace: true, hasActive: true, subscription: null };
  }
}

// Helper function to create a free subscription for a workspace in Polar
export async function createFreeSubscription(
  polar: Polar,
  supabase: TypedSupabaseClient,
  wsId: string
): Promise<CreateFreeSubscriptionResult> {
  // Check if the workspace already has an active subscription
  const { hasWorkspace, hasActive, subscription } = await hasActiveSubscription(
    polar,
    supabase,
    wsId
  );

  if (!hasWorkspace) {
    console.error(
      `Workspace ${sanitizeLogValue(wsId)} not found, cannot create free subscription`
    );
    return { status: 'error', message: 'Workspace not found' };
  }

  if (hasActive && subscription) {
    console.log(
      `Workspace ${sanitizeLogValue(wsId)} already has an active subscription, skipping free subscription creation`
    );
    return { status: 'already_active', subscription };
  }

  if (hasActive)
    return {
      status: 'error',
      message:
        'Subscription status is unavailable. Please retry before creating a subscription.',
    };

  let externalCustomerId: string;

  const { data: workspace } = await supabase
    .from('workspaces')
    .select('*')
    .eq('id', wsId)
    .eq('deleted', false)
    .maybeSingle();

  if (!workspace) {
    console.error(
      `Workspace not found for wsId ${sanitizeLogValue(wsId)}, cannot create free subscription`
    );
    return { status: 'error', message: 'Workspace not found' };
  }

  const isPersonal = workspace.personal;

  if (isPersonal) {
    externalCustomerId = workspace.creator_id;
  } else {
    externalCustomerId = `workspace_${wsId}`;
  }

  const { data: freeProduct, error: productError } =
    await findFreeSubscriptionProduct(supabase);

  // `workspace_subscription_products` lives in the `private` schema and is only
  // readable by `service_role`. Distinguish a lookup/permission failure (e.g.
  // a non-admin client, missing grant, or unset SUPABASE_SECRET_KEY) from a
  // genuinely missing/un-seeded free product so production diagnosis is
  // unambiguous instead of collapsing both into "no product found".
  if (productError) {
    console.error('Free-tier product lookup failed', {
      code: productError.code,
      hint: 'Ensure the read uses createAdminClient (service_role) and that the migration granting service_role on private.workspace_subscription_products is applied.',
      message: productError.message,
      wsId,
    });
    return {
      status: 'error',
      message: `Free-tier product lookup failed: ${productError.message}`,
    };
  }

  if (!freeProduct) {
    console.error('No active free-tier product configured', {
      hint: FREE_PRODUCT_MISSING_HINT,
      wsId: sanitizeLogValue(wsId),
    });
    return {
      status: 'error',
      message: 'No active free-tier product configured',
    };
  }

  const qaState = await qaTestSubscriptionState(supabase, wsId);
  if (qaState === 'qa_managed') {
    console.log(
      `Workspace ${sanitizeLogValue(wsId)} has a QA test tier grant, skipping free subscription creation`
    );
    return {
      status: 'error',
      message: 'A QA test subscription manages this workspace',
      reason: 'qa_managed',
    };
  }
  if (qaState === 'unknown') {
    return {
      status: 'error',
      message:
        'Subscription status is unavailable. Please retry before creating a subscription.',
    };
  }

  try {
    // Create a new subscription to the free product via Polar API
    // Note: Polar's subscriptions.create() only works for free products
    const subscription = await polar.subscriptions.create({
      productId: freeProduct.id,
      externalCustomerId,
      metadata: { wsId },
    });

    console.log(
      `Created free subscription ${subscription.id} for workspace ${sanitizeLogValue(wsId)}`
    );

    return { status: 'created', subscription };
  } catch (error) {
    // A refusal can mean that a simultaneous request created it first.
    const current = await hasActiveSubscription(polar, supabase, wsId);
    if (current.subscription) {
      return { status: 'already_active', subscription: current.subscription };
    }

    const errorMessage = error instanceof Error ? error.message : String(error);
    console.error('Failed to create free subscription', {
      error: sanitizeLogValue(errorMessage),
      wsId: sanitizeLogValue(wsId),
    });
    return { status: 'error', message: errorMessage };
  }
}

export function convertWorkspaceIDToExternalID(wsId: string) {
  return `workspace_${wsId}`;
}

export function convertExternalIDToWorkspaceID(customerId: string) {
  if (customerId.startsWith('workspace_')) {
    return customerId.replace('workspace_', '');
  }
  return null;
}
