/** The SQL function rejects any single grant above this amount. */
export const AI_CREDIT_GRANT_HARD_CEILING = 1_000_000;
export const DEFAULT_AI_CREDIT_GRANT_MAX_AMOUNT = 100_000;
export const DEFAULT_AI_CREDIT_GRANT_CONFIRM_AMOUNT = 10_000;

export interface AiCreditGrantLimits {
  /** Largest amount one grant may add. */
  maxAmount: number;
  /** Grants above this amount need an explicit large-amount confirmation. */
  confirmAmount: number;
}

type Env = Record<string, string | undefined>;

/** Plain decimal with at most 4 fractional digits, as numeric(14,4) stores it. */
const CANONICAL_AMOUNT = /^(?:0|[1-9]\d{0,6})(?:\.\d{1,4})?$/;

/**
 * The exact decimal string sent to the database, or null when the amount is
 * not positive or needs more than 4 decimal places. Finer amounts are
 * refused rather than rounded so the checked, written and replayed values
 * are the same.
 */
export function toCanonicalCreditAmount(value: number | string) {
  const text = typeof value === 'number' ? String(value) : value.trim();
  if (!CANONICAL_AMOUNT.test(text)) return null;
  return Number(text) > 0 ? text : null;
}

/** False for a missing, non-finite or non-positive cap: grants fail closed. */
export function isUsableGrantLimits(limits: AiCreditGrantLimits) {
  return (
    Number.isFinite(limits.maxAmount) &&
    limits.maxAmount > 0 &&
    limits.maxAmount <= AI_CREDIT_GRANT_HARD_CEILING &&
    Number.isFinite(limits.confirmAmount) &&
    limits.confirmAmount > 0 &&
    limits.confirmAmount <= limits.maxAmount
  );
}

/**
 * Only an unset variable uses the default. Any set value, including an empty
 * or blank one, must be a valid amount or it is NaN.
 */
function readAmount(value: string | undefined, fallback: number) {
  if (value === undefined) return fallback;
  const canonical = toCanonicalCreditAmount(value);
  return canonical === null ? Number.NaN : Number(canonical);
}

/**
 * Reads ADMIN_AI_CREDIT_GRANT_MAX_AMOUNT and
 * ADMIN_AI_CREDIT_GRANT_CONFIRM_AMOUNT. Unset (undefined) values use the
 * defaults; a default confirmation threshold above the cap is lowered to the
 * cap. Any set value that is invalid, including an empty or blank one (not a
 * positive amount with at most 4 decimal
 * places, a cap above the SQL ceiling, or a threshold above the cap) yields
 * unusable limits, so every grant fails closed until it is corrected.
 */
export function getAiCreditGrantLimits(env: Env = process.env) {
  const maxAmount = readAmount(
    env.ADMIN_AI_CREDIT_GRANT_MAX_AMOUNT,
    DEFAULT_AI_CREDIT_GRANT_MAX_AMOUNT
  );
  const confirmSet = env.ADMIN_AI_CREDIT_GRANT_CONFIRM_AMOUNT !== undefined;
  const confirmRaw = readAmount(
    env.ADMIN_AI_CREDIT_GRANT_CONFIRM_AMOUNT,
    DEFAULT_AI_CREDIT_GRANT_CONFIRM_AMOUNT
  );
  const confirmAmount = confirmSet
    ? confirmRaw
    : Math.min(confirmRaw, maxAmount);
  return {
    maxAmount:
      maxAmount > AI_CREDIT_GRANT_HARD_CEILING ? Number.NaN : maxAmount,
    confirmAmount,
  } satisfies AiCreditGrantLimits;
}
