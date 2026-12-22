import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { RecurringTransactionRecord } from '@tuturuuu/internal-api/finance';
import type { UseFormReturn } from 'react-hook-form';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RecurringTransactionForm } from './form';
import type { RecurringFormValues } from './form-schema';

const api = vi.hoisted(() => ({
  createRecurringTransaction: vi.fn(),
  listTransactionCategories: vi.fn(),
  updateRecurringTransaction: vi.fn(),
}));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));

vi.mock('@tuturuuu/internal-api/finance', () => api);
vi.mock('@tuturuuu/ui/sonner', () => ({ toast }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('../wallets/use-picker-wallets', () => ({
  usePickerWallets: () => ({ data: [] }),
}));
vi.mock('./form-fields', () => ({
  RecurringFormFields: ({
    form,
  }: {
    form: UseFormReturn<RecurringFormValues>;
  }) =>
    (['name', 'amount', 'wallet_id', 'start_date'] as const).map((name) => (
      <input aria-label={name} key={name} {...form.register(name)} />
    )),
}));

const savedTransaction = {
  amount: 50_000,
  category_id: null,
  description: null,
  end_date: null,
  frequency: 'monthly',
  id: 'recurring',
  name: 'Rent',
  start_date: '2026-03-05',
  wallet_id: 'wallet',
} as RecurringTransactionRecord;

function renderForm(data?: RecurringTransactionRecord) {
  const onSuccess = vi.fn();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <RecurringTransactionForm data={data} onSuccess={onSuccess} wsId="ws" />
    </QueryClientProvider>
  );
  return onSuccess;
}

const valueOf = (name: string) =>
  screen.getByLabelText<HTMLInputElement>(name).value;
const fill = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
const submitButton = () => screen.getByRole<HTMLButtonElement>('button');

describe('RecurringTransactionForm', () => {
  beforeEach(() => {
    vi.stubEnv('TZ', 'Asia/Ho_Chi_Minh');
    // 06:30 on 23 December in Vietnam, still 22 December in UTC.
    vi.useFakeTimers({
      now: new Date('2026-12-22T23:30:00Z'),
      toFake: ['Date'],
    });
    api.listTransactionCategories.mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.resetAllMocks();
  });

  it("starts a new entry on the person's own today", () => {
    renderForm();

    expect(valueOf('start_date')).toBe('2026-12-23');
  });

  it('shows the saved date when editing', () => {
    renderForm(savedTransaction);

    expect(valueOf('start_date')).toBe('2026-03-05');
  });

  it('sends one request on a double click', async () => {
    let finish: () => void = () => {};
    api.createRecurringTransaction.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        })
    );
    const onSuccess = renderForm();
    fill('name', 'Rent');
    fill('amount', '50000');
    fill('wallet_id', 'wallet');

    fireEvent.click(submitButton());
    fireEvent.click(submitButton());
    await waitFor(() =>
      expect(api.createRecurringTransaction).toHaveBeenCalled()
    );
    expect(submitButton().disabled).toBe(true);
    fireEvent.click(submitButton());
    await act(async () => finish());

    await waitFor(() => expect(onSuccess).toHaveBeenCalledOnce());
    expect(api.createRecurringTransaction).toHaveBeenCalledExactlyOnceWith(
      'ws',
      expect.objectContaining({
        amount: 50_000,
        name: 'Rent',
        start_date: '2026-12-23',
        wallet_id: 'wallet',
      })
    );
  });

  it('works again after an error and keeps the values', async () => {
    api.createRecurringTransaction
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(undefined);
    const onSuccess = renderForm();
    fill('name', 'Rent');
    fill('amount', '50000');
    fill('wallet_id', 'wallet');

    fireEvent.click(submitButton());

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('offline'));
    await waitFor(() => expect(submitButton().disabled).toBe(false));
    expect(valueOf('name')).toBe('Rent');
    expect(valueOf('amount')).toBe('50000');
    expect(valueOf('wallet_id')).toBe('wallet');

    fireEvent.click(submitButton());
    await waitFor(() => expect(onSuccess).toHaveBeenCalledOnce());
    expect(api.createRecurringTransaction).toHaveBeenCalledTimes(2);
  });
});
