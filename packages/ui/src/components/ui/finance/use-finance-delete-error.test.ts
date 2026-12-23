import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useFinanceDeleteError } from './use-finance-delete-error';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

it.each([
  ['TRANSACTION_CATEGORY_IN_USE', 'ws-transaction-categories.category_in_use'],
  ['WALLET_HAS_TRANSFERS', 'ws-wallets.wallet_has_transfers'],
  ['WALLET_HAS_INVOICES', 'ws-wallets.wallet_has_invoices'],
  ['WALLET_HAS_DEBT_PAYMENTS', 'ws-wallets.wallet_has_debt_payments'],
  ['WALLET_HAS_SEPAY_EVENTS', 'ws-wallets.wallet_has_sepay_events'],
  ['WALLET_IN_USE', 'ws-wallets.wallet_in_use'],
  ['PAYMENT_HAS_INVOICE', 'ws-transactions.payment_has_invoice'],
  ['DELETE_CHECK_FAILED', 'fallback'],
  [undefined, 'server message'],
])('maps %s to its text', (code, expected) => {
  const { result } = renderHook(() => useFinanceDeleteError());
  const error = Object.assign(new Error('server message'), { code });
  expect(result.current(error, 'fallback')).toBe(expected);
});
