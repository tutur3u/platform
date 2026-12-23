'use client';

import { Alert, AlertDescription } from '@tuturuuu/ui/alert';
import { isWholeUnitCurrency } from '@tuturuuu/utils/currencies';
import { useTranslations } from 'next-intl';

/** Certificate amounts are whole numbers, so these currencies cannot be used. */
export function hasCents(currency: string | undefined): boolean {
  return currency !== undefined && !isWholeUnitCurrency(currency);
}

/** Says so before anybody fills in a form that cannot be saved. */
export function CentsNotice({ currency }: { currency: string | undefined }) {
  const t = useTranslations('finance-instruments');
  if (!currency || !hasCents(currency)) return null;
  return (
    <Alert>
      <AlertDescription>
        {t('errors.currency_has_cents', { currency })}
      </AlertDescription>
    </Alert>
  );
}

/** The typed amount, or null when saving it would need rounding. */
export function parseWholeAmount(text: string): number | null {
  const amount = /^\d+$/u.test(text.trim()) ? Number(text) : Number.NaN;
  return Number.isSafeInteger(amount) ? amount : null;
}

/** Puts the server's refusal of a currency with cents in the page's language. */
export function useCentsRefusal() {
  const t = useTranslations('finance-instruments');
  return (
    body: { code?: string; currency?: string } | null | undefined
  ): string | null =>
    body?.code === 'currency_has_cents'
      ? t('errors.currency_has_cents', { currency: body.currency ?? '' })
      : null;
}
