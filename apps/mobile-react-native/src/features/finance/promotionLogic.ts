import type { Locale } from '../../l10n';
import {
  parseAmountInputToMinor,
  toAmountInputText,
} from '../../logic/finance/amountExpression';
import {
  currencyFractionDigits,
  decimalStringToRational,
  formatMoney,
  MASKED_AMOUNT,
  minorToTrimmedDecimalString,
  moneyAccessibilityLabel,
} from '../../logic/finance/decimal';
import { normalizeRateInput, resolveErrorMessage } from './financeHelpers';
import type {
  FinancePromotionRecord,
  PromotionApiPayload,
  PromotionSavePayload,
} from './promotionTypes';

export const PROMOTION_NAME_MAX_LENGTH = 255;
export const PROMOTION_CODE_MAX_LENGTH = 255;
export const PROMOTION_DESCRIPTION_MAX_LENGTH = 500;

function separatorsForLocale(locale: Locale): {
  readonly decimal: string;
  readonly grouping: string;
} {
  return locale === 'vi'
    ? { decimal: ',', grouping: '.' }
    : { decimal: '.', grouping: ',' };
}

function canonicalizeUnsignedDecimal(canonical: string): string {
  const [rawInt = '0', rawFrac = ''] = canonical.split('.');
  const cleanInt = rawInt.replace(/^0+(?=\d)/, '') || '0';
  const cleanFrac = rawFrac.replace(/0+$/, '');
  return cleanFrac.length > 0 ? `${cleanInt}.${cleanFrac}` : cleanInt;
}

/**
 * Parses a promotion discount value through the shared amount expression reader.
 * - Percentage (`useRatio === true`): accepts 0..100 with arbitrary finite
 *   decimal precision matching the server (`z.coerce.number().min(0)` <= 100).
 * - Fixed amount (`useRatio === false`): accepts >= 0 in `currencyCode` minor
 *   units via `parseAmountInputToMinor` with the user's separators, refusing
 *   ambiguous 1-vs-1,000 inputs and excess currency decimals.
 */
export function parsePromotionValue(
  raw: string,
  useRatio: boolean,
  currencyCode: string,
  locale: Locale
): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || /[+\-*/]/.test(trimmed)) return null;
  const { decimal, grouping } = separatorsForLocale(locale);

  if (useRatio) {
    if (/\s/.test(trimmed)) return null;
    // Percentages end at 100, so grouping is disabled and both `.` and `,` are decimal.
    const normalized = normalizeRateInput(trimmed);
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) return null;
    const canonical = normalized.startsWith('.')
      ? `0${normalized}`
      : normalized.endsWith('.')
        ? normalized.slice(0, -1)
        : normalized;
    const rational = decimalStringToRational(canonical);
    if (
      rational === null ||
      rational.num < 0n ||
      rational.num > 100n * rational.den
    ) {
      return null;
    }
    if (!Number.isFinite(Number(canonical))) return null;
    return canonicalizeUnsignedDecimal(canonical);
  }

  const minor = parseAmountInputToMinor(
    trimmed,
    currencyCode,
    decimal,
    grouping
  );
  if (minor === null || minor < 0n) return null;
  return minorToTrimmedDecimalString(
    minor,
    currencyFractionDigits(currencyCode)
  );
}

/** Extracts the exact JSON wire body accepted by the promotions create/update routes (no `id`). */
export function toPromotionApiBody(
  payload: PromotionSavePayload
): PromotionApiPayload {
  return {
    name: payload.name,
    code: payload.code,
    ...(payload.description !== undefined
      ? { description: payload.description }
      : {}),
    value: payload.value,
    unit: payload.unit,
    max_uses: payload.max_uses,
  };
}

/**
 * Parses promotion usage limit. Blank means unlimited (`{ value: null, valid: true }`).
 * Non-blank must be a positive whole integer (`> 0`).
 */
