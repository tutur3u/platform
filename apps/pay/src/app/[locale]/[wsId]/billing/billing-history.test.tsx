import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../messages/en.json';
import viMessages from '../../../../../messages/vi.json';
import BillingHistory from './billing-history';

const mocks = vi.hoisted(() => ({ getInvoice: vi.fn(), toastError: vi.fn() }));

vi.mock('@tuturuuu/internal-api', () => ({
  getPayOrderInvoiceUrl: mocks.getInvoice,
}));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: { error: mocks.toastError } }));
vi.mock('@tuturuuu/ui/dropdown-menu', () => {
  const Slot = ({ children }: { children: React.ReactNode }) => children;
  return {
    DropdownMenu: Slot,
    DropdownMenuContent: Slot,
    DropdownMenuItem: ({
      children,
      disabled,
      onClick,
    }: React.ComponentProps<'button'>) => (
      <button disabled={disabled} onClick={onClick} type="button">
        {children}
      </button>
    ),
    DropdownMenuTrigger: Slot,
  };
});

const messages = { en, vi: viMessages };

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

describe('BillingHistory', () => {
  it.each([
    {
      actions: 'Actions',
      download: 'Download Invoice',
      error: 'Failed to download invoice',
      generating: 'Generating...',
      locale: 'en',
      menu: 'Open menu',
    },
    {
      actions: 'Hành động',
      download: 'Tải hóa đơn',
      error: 'Không thể tải hóa đơn',
      generating: 'Đang tạo...',
      locale: 'vi',
      menu: 'Mở menu',
    },
  ] as const)('reports a failed invoice download in $locale', async (text) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let fail: (error: Error) => void = () => {};
    mocks.getInvoice.mockImplementation(
      () =>
        new Promise((_, reject) => {
          fail = reject;
        })
    );
    render(
      <NextIntlClientProvider
        locale={text.locale}
        messages={messages[text.locale]}
        timeZone="UTC"
      >
        <BillingHistory
          orders={[
            {
              billingReason: 'purchase',
              createdAt: '2026-12-01T00:00:00Z',
              currency: 'usd',
              id: 'order',
              originalAmount: 900,
              productName: 'Tuturuuu Workspace Plus Monthly',
              status: 'paid',
              totalAmount: 900,
            },
          ]}
        />
      </NextIntlClientProvider>
    );
    expect(screen.getByText(text.actions)).toBeTruthy();
    expect(screen.getByRole('button', { name: text.menu })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: text.download }));
    expect(screen.getByText(text.generating)).toBeTruthy();

    await act(async () => fail(new Error('offline')));
    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith(text.error)
    );
    expect(screen.getByRole('button', { name: text.download })).toBeTruthy();
  });
});
