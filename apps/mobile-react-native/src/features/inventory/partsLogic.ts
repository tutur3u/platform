import type { Locale, Messages } from '../../l10n';
import {
  isAmbiguousAmount,
  normalizeAmountInput,
} from '../../logic/finance/amountExpression';
import { asNullableDecimalString } from '../../logic/shared/json';
import {
  currencyFractionDigits,
  decimalStringToRational,
  formatMinorMoney,
  makeRational,
  MASKED_AMOUNT,
  minorToTrimmedDecimalString,
  moneyAccessibilityLabel,
  parseDecimalToMinorRounded,
  rationalToMinorRounded,
  UNREADABLE_AMOUNT,
  type Rational,
} from '../../logic/shared/money';
import { parseHttpUrl } from '../../logic/shared/url';
import { matchesSearchQuery } from '../../ui';
import { formatInventoryNumber } from './formatters';
import type {
  FormattedExactMoney,
  InventoryCurrencyTotal,
  InventorySaleDetail,
  InventorySaleLine,
  InventorySaleSummary,
  InventorySalesPeriodOption,
  InventorySalesTotalsResult,
  InventoryScanFrameDecision,
  InventoryScanFrameState,
} from './partsTypes';
import {
  INVENTORY_SCAN_MAX_SEARCH_LENGTH,
  type InventoryScanResult,
} from './types';

const ISO_CURRENCY_RE = /^[A-Z]{3}$/;
const NORMALIZED_DECIMAL_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const URI_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const LOCALE_SEGMENTS = new Set(['en', 'vi', 'es']);
const DEFAULT_SCAN_HOSTS = ['tuturuuu.com', 'www.tuturuuu.com'] as const;

export function normalizeIsoCurrency(
  code: string | null | undefined
): string | null {
  if (!code) return null;
  const normalized = code.trim().toUpperCase();
  return ISO_CURRENCY_RE.test(normalized) ? normalized : null;
}

export function currenciesMatch(
  left: string | null | undefined,
  right: string | null | undefined
): boolean {
  const a = normalizeIsoCurrency(left);
  const b = normalizeIsoCurrency(right);
  return a !== null && a === b;
}

/**
 * Parses a canonical decimal value returned by the server independently of the
 * active UI locale (always dot decimal, never locale-grouped).
 */
export function parseServerDecimalRational(
  raw: string | number | null | undefined
): Rational | null {
  const decimal = asNullableDecimalString(raw);
  return decimal === null ? null : decimalStringToRational(decimal);
}

/**
 * Only finished invoice sales (`source === 'finance_invoice'`) open sale detail
 * and support edit/delete.
 */
export function isFinishedInventorySale(
  sale: Pick<InventorySaleSummary, 'source'> | null | undefined
): boolean {
  return sale?.source === 'finance_invoice';
}

/**
 * Parses a person-typed inventory quantity through the shared amountExpression
 * reader (`normalizeAmountInput` + `isAmbiguousAmount`). Ambiguous inputs that
 * could mean a thousandth of themselves are refused instead of guessed.
 */
export function parseInventoryQuantity(
  raw: string | number | null | undefined,
  locale: Locale = 'en'
): Rational | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    return parseServerDecimalRational(raw);
  }

  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;

  const decimalSeparator = locale === 'vi' ? ',' : '.';
  const groupingSeparator = locale === 'vi' ? '.' : ',';
  const normalized = normalizeAmountInput(
    trimmed,
    decimalSeparator,
    groupingSeparator
  );
  if (!NORMALIZED_DECIMAL_RE.test(normalized)) return null;
  if (isAmbiguousAmount(normalized, 2)) return null;

  const canonical = normalized.startsWith('.')
    ? `0${normalized}`
    : normalized.startsWith('+.')
      ? `+0${normalized.slice(1)}`
      : normalized.startsWith('-.')
        ? `-0${normalized.slice(1)}`
        : normalized.endsWith('.')
          ? normalized.slice(0, -1)
          : normalized;

  return decimalStringToRational(canonical);
}

/**
 * Formats a server-stored inventory quantity (plain decimal, independent of
 * locale) for display in the active language without floating-point drift.
 */
