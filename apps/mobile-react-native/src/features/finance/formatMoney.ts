export const MASKED_AMOUNT = '••••••';
export const UNICODE_MINUS = '\u2212';
export const UNREADABLE_AMOUNT = '—';

export interface FormatMoneyOptions {
  signed?: boolean;
  approximate?: boolean;
  showAmounts?: boolean;
  /** Optional precomputed fraction digits supplied by finance logic. */
  fractionDigits?: number;
}

export interface MoneyAccessibilityOptions {
  showAmounts: boolean;
  hiddenLabel: string;
  unreadableLabel: string;
}

/**
 * Returns the screen-reader text matching a formatted money string so hidden
 * amounts and unreadable values ("—") are clearly distinguishable from empty.
 */
export function moneyAccessibilityLabel(
  formatted: string,
  options: MoneyAccessibilityOptions
): string {
  if (!options.showAmounts || formatted === MASKED_AMOUNT) {
    return options.hiddenLabel;
  }
  if (formatted === UNREADABLE_AMOUNT) {
    return options.unreadableLabel;
  }
  return formatted;
}

const ZERO_DECIMAL_CURRENCIES = new Set([
  'BIF',
  'CLP',
  'DJF',
  'GNF',
  'ISK',
  'JPY',
  'KMF',
  'KRW',
  'MGA',
  'PYG',
  'RWF',
  'UGX',
  'VND',
  'VUV',
  'XAF',
  'XOF',
  'XPF',
]);
const THREE_DECIMAL_CURRENCIES = new Set([
  'BHD',
  'IQD',
  'JOD',
  'KWD',
  'LYD',
  'OMR',
  'TND',
]);
const fractionDigitsCache = new Map<string, number>();

export function currencySymbol(currencyCode: string): string {
  switch (currencyCode.trim().toUpperCase()) {
    case 'USD':
      return '$';
    case 'VND':
      return '\u20ab';
    case 'EUR':
      return '\u20ac';
    case 'GBP':
      return '\u00a3';
    case 'JPY':
      return '\u00a5';
    default:
      return currencyCode.trim().toUpperCase();
  }
}

export function currencyFractionDigits(currencyCode: string): number {
  const upper = currencyCode.trim().toUpperCase();
  if (upper.length === 0) return 2;
  if (ZERO_DECIMAL_CURRENCIES.has(upper)) return 0;
  if (THREE_DECIMAL_CURRENCIES.has(upper)) return 3;

  const cached = fractionDigitsCache.get(upper);
  if (cached !== undefined) return cached;

  let digits = 2;
  try {
    const resolved = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: upper,
    }).resolvedOptions();
    if (typeof resolved.maximumFractionDigits === 'number') {
      digits = resolved.maximumFractionDigits;
    }
  } catch {
    digits = 2;
  }
  fractionDigitsCache.set(upper, digits);
  return digits;
}

/**
 * Formats an expense total supplied by finance logic as a non-negative
 * magnitude so non-zero expenses render with a leading minus sign (`−`).
 */
export function formatExpenseTotal(
  expenseAmount: string | number | null | undefined,
  currencyCode: string,
  options: FormatMoneyOptions = {}
): string {
  if (expenseAmount === null || expenseAmount === undefined) {
    return formatMoney(expenseAmount, currencyCode, options);
  }
  const normalized =
    typeof expenseAmount === 'number'
      ? expenseAmount > 0
        ? -expenseAmount
        : expenseAmount
      : (() => {
          const trimmed = expenseAmount.trim();
          if (trimmed.length === 0 || trimmed.startsWith('-')) return trimmed;
          const unsigned = trimmed.startsWith('+') ? trimmed.slice(1) : trimmed;
          return `-${unsigned}`;
        })();
  return formatMoney(normalized, currencyCode, { ...options, signed: true });
}

function addOneToDigits(digits: string): string {
  const chars = digits.split('');
  let carry = 1;
  for (let i = chars.length - 1; i >= 0 && carry > 0; i--) {
    const d = Number(chars[i]) + carry;
    if (d === 10) {
      chars[i] = '0';
      carry = 1;
    } else {
      chars[i] = String(d);
      carry = 0;
    }
  }
  return carry > 0 ? `1${chars.join('')}` : chars.join('');
}

function groupIntegerDigits(digits: string, separator: string): string {
  const cleaned = digits.replace(/^0+(?=\d)/, '') || '0';
  let out = '';
  for (let i = 0; i < cleaned.length; i++) {
    const posFromRight = cleaned.length - i;
    if (i > 0 && posFromRight % 3 === 0) out += separator;
    out += cleaned[i];
  }
  return out;
}

