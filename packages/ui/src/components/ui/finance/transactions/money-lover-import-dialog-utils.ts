import { parseMoneyLoverRow } from '@tuturuuu/utils/money-lover-import';
import { FINANCE_HIDDEN_AMOUNT } from '../shared/use-finance-confidential-visibility';

export function formatMoneyLoverImportPreviewAmount(
  amount: number,
  currency: string,
  areNumbersHidden: boolean
) {
  if (areNumbersHidden) return FINANCE_HIDDEN_AMOUNT;

  return Intl.NumberFormat(currency === 'VND' ? 'vi-VN' : 'en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
    signDisplay: 'always',
  }).format(amount);
}

/**
 * Preview cell for one parsed row, using the import route's own rules: a row
 * the server would reject is `invalid` and shows its raw amount text. Amounts
 * use the row's currency, or `currency` when the file leaves it out.
 */
export function moneyLoverImportPreviewCell(
  row: { amount: string; currency?: string; date: string; wallet: string },
  currency: string,
  areNumbersHidden: boolean
) {
  const parsed = parseMoneyLoverRow(row);
  if (!parsed) {
    return {
      invalid: true,
      isExpense: false,
      text: areNumbersHidden ? FINANCE_HIDDEN_AMOUNT : row.amount,
    };
  }
  return {
    invalid: false,
    isExpense: parsed.amount < 0,
    text: formatMoneyLoverImportPreviewAmount(
      parsed.amount,
      parsed.currency || currency,
      areNumbersHidden
    ),
  };
}

/** Rows of the whole file the import route would reject, by its own parser. */
export function countInvalidMoneyLoverRows(
  rows: readonly {
    amount: string;
    currency?: string;
    date: string;
    wallet: string;
  }[]
) {
  return rows.reduce(
    (count, row) => (parseMoneyLoverRow(row) ? count : count + 1),
    0
  );
}
