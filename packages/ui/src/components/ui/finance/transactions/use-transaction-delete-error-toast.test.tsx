import { render, renderHook, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { FinanceRouteProvider } from '../finance-route-context';
import { useTransactionDeleteErrorToast } from './use-transaction-delete-error-toast';

const mocks = vi.hoisted(() => ({ error: vi.fn() }));

vi.mock('@tuturuuu/ui/sonner', () => ({ toast: { error: mocks.error } }));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

const refusal = { code: 'PAYMENT_HAS_INVOICE' };

function show(error: unknown, prefix?: string) {
  const { result } = renderHook(() => useTransactionDeleteErrorToast('ws-1'), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <FinanceRouteProvider prefix={prefix}>{children}</FinanceRouteProvider>
    ),
  });
  result.current(error, 'fallback');
  return mocks.error.mock.calls[0] as [string, { action?: ReactNode }];
}

beforeEach(() => mocks.error.mockClear());

it.each([
  ['', '/ws-1/invoices/invoice-1'],
  [undefined, '/ws-1/finance/invoices/invoice-1'],
])('links to the invoice with the route prefix %s', (prefix, href) => {
  const [text, { action }] = show(
    { ...refusal, invoiceId: 'invoice-1' },
    prefix
  );
  expect(text).toBe('ws-transactions.payment_has_invoice');
  render(action);
  expect(
    screen.getByRole('link', { name: 'ws-transactions.open_invoice' })
  ).toHaveAttribute('href', href);
});

it('has no link when the server does not name the invoice', () => {
  const [text, { action }] = show(refusal);
  expect(text).toBe('ws-transactions.payment_has_invoice');
  expect(action).toBeUndefined();
});