function parseExactDecimal(input: string | number): {
  negative: boolean;
  intDigits: string;
  fracDigits: string;
} | null {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) return null;
    if (Object.is(input, -0) || input === 0) {
      return { negative: false, intDigits: '0', fracDigits: '' };
    }
    // Expand exponential notation only when JS number is passed; server strings bypass float entirely.
    const raw = input.toString();
    if (/[eE]/.test(raw)) {
      const negative = raw.startsWith('-');
      const unsigned = negative ? raw.slice(1) : raw;
      const [mantissa = '', expStr = '0'] = unsigned.split(/[eE]/);
      const exp = Number.parseInt(expStr, 10);
      const [mInt = '0', mFrac = ''] = mantissa.split('.');
      const combined = mInt + mFrac;
      const point = mInt.length + exp;
      if (point <= 0) {
        return {
          negative,
          intDigits: '0',
          fracDigits: '0'.repeat(-point) + combined,
        };
      }
      if (point >= combined.length) {
        return {
          negative,
          intDigits: combined + '0'.repeat(point - combined.length),
          fracDigits: '',
        };
      }
      return {
        negative,
        intDigits: combined.slice(0, point),
        fracDigits: combined.slice(point),
      };
    }
    return parseExactDecimal(raw);
  }

  const trimmed = input.trim();
  const match = /^([+-])?(\d+)(?:\.(\d+))?$/.exec(trimmed);
  if (!match) return null;
  const sign = match[1];
  const intDigits = (match[2] ?? '0').replace(/^0+(?=\d)/, '') || '0';
  const fracDigits = match[3] ?? '';
  return {
    negative: sign === '-',
    intDigits,
    fracDigits,
  };
}

/**
 * Formats a server-provided decimal money amount without IEEE-754 floating-point
 * rounding errors. Matches Flutter's `formatFinanceAmount` and `formatCurrency`:
 * - VND uses 0 decimals, `.` grouping, and trailing ` ₫`
 * - JPY uses 0 decimals and leading `¥`
 * - USD/EUR/GBP use 2 decimals and their conventional symbol
 * - Other codes use `CODE ` prefix with 2 (or 3 for dinar/rial) decimals
 * - Negative values prefix Unicode minus `−`; zero never carries `+` or `−`
 */
export function formatMoney(
  amount: string | number | null | undefined,
  currencyCode: string,
  options: FormatMoneyOptions = {}
): string {
  const {
    signed = false,
    approximate = false,
    showAmounts = true,
    fractionDigits,
  } = options;
  if (!showAmounts) return MASKED_AMOUNT;
  if (amount === null || amount === undefined) return MASKED_AMOUNT;

  const parsed = parseExactDecimal(amount);
  if (!parsed) return UNREADABLE_AMOUNT;

  const code = currencyCode.trim().toUpperCase();
  const digits = fractionDigits ?? currencyFractionDigits(code);

  let intDigits = parsed.intDigits;
  let fracDigits = parsed.fracDigits;

  if (fracDigits.length > digits) {
    const roundDigit = Number(fracDigits[digits] ?? '0');
    const keptFrac = fracDigits.slice(0, digits);
    if (roundDigit >= 5) {
      if (digits === 0) {
        intDigits = addOneToDigits(intDigits);
        fracDigits = '';
      } else {
        const incremented = addOneToDigits(intDigits + keptFrac);
        intDigits = incremented.slice(0, incremented.length - digits) || '0';
        fracDigits = incremented.slice(incremented.length - digits);
      }
    } else {
      fracDigits = keptFrac;
    }
  } else if (digits > 0) {
    fracDigits = fracDigits.padEnd(digits, '0');
  } else {
    fracDigits = '';
  }

  const isZero = /^0*$/.test(intDigits) && /^0*$/.test(fracDigits);
  const sign = isZero
    ? ''
    : parsed.negative
      ? UNICODE_MINUS
      : signed
        ? '+'
        : '';
  const approxPrefix = approximate ? '≈ ' : '';

  if (code === 'VND') {
    return `${approxPrefix}${sign}${groupIntegerDigits(intDigits, '.')} \u20ab`;
  }

  const groupedInt = groupIntegerDigits(intDigits, ',');
  const numberPart = digits > 0 ? `${groupedInt}.${fracDigits}` : groupedInt;
  const symbol = currencySymbol(code);
  const needsSpace = symbol === code;
  return `${approxPrefix}${sign}${symbol}${needsSpace ? ' ' : ''}${numberPart}`;
}