export function parsePromotionMaxUses(raw: string): {
  readonly value: number | null;
  readonly valid: boolean;
} {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return { value: null, valid: true };
  if (!/^\d+$/.test(trimmed)) return { value: null, valid: false };
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    return { value: null, valid: false };
  }
  return { value: parsed, valid: true };
}

export function isPromotionUsedUp(promotion: FinancePromotionRecord): boolean {
  return (
    promotion.maxUses !== null && promotion.currentUses >= promotion.maxUses
  );
}

export function promotionUsageRatio(promotion: FinancePromotionRecord): number {
  if (promotion.maxUses === null || promotion.maxUses <= 0) return 0;
  const ratio = promotion.currentUses / promotion.maxUses;
  if (ratio < 0) return 0;
  if (ratio > 1) return 1;
  return ratio;
}

/** Returns the canonical `.` decimal string for a stored promotion without trailing `.0`. */
export function formatPromotionCanonicalValue(
  promotion: FinancePromotionRecord,
  currencyCode: string
): string {
  const trimmed = promotion.value.trim();
  const rational = decimalStringToRational(trimmed);
  if (rational === null) return trimmed;
  if (promotion.useRatio) {
    return canonicalizeUnsignedDecimal(trimmed);
  }
  const digits = currencyFractionDigits(currencyCode);
  let factor = 1n;
  for (let i = 0; i < digits; i += 1) factor *= 10n;
  if ((rational.num * factor) % rational.den === 0n) {
    return minorToTrimmedDecimalString(
      (rational.num * factor) / rational.den,
      digits
    );
  }
  return trimmed;
}

/** Formats a stored promotion amount for an input field using the person's decimal separator. */
export function formatPromotionDraftValue(
  promotion: FinancePromotionRecord,
  currencyCode: string,
  locale: Locale = 'en'
): string {
  const canonical = formatPromotionCanonicalValue(promotion, currencyCode);
  const { decimal } = separatorsForLocale(locale);
  // Rates accept a decimal separator without grouping, including three-place percentages.
  return promotion.useRatio
    ? canonical.replace('.', decimal)
    : toAmountInputText(canonical, decimal);
}

/**
 * Formats a promotion's discount label and screen-reader accessibility label.
 * Percentages stay visible (`"10%"`); fixed currency amounts respect
 * `showAmounts` (masked visually and `"Hidden amount"` in accessibility label).
 */
export function formatPromotionDiscount(
  promotion: FinancePromotionRecord,
  currencyCode: string,
  options: {
    readonly showAmounts: boolean;
    readonly hiddenLabel: string;
    readonly unreadableLabel: string;
  }
): { readonly text: string; readonly accessibilityLabel: string } {
  if (promotion.useRatio) {
    const clean = formatPromotionCanonicalValue(promotion, currencyCode);
    const label = `${clean}%`;
    return { text: label, accessibilityLabel: label };
  }
  const formatted = formatMoney(promotion.value, currencyCode, {
    showAmounts: options.showAmounts,
  });
  return {
    text: options.showAmounts ? formatted : MASKED_AMOUNT,
    accessibilityLabel: moneyAccessibilityLabel(formatted, {
      showAmounts: options.showAmounts,
      hiddenLabel: options.hiddenLabel,
      unreadableLabel: options.unreadableLabel,
    }),
  };
}

/**
 * Resolves a promotion save/delete error matching Flutter `FinancePromotionsPage`:
 * HTTP 400/409 surfaces the server's message; other errors use `describeError`
 * or fall back to `commonSomethingWentWrong`.
 */
export function resolvePromotionErrorMessage(
  error: unknown,
  describeError: ((error: unknown) => string | null | undefined) | undefined,
  fallback: string
): string {
  if (typeof error === 'object' && error !== null) {
    const rec = error as {
      statusCode?: unknown;
      status?: unknown;
      message?: unknown;
    };
    const status = rec.statusCode ?? rec.status;
    if (
      (status === 400 || status === 409) &&
      typeof rec.message === 'string' &&
      rec.message.trim().length > 0
    ) {
      return rec.message.trim();
    }
  }
  return resolveErrorMessage(error, describeError, fallback);
}
