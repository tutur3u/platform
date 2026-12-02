import type { SupabaseClient } from '@tuturuuu/supabase';
import type { Database } from '@tuturuuu/types';

export const ABUSE_RISK_TIERS = [
  'trusted',
  'standard',
  'watch',
  'challenge_required',
  'restricted',
] as const;

export type AbuseRiskTier = (typeof ABUSE_RISK_TIERS)[number];

export const RATE_LIMIT_MODES = [
  'inherit_multiplier',
  'absolute',
  'unlimited',
  'blocked',
] as const;

export type RateLimitMode = (typeof RATE_LIMIT_MODES)[number];

type TrustDecisionRow = {
  limit_mode?: string | null;
  decision_source: string | null;
  subject_key: string | null;
  tier: AbuseRiskTier | null;
  trust_multiplier: number | string | null;
};

/** The server reputation row for a subject, before any request heuristic. */
export type ServerTrustDecision = NonNullable<
  ReturnType<typeof normalizeTrustDecisionRow>
>;

export function normalizeIpAddress(value?: string | null) {
  const normalized = value?.trim();
  return normalized && normalized !== 'unknown' ? normalized : null;
}

function normalizeTrustDecisionRow(row?: TrustDecisionRow | null) {
  if (!row?.tier) {
    return null;
  }

  const multiplier =
    typeof row.trust_multiplier === 'string'
      ? Number.parseFloat(row.trust_multiplier)
      : row.trust_multiplier;

  return {
    decisionSource:
      row.decision_source === 'override' || row.decision_source === 'reputation'
        ? row.decision_source
        : 'default',
    limitMode: RATE_LIMIT_MODES.find((mode) => mode === row.limit_mode),
    subjectKey: row.subject_key ?? null,
    tier: row.tier,
    trustMultiplier:
      Number.isFinite(multiplier) && multiplier && multiplier > 0
        ? multiplier
        : 1,
  } as const;
}

export async function getSupabaseAdmin(): Promise<SupabaseClient<Database> | null> {
  try {
    const { createAdminClient } =
      await import('@tuturuuu/supabase/next/server');
    return (await createAdminClient({
      noCookie: true,
    })) as SupabaseClient<Database>;
  } catch {
    return null;
  }
}

/**
 * Reads the server reputation row. With `requireServerDecision` only one
 * well-formed authoritative row is accepted and anything else throws; a
 * `blocked` limit mode reads as the restricted tier.
 */
export async function loadServerTrustDecision({
  apiKeyId,
  ipAddress,
  userId,
  requireServerDecision,
}: {
  apiKeyId?: string | null;
  ipAddress?: string | null;
  userId?: string | null;
  requireServerDecision?: boolean;
}): Promise<ServerTrustDecision | null> {
  const supabase = await getSupabaseAdmin();
  if (!supabase) {
    if (requireServerDecision) throw new Error('Abuse reputation unavailable');
    return null;
  }

  try {
    const { data, error } = await supabase.rpc(
      'get_rate_limit_trust_decision',
      {
        p_api_key_id: apiKeyId ?? undefined,
        p_ip_address: normalizeIpAddress(ipAddress) ?? undefined,
        p_user_id: userId ?? undefined,
      }
    );

    if (requireServerDecision) {
      const row =
        Array.isArray(data) && data.length === 1 ? data[0] : undefined;
      if (
        error ||
        !row ||
        !ABUSE_RISK_TIERS.includes(row.tier) ||
        !['default', 'override', 'reputation'].includes(row.decision_source) ||
        !RATE_LIMIT_MODES.includes(row.limit_mode) ||
        (row.subject_key !== null && typeof row.subject_key !== 'string') ||
        !['number', 'string'].includes(typeof row.trust_multiplier) ||
        !Number.isFinite(Number(row.trust_multiplier)) ||
        Number(row.trust_multiplier) <= 0
      )
        throw new Error('Invalid authoritative abuse reputation');
      return normalizeTrustDecisionRow(
        row.limit_mode === 'blocked' ? { ...row, tier: 'restricted' } : row
      );
    }
    if (error) return null;

    return normalizeTrustDecisionRow(
      Array.isArray(data) ? (data[0] as TrustDecisionRow | undefined) : null
    );
  } catch (error) {
    if (requireServerDecision) throw error;
    return null;
  }
}

/**
 * The authoritative reputation row for one client IP, independent of the
 * request's user agent. Throws when no well-formed row is available.
 */
export async function loadAuthoritativeTrustDecision(ipAddress: string) {
  return loadServerTrustDecision({ ipAddress, requireServerDecision: true });
}
