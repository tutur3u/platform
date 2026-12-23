import type { Language } from '../l10n/strings';

const locales: Record<Language, string> = { en: 'en-US', vi: 'vi-VN' };

export const formatDate = (value: Date, language: Language): string =>
  new Intl.DateTimeFormat(locales[language], {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(value);

/** Keeps the supplied decimal if currency rounding would hide precision. */
export function formatMoney(
  amount: string,
  currency: string,
  language: Language
): string {
  const exact = `${amount} ${currency}`;
  if (amount.length > 15) return exact;
  try {
    const format = new Intl.NumberFormat(locales[language], {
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
