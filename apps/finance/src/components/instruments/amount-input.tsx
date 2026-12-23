'use client';

import {
  CurrencyInput,
  type CurrencyInputProps,
} from '@tuturuuu/ui/currency-input';
import { useLocale } from 'next-intl';
import { useRef } from 'react';

/**
 * An amount, grouped as in the text around it: 203,000,000 in English and
 * 203.000.000 in Vietnamese. Certificates have no currency with cents, so a
 * box shows no decimals. A form that must refuse them lets them be typed.
 */
export function AmountInput({
  currency,
  maximumFractionDigits = 0,
  onChange,
  ...props
}: Omit<
  CurrencyInputProps,
  'currencySuffix' | 'hideHelpers' | 'locale' | 'onChange'
> & {
  currency: string;
  /** Undefined when the box is empty. */
  onChange: (amount: number | undefined) => void;
}) {
  const locale = useLocale();
  const box = useRef<HTMLInputElement>(null);
  return (
    // The box shows no zero once it is left, so none stays entered either.
    <div onBlur={() => props.value === 0 && onChange(undefined)}>
      <CurrencyInput
        {...props}
        ref={box}
        currencySuffix={currency}
        hideHelpers
        locale={locale}
        maximumFractionDigits={maximumFractionDigits}
        onChange={(amount) => {
          const typed = box.current?.value.trim() ?? '';
          // The box drops a pasted minus sign. Its amount must not count.
          const accepted = /[-−]/u.test(typed) ? 0 : amount;
          onChange(typed ? accepted : undefined);
        }}
      />
    </div>
  );
}
