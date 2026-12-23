'use client';

import { Input } from '@tuturuuu/ui/input';
import { cn } from '@tuturuuu/utils/format';
import { type ComponentProps, useLayoutEffect, useRef, useState } from 'react';
import {
  caretAfterDigits,
  readAmount,
  regroupAmount,
  tidyAmount,
} from './amount-text';
import { useInstrumentFormat } from './use-instrument-format';

/**
 * A box for an amount without cents. It hands over the text as written, so a
 * form decides with `readAmount` and no amount is changed on the way. The line
 * below names the amount that is read, or why there is none.
 */
export function AmountInput({
  currency,
  emptyNote,
  id,
  note,
  onChange,
  problem,
  value,
  ...props
}: Omit<ComponentProps<typeof Input>, 'onChange' | 'type' | 'value'> & {
  currency: string;
  /** What an empty box means. */
  emptyNote?: string;
  id: string;
  /** Said after an accepted amount. */
  note?: string;
  onChange: (text: string) => void;
  /** Why the form refuses an amount that can be read. */
  problem?: string;
  value: string;
}) {
  const { amountInWords, locale, t, typedMoney } = useInstrumentFormat();
  const box = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);
  const isReplaced = useRef(false);
  const [, redraw] = useState(0);
  const reading = readAmount(value, locale);
  const refusal = reading.problem ? t(`amounts.${reading.problem}`) : problem;

  useLayoutEffect(() => {
    if (caret.current === null) return;
    box.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  });

  function handleChange(next: string, at: number) {
    // A pasted text is new. It must not pass for digits typed into the old one.
    const grouped = isReplaced.current
      ? null
      : regroupAmount(value, next, locale);
    isReplaced.current = false;
    if (grouped !== null) {
      const digits = next.slice(0, at).replace(/\D/gu, '').length;
      caret.current = caretAfterDigits(grouped, digits);
      redraw((count) => count + 1);
    }
    onChange(grouped ?? next);
  }

  function line() {
    if (refusal) return refusal;
    if (reading.amount === null) return emptyNote;
    const words = amountInWords(reading.amount);
    const amount = typedMoney(reading.amount, currency);
    const entered = words
      ? t('amounts.entered_words', { amount, words })
      : t('amounts.entered', { amount });
    return note ? `${entered} ${note}` : entered;
  }

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <Input
          {...props}
          ref={box}
          id={id}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={value}
          onPaste={() => {
            isReplaced.current = true;
          }}
          onDrop={() => {
            isReplaced.current = true;
          }}
          onChange={(e) =>
            handleChange(
              e.target.value,
              e.target.selectionStart ?? e.target.value.length
            )
          }
          onBlur={() => {
            isReplaced.current = false;
            const tidy = tidyAmount(value, locale);
            if (tidy !== value) onChange(tidy);
          }}
          aria-describedby={`${id}-line`}
          aria-invalid={Boolean(refusal) || undefined}
        />
        <span aria-hidden className="text-muted-foreground text-sm">
          {currency}
        </span>
      </div>
      <p
        id={`${id}-line`}
        role="status"
        className={cn(
          'text-xs',
          refusal ? 'text-destructive' : 'text-muted-foreground'
        )}
      >
        {line()}
      </p>
    </div>
  );
}
