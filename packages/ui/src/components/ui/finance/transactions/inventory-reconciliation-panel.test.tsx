import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '../../../../../../../apps/finance/messages/en.json';
import viMessages from '../../../../../../../apps/finance/messages/vi.json';
import { InventoryReconciliationPanel } from './inventory-reconciliation-panel';

const mocks = vi.hoisted(() => ({
  error: vi.fn(),
  list: vi.fn(),
  unlink: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api', () => ({
  bulkLinkInventoryFinanceEntries: vi.fn(),
  bulkUnlinkInventoryFinanceEntries: mocks.unlink,
  getInventoryFinanceMappings: vi.fn(async () => ({ mappings: [] })),
  listInventoryFinanceEntries: mocks.list,
  syncInventoryFinanceProvider: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api/finance', () => ({
  listTransactionCategories: vi.fn(async () => []),
  listWallets: vi.fn(async () => []),
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: mocks.error, success: vi.fn() },
}));
// The status filter opens on the linked entries.
vi.mock('@tuturuuu/ui/select', () => ({
  Select: ({
    onValueChange,
    value,
  }: {
    onValueChange: (value: string) => void;
    value: string;
  }) =>
    value === 'pending' ? (
      <button onClick={() => onValueChange('linked')} type="button">
        show linked
      </button>
    ) : null,
  SelectContent: () => null,
  SelectItem: () => null,
  SelectTrigger: () => null,
  SelectValue: () => null,
}));
vi.mock('./inventory-reconciliation-entry-row', () => ({
  InventoryReconciliationEntryRow: () => null,
  inventoryProviderTranslationKey: () => 'provider_cash',
}));

const locales = { en, vi: viMessages };

async function openDialog(locale: keyof typeof locales = 'en') {
  const messages = locales[locale];
  const labels = messages['inventory-finance-reconciliation'];
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider
        locale={locale}
        messages={messages}
        timeZone="UTC"
      >
        <InventoryReconciliationPanel defaultCurrency="VND" wsId="ws-1" />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: 'show linked' }));
  fireEvent.click(await screen.findByRole('checkbox'));
  fireEvent.click(await screen.findByRole('button', { name: labels.unlink }));
  const dialog = await screen.findByRole('alertdialog');
  return { cancel: messages.common.cancel, dialog, labels };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.unlink.mockResolvedValue({ count: 2, entries: [] });
  mocks.list.mockResolvedValue({
    data: [
      { currency: 'VND', id: 'entry-1' },
      { currency: 'VND', id: 'entry-2' },
    ],
    summary: { pending: [] },
  });
});
afterEach(cleanup);

it.each([
  ['en', '2', 'payments', 'other wallet', 'debt or loan', 'cannot be undone'],
  [
    'vi',
    '2',
    'khoản thanh toán',
    'ví còn lại',
    'nợ hoặc cho vay',
    'không thể hoàn tác',
  ],
] as const)(
  'says in %s what unlinking deletes before it does so',
  async (locale, ...parts) => {
    const { dialog } = await openDialog(locale);
    for (const part of parts) expect(dialog).toHaveTextContent(part);
    expect(mocks.unlink).not.toHaveBeenCalled();
  }
);

it('deletes nothing when the person cancels', async () => {
  const { cancel, dialog } = await openDialog();
  fireEvent.click(within(dialog).getByRole('button', { name: cancel }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(mocks.unlink).not.toHaveBeenCalled();
});

it('unlinks the selected entries after the person confirms', async () => {
  const { dialog, labels } = await openDialog();
  fireEvent.click(
    within(dialog).getByRole('button', { name: labels.unlink_confirm_action })
  );
  await waitFor(() =>
    expect(mocks.unlink).toHaveBeenCalledWith('ws-1', {
      entryIds: ['entry-1', 'entry-2'],
    })
  );
});

it('says why a payment of an invoice was not deleted', async () => {
  mocks.unlink.mockRejectedValue(
    Object.assign(new Error('refused'), { code: 'PAYMENT_HAS_INVOICE' })
  );
  const { dialog, labels } = await openDialog();
  fireEvent.click(
    within(dialog).getByRole('button', { name: labels.unlink_confirm_action })
  );
  await waitFor(() =>
    expect(mocks.error).toHaveBeenCalledWith(
      en['ws-transactions'].payment_has_invoice
    )
  );
});
