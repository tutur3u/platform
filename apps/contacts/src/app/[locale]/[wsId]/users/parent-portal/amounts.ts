/**
 * Groups the digits of decimal text from the server. The text goes to Intl as
 * it is, so no digit is rounded or lost.
 */
export function groupDigits(amount: string, locale: string) {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 20 }).format(
    amount as `${number}`
  );
}

const PLACES = 6;

/** Decimal text as a whole number of millionths, so sums stay exact. */
function millionths(value: string) {
  const [whole = '0', fraction = ''] = value.replace('-', '').split('.');
  const size = BigInt(whole + fraction.slice(0, PLACES).padEnd(PLACES, '0'));
  return value.startsWith('-') ? -size : size;
}

export function addAmounts(...values: string[]) {
  const sum = values.reduce((all, value) => all + millionths(value), BigInt(0));
  const digits = `${sum < 0 ? -sum : sum}`.padStart(PLACES + 1, '0');
  const fraction = digits.slice(-PLACES).replace(/0+$/, '');
  return `${sum < 0 ? '-' : ''}${digits.slice(0, -PLACES)}${fraction && `.${fraction}`}`;
}

export const negate = (value: string) =>
  value.startsWith('-') ? value.slice(1) : `-${value}`;

export const isZero = (value: string) => millionths(value) === BigInt(0);

export function invoiceStatus(amount: string, paidAmount: string) {
  const paid = millionths(paidAmount);
  if (paid >= millionths(amount)) return 'paid';
  return paid > 0 ? 'partial' : 'unpaid';
}

/**
 * Money as the parent app shows it, so a receipt reads the same for staff and
 * family. An amount the currency would round is shown exactly instead.
 */
export function formatMoney(amount: string, currency: string, locale: string) {
  const exact = `${amount} ${currency}`.trim();
  if (amount.length > 15) return exact;
  try {
    const format = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
    });
    const fraction = amount.split('.')[1]?.length ?? 0;
    const shown = format.resolvedOptions().maximumFractionDigits ?? 0;
    return fraction > shown ? exact : format.format(Number(amount));
  } catch {
    return exact;
  }
}
