'use client';

import { invoiceRoundingChoices } from '@tuturuuu/utils/finance/invoice-rounding';
import { useEffect, useState } from 'react';

/**
 * The checkout's round-up and round-down choice. It is dropped when the total
 * or the wallet's currency changes, and never applies where the server would
 * refuse it. Pass the currency of the chosen wallet, not a fallback.
 */
export function useInvoiceRounding(
  totalBeforeRounding: number,
  walletCurrency: string | null | undefined
) {
  const [choice, setChoice] = useState<'down' | 'up' | null>(null);

  useEffect(() => {
    setChoice(null);
  }, [totalBeforeRounding, walletCurrency]);

  const choices = invoiceRoundingChoices(totalBeforeRounding, walletCurrency);
  const canRound = choices !== null && choices.up !== choices.down;

  return {
    canRound,
    roundedTotal: (choice && choices?.[choice]) ?? totalBeforeRounding,
    roundUp: () => setChoice('up'),
    roundDown: () => setChoice('down'),
    resetRounding: () => setChoice(null),
  };
}