export function formatInventoryQuantity(
  quantity: string | number | null | undefined,
  locale: Locale = 'en'
): string {
  const rational = parseServerDecimalRational(quantity);
  if (rational === null) return UNREADABLE_AMOUNT;

  if (rational.den === 1n) {
    const asNumber = Number(rational.num);
    if (Number.isSafeInteger(asNumber)) {
      return formatInventoryNumber(asNumber, locale);
    }
    return rational.num.toString();
  }

  const scaled = rationalToMinorRounded(rational, 4);
  const trimmed = minorToTrimmedDecimalString(scaled, 4);
  const dot = trimmed.indexOf('.');
  if (dot === -1) {
    const asNumber = Number(trimmed);
    return Number.isSafeInteger(asNumber)
      ? formatInventoryNumber(asNumber, locale)
      : trimmed;
  }
  const intPart = trimmed.slice(0, dot);
  const fracPart = trimmed.slice(dot + 1);
  const intNum = Number(intPart);
  const formattedInt = Number.isSafeInteger(intNum)
    ? formatInventoryNumber(intNum, locale)
    : intPart;
  const decSep = locale === 'vi' ? ',' : '.';
  return `${formattedInt}${decSep}${fracPart}`;
}

/**
 * Computes exact BigInt minor-unit totals grouped by explicit 3-letter ISO
 * currency. Deduplicates sales by id, excludes pending offline drafts and
 * unknown currencies, and never mixes currencies.
 */
export function computeSalesTotalsByCurrency(
  sales: readonly InventorySaleSummary[],
  isPending?: (saleId: string) => boolean
): InventorySalesTotalsResult {
  const totals = new Map<string, bigint>();
  const seen = new Set<string>();
  let unknownCurrencyCount = 0;
  let unreadableAmountCount = 0;

  for (const sale of sales) {
    if (seen.has(sale.id)) continue;
    seen.add(sale.id);
    if (sale.pendingCreate || isPending?.(sale.id)) continue;

    const currency = normalizeIsoCurrency(sale.currency);
    if (currency === null) {
      unknownCurrencyCount += 1;
      continue;
    }

    const decimal = asNullableDecimalString(sale.paidAmount);
    if (decimal === null) {
      unreadableAmountCount += 1;
      continue;
    }

    const minor = parseDecimalToMinorRounded(
      decimal,
      currencyFractionDigits(currency)
    );
    if (minor === null) {
      unreadableAmountCount += 1;
      continue;
    }

    totals.set(currency, (totals.get(currency) ?? 0n) + minor);
  }

  const byCurrency: InventoryCurrencyTotal[] = [];
  for (const [currency, totalMinor] of totals.entries()) {
    byCurrency.push({ currency, totalMinor });
  }

  return {
    byCurrency,
    unknownCurrencyCount,
    unreadableAmountCount,
    sampleCount: sales.length,
  };
}

/**
 * Computes exact BigInt minor units for one sale line (`price * quantity`)
 * using locale-independent server plain decimals and exact Rational math.
 * Refuses mismatched line/sale currencies or unreadable numbers.
 */
export function computeSaleLineTotalMinor(
  line: InventorySaleLine,
  saleCurrency: string | null | undefined
): bigint | null {
  const currency = normalizeIsoCurrency(saleCurrency);
  if (currency === null) return null;
  if (line.currency && !currenciesMatch(line.currency, currency)) {
    return null;
  }

  const priceRational = parseServerDecimalRational(line.price);
  if (priceRational === null || priceRational.num < 0n) return null;

  const qtyRational = parseServerDecimalRational(line.quantity);
  if (qtyRational === null || qtyRational.num <= 0n) return null;

  const product = makeRational(
    priceRational.num * qtyRational.num,
    priceRational.den * qtyRational.den
  );
  if (product === null) return null;

  return rationalToMinorRounded(product, currencyFractionDigits(currency));
}

export interface FormatExactMoneyOptions {
  readonly locale?: Locale;
  readonly showAmounts?: boolean;
  readonly hiddenLabel: string;
  readonly unreadableLabel: string;
  readonly unknownCurrencyLabel?: string;
}

