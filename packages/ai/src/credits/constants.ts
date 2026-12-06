/** 1 credit = this many USD */
export const CREDIT_UNIT_USD = 0.0001;

/** AI feature slugs used throughout the credit system */
export const AI_FEATURES = [
  'chat',
  'generate',
  'task_journal',
  'email_draft',
  'image_generation',
  'embeddings',
  'voice_live',
  'cite_fix_ref',
  'cite_convert_style',
  'cite_suggest_sources',
  'cite_claim_check',
] as const;

export type AiFeature = (typeof AI_FEATURES)[number];

/** Error codes returned by credit checks */
export const CREDIT_ERROR_CODES = {
  CREDITS_EXHAUSTED: 'CREDITS_EXHAUSTED',
  MODEL_NOT_ALLOWED: 'MODEL_NOT_ALLOWED',
  MODEL_DISABLED: 'MODEL_DISABLED',
  MODEL_PRICING_UNAVAILABLE: 'MODEL_PRICING_UNAVAILABLE',
  FEATURE_NOT_ALLOWED: 'FEATURE_NOT_ALLOWED',
  DAILY_LIMIT_REACHED: 'DAILY_LIMIT_REACHED',
  NO_ALLOCATION: 'NO_ALLOCATION',
  NO_BALANCE: 'NO_BALANCE',
  CREDIT_CHECK_FAILED: 'CREDIT_CHECK_FAILED',
} as const;

export type CreditErrorCode =
  (typeof CREDIT_ERROR_CODES)[keyof typeof CREDIT_ERROR_CODES];

/** Technical ceiling, separate from the purchased credit allowance. */
export const AI_REQUEST_MAX_OUTPUT_TOKENS = 65_536;

/** Known uppercase workspace credit tiers; any other value fails closed to FREE. */
export const KNOWN_CREDIT_TIERS = [
  'FREE',
  'PLUS',
  'PRO',
  'MAX',
  'ULTRA',
  'ENTERPRISE',
] as const;

export type KnownCreditTier = (typeof KNOWN_CREDIT_TIERS)[number];

const KNOWN_CREDIT_TIER_SET: ReadonlySet<string> = new Set(KNOWN_CREDIT_TIERS);

export function normalizeCreditTier(tier: unknown): KnownCreditTier {
  return typeof tier === 'string' && KNOWN_CREDIT_TIER_SET.has(tier)
    ? (tier as KnownCreditTier)
    : 'FREE';
}
