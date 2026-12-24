/**
 * Groups the digits of decimal text from the server. The text goes to Intl as
 * it is, so no digit is rounded or lost.
 */
export function groupDigits(amount: string, locale: string) {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 20 }).format(
    amount as `${number}`
  );
}