/**
 * Formats an exact money amount (`bigint` minor units, decimal string, or finite
 * number) with matching accessibility label so hidden amounts stay hidden from
 * screen readers as well as visually.
 */
export function formatExactMoney(
  amount: string | number | bigint | null | undefined,
  currencyCode: string | null | undefined,
  options: FormatExactMoneyOptions
): FormattedExactMoney {
  const {
    locale = 'en',
    showAmounts = true,
    hiddenLabel,
    unreadableLabel,
    unknownCurrencyLabel,
  } = options;

  if (!showAmounts) {
    return {
      text: MASKED_AMOUNT,
      accessibilityLabel: moneyAccessibilityLabel(MASKED_AMOUNT, {
        showAmounts: false,
        hiddenLabel,
        unreadableLabel,
      }),
    };
  }

  if (amount === null || amount === undefined) {
    return {
      text: UNREADABLE_AMOUNT,
      accessibilityLabel: unreadableLabel,
    };
  }

  const code = normalizeIsoCurrency(currencyCode);
  if (code === null) {
    if (typeof amount === 'bigint') {
      return {
        text: UNREADABLE_AMOUNT,
        accessibilityLabel: unreadableLabel,
      };
    }
    const formattedQty = formatInventoryQuantity(amount, locale);
    if (formattedQty === UNREADABLE_AMOUNT) {
      return {
        text: UNREADABLE_AMOUNT,
        accessibilityLabel: unreadableLabel,
      };
    }
    if (unknownCurrencyLabel) {
      return {
        text: `${formattedQty} (${unknownCurrencyLabel})`,
        accessibilityLabel: `${formattedQty}, ${unknownCurrencyLabel}`,
      };
    }
    return {
      text: UNREADABLE_AMOUNT,
      accessibilityLabel: unreadableLabel,
    };
  }

  let minor: bigint | null;
  if (typeof amount === 'bigint') {
    minor = amount;
  } else {
    const decimal = asNullableDecimalString(amount);
    minor =
      decimal === null
        ? null
        : parseDecimalToMinorRounded(decimal, currencyFractionDigits(code));
  }

  if (minor === null) {
    return {
      text: UNREADABLE_AMOUNT,
      accessibilityLabel: unreadableLabel,
    };
  }

  const formatted = formatMinorMoney(minor, code, { showAmounts: true });
  return {
    text: formatted,
    accessibilityLabel: moneyAccessibilityLabel(formatted, {
      showAmounts: true,
      hiddenLabel,
      unreadableLabel,
    }),
  };
}

/** Client-filters loaded sales across notice, customer, creator, wallet, and owners. */
export function filterInventorySales(
  sales: readonly InventorySaleSummary[],
  query: string
): readonly InventorySaleSummary[] {
  const trimmed = query.trim();
  if (trimmed.length === 0) return sales;
  return sales.filter((sale) =>
    matchesSearchQuery(
      [
        sale.notice,
        sale.customerName,
        sale.creatorName,
        sale.walletName,
        ...sale.owners,
      ],
      trimmed
    )
  );
}

/**
 * Mirrors Flutter `inventory_checkout_pricing.dart`: scheduled sale history is
 * read-only and recorded prices are preserved.
 */
export function isScheduledSaleReadOnly(
  sale: InventorySaleDetail,
  periods?: readonly InventorySalesPeriodOption[],
  periodsAvailable = true
): boolean {
  if (!sale.period) return false;
  if (sale.period.pricingMode === 'scheduled') return true;
  if (!periodsAvailable) return true;
  if (!periods) return false;
  const match = periods.find((period) => period.id === sale.period?.id);
  return match === undefined || match.pricingMode === 'scheduled';
}

