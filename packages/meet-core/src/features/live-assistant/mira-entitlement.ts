/**
 * Classifies eligible Mira accounts. Meeting billing uses the host
 * workspace for either class.
 */
export type MiraPayer = 'tuturuuu' | 'account';

/** Same paid personal tiers that may host Meet (`canVerifiedAccountHostMeeting`). */
export const MIRA_PAID_TIERS = [
  'PLUS',
  'PRO',
  'MAX',
  'ULTRA',
  'ENTERPRISE',
] as const;

/** Exact-value opt-in shared with Meet hosting; anything else keeps paid tiers off. */
export function isMiraPaidTierEnabled(value: unknown) {
  return value === 'true';
}

export function isMiraPaidTier(tier: unknown) {
  return (
    typeof tier === 'string' &&
    (MIRA_PAID_TIERS as readonly string[]).includes(tier)
  );
}

type Subscription = {
  created_at: string;
  status: string | null;
  product_id: string | null;
};

/**
 * The newest active subscription's product tier, matching
 * `extractTierFromSubscriptions`. A referenced product without a tier is an
 * integrity failure, never FREE, so callers fail closed.
 */
export function newestActiveSubscriptionTier(
  subscriptions: readonly Subscription[],
  tiers: ReadonlyMap<string, string | null | undefined>
): string {
  const active = subscriptions
    .filter((subscription) => subscription.status === 'active')
    .sort(
      (a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  for (const subscription of active)
    if (subscription.product_id && !tiers.get(subscription.product_id))
      throw new Error('Mira entitlement product unavailable');
  const newest = active[0]?.product_id;
  return (newest && tiers.get(newest)) || 'FREE';
}