/** Maps sale mutation refusals (401/403/404/409/currency refusal) to localized text. */
export function describeSaleMutationError(
  error: unknown,
  messages: Messages
): string {
  if (typeof error === 'object' && error !== null) {
    const record = error as Record<string, unknown>;
    if (record.code === 'INVOICE_CURRENCY_CHANGE_NOT_ALLOWED') {
      return messages.financeInvoiceCurrencyRefused;
    }
    const status =
      typeof record.statusCode === 'number'
        ? record.statusCode
        : typeof record.status === 'number'
          ? record.status
          : null;
    if (status === 401 || status === 403) {
      return messages.screenNoPermissionDescription;
    }
    if (status === 404) {
      return messages.inventorySaleNotFound;
    }
  }
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim();
  }
  return messages.commonSomethingWentWrong;
}

function extractPathSegments(href: string): readonly string[] | null {
  const schemeSep = href.indexOf('://');
  if (schemeSep === -1) return null;
  const afterScheme = href.slice(schemeSep + 3);
  const pathStart = afterScheme.indexOf('/');
  if (pathStart === -1) return null;
  const rest = afterScheme.slice(pathStart);
  const cutIndex = rest.search(/[?#]/);
  const rawPath = cutIndex === -1 ? rest : rest.slice(0, cutIndex);
  if (
    rawPath.includes('%2f') ||
    rawPath.includes('%2F') ||
    rawPath.includes('..')
  ) {
    return null;
  }
  const segments = rawPath
    .split('/')
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
  return segments;
}

/**
 * Resolves a scanned or typed inventory code as plain text (never opened as a
 * URL). Supports Tuturuuu HTTPS product links with optional locale and workspace
 * segments (`/[locale]/[wsSlug]/inventory/products/<uuid>` or `/inventory/products/<uuid>`),
 * rejects all other URI schemes (`http:`, `otpauth:`, `WIFI:`, `javascript:`, etc.),
 * and caps plain search codes at 500 characters.
 */
export function resolveInventoryScanCode(
  raw: string | null | undefined,
  allowedHosts: readonly string[] = DEFAULT_SCAN_HOSTS
): InventoryScanResult | null {
  const value = raw?.trim() ?? '';
  if (value.length === 0) return null;

  if (URI_SCHEME_RE.test(value)) {
    const parsed = parseHttpUrl(value);
    if (parsed === null || parsed.scheme !== 'https') {
      return { kind: 'unsupported' };
    }
    const normalizedHosts = allowedHosts.map((host) => host.toLowerCase());
    if (!normalizedHosts.includes(parsed.host.toLowerCase())) {
      return { kind: 'unsupported' };
    }
    const segments = extractPathSegments(parsed.href);
    if (segments === null || segments.length < 3) {
      return { kind: 'unsupported' };
    }

    const withoutLocale =
      segments.length >= 4 &&
      LOCALE_SEGMENTS.has((segments[0] ?? '').toLowerCase())
        ? segments.slice(1)
        : segments;

    let productId: string | null = null;
    if (
      withoutLocale.length === 3 &&
      withoutLocale[0] === 'inventory' &&
      withoutLocale[1] === 'products'
    ) {
      productId = withoutLocale[2] ?? null;
    } else if (
      withoutLocale.length === 4 &&
      withoutLocale[1] === 'inventory' &&
      withoutLocale[2] === 'products'
    ) {
      productId = withoutLocale[3] ?? null;
    }

    if (productId && UUID_RE.test(productId)) {
      return { kind: 'product', productId: productId.toLowerCase() };
    }
    return { kind: 'unsupported' };
  }

  if (value.length > INVENTORY_SCAN_MAX_SEARCH_LENGTH) {
    return { kind: 'unsupported' };
  }
  return { kind: 'search', query: value };
}

/**
 * Frame-level deduplication: the same code read repeatedly in consecutive camera
 * frames counts once until the frame becomes empty (the code leaves the picture).
 */
export function processScanFrame(
  state: InventoryScanFrameState,
  rawCode: string | null | undefined
): InventoryScanFrameDecision {
  const code = rawCode?.trim() ?? '';
  if (code.length === 0) {
    return {
      accepted: false,
      code: null,
      nextState: { activeCode: null },
    };
  }
  if (state.activeCode === code) {
    return {
      accepted: false,
      code: null,
      nextState: state,
    };
  }
  return {
    accepted: true,
    code,
    nextState: { activeCode: code },
  };
}
