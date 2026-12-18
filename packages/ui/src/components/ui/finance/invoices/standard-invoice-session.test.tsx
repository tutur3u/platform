import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StandardInvoice } from './standard-invoice';

// Incident 17 Dec 2026 (basic invoice tab). An ended sign-in session must not
// look like a failed load or a failed save, must keep what was typed, and a
// save whose answer is lost must never invite a plain retry.

const testState = vi.hoisted(() => {
  const inventory = {
    amount: 5,
    min_amount: 1,
    price: 100,
    unit_id: 'unit-1',
    unit_name: 'Seat',
    warehouse_id: 'warehouse-1',
    warehouse_name: 'Main',
  };
  const product = {
    category: null,
    category_id: 'inventory-category',
    created_at: null,
    description: null,
    finance_category_id: null as string | null,
    id: 'product-1',
    inventory: [inventory],
    manufacturer: null,
    name: 'Synthetic product',
    usage: null,
    ws_id: 'ws-1',
  };
  return {
    createInvoice: vi.fn(),
    push: vi.fn(),
    toast: vi.fn(),
    productSelectionInjected: false,
    selectedProducts: [{ inventory, product, quantity: 1 }],
    usersError: null as Error | null,
    userGroupsError: null as Error | null,
    refetch: vi.fn(),
  };
});

vi.mock('./internal-api', () => ({
  createInvoiceWithInternalApi: testState.createInvoice,
}));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: testState.toast }));
// Stable like next-intl's own `t`: effects that list it must not re-run on
// every render.
const translate = vi.hoisted(() => (key: string) => key);
vi.mock('next-intl', () => ({
  useLocale: () => 'en-US',
  useTranslations: () => translate,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: testState.push }),
}));
vi.mock('nuqs', () => ({
  parseAsString: {},
  useQueryState: (key: string, options?: { defaultValue?: unknown }) =>
    key === 'user_id'
      ? ['user-1', vi.fn()]
      : [options?.defaultValue ?? '', vi.fn()],
}));
vi.mock('../../../../hooks/use-debounce', () => ({
  useDebounce: (value: string) => [value],
}));
vi.mock('../finance-route-context', () => ({
  useFinanceHref: () => (path: string) => path,
}));
vi.mock('../shared/use-finance-confidential-visibility', () => ({
  useFinanceConfidentialVisibility: () => ({ isConfidential: false }),
}));
vi.mock('../shared/finance-permission-warning-dialog', () => ({
  FinancePermissionWarningDialog: () => null,
}));
vi.mock('./components/invoice-blocked-state', () => ({
  InvoiceBlockedState: () => null,
}));
vi.mock('./components/invoice-checkout-summary', () => ({
  InvoiceCheckoutSummary: () => null,
}));
vi.mock('./components/invoice-content-editor', () => ({
  InvoiceContentEditor: ({
    contentValue,
    onContentChange,
  }: {
    contentValue: string;
    onContentChange: (value: string) => void;
  }) => (
    <textarea
      aria-label="Synthetic draft content"
      value={contentValue}
      onChange={(event) => onContentChange(event.target.value)}
    />
  ),
}));
vi.mock('./components/invoice-customer-select-card', () => ({
  InvoiceCustomerSelectCard: () => null,
}));
vi.mock('./components/invoice-payment-settings', () => ({
  InvoicePaymentSettings: () => null,
}));
vi.mock('./components/invoice-products-permission-warning', () => ({
  InvoiceProductsPermissionWarning: () => null,
  isPermissionRequestError: () => false,
}));
vi.mock('./components/standard-invoice-tuition-warning', () => ({
  StandardInvoiceTuitionWarning: () => null,
}));
vi.mock('./components/invoice-user-history-accordion', () => ({
  InvoiceUserHistoryAccordion: () => null,
}));
vi.mock('./create-promotion-dialog', () => ({
  CreatePromotionDialog: () => null,
}));
vi.mock('./product-selection', () => ({
  ProductSelection: (props: {
    onSelectedProductsChange: (
      products: typeof testState.selectedProducts
    ) => void;
  }) => {
    if (!testState.productSelectionInjected) {
      testState.productSelectionInjected = true;
      queueMicrotask(() =>
        props.onSelectedProductsChange(testState.selectedProducts)
      );
    }
    return null;
  },
}));
vi.mock('./hooks', () => ({
  useAvailablePromotions: () => ({ data: [] }),
  useCategories: () => ({ data: [] }),
  useInvoiceBlockedGroups: () => ({ data: [] }),
  useInvoiceCustomerSearch: () => ({
    customers: [],
    error: testState.usersError,
    fetchNextPage: vi.fn(),
    hasNextPage: false,
    isFetching: false,
    isFetchingNextPage: false,
    isLoading: false,
    refetch: testState.refetch,
    selectedUser: { id: 'user-1', display_name: 'Customer' },
  }),
  useInvoicePromotionConfig: () => ({ data: false }),
  useProducts: () => ({
    data: [],
    error: null,
    isLoading: false,
    refetch: testState.refetch,
  }),
  useUserGroups: () => ({
    data: [],
    error: testState.userGroupsError,
    isLoading: false,
    refetch: testState.refetch,
  }),
  useUserLinkedPromotions: () => ({ data: [] }),
  useUserReferralDiscounts: () => ({ data: [] }),
  useWallets: () => ({ data: [] }),
}));
vi.mock('./hooks/use-best-promotion-selection', () => ({
  useBestPromotionSelection: () => undefined,
}));
vi.mock('./hooks/use-invoice-rounding', () => ({
  useInvoiceRounding: () => ({
    resetRounding: vi.fn(),
    roundDown: vi.fn(),
    roundUp: vi.fn(),
    roundedTotal: 100,
  }),
}));
vi.mock('./hooks/use-invoice-subtotal', () => ({
  useInvoiceSubtotal: () => 100,
}));

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <StandardInvoice
        wsId="ws-1"
        createMultipleInvoices={false}
        defaultCategoryId="category-default"
        defaultCurrency="VND"
        defaultWalletId="wallet-default"
      />
    </QueryClientProvider>
  );
}
const createButton = () =>
  screen.getByRole('button', { name: 'ws-invoices.create_invoice' });
async function ready() {
  await waitFor(() => expect(createButton()).not.toBeDisabled());
}
// Selecting products fills the description in an effect. Typing before it
// lands lets that effect overwrite the typed text.
async function productDescriptionApplied() {
  await waitFor(() =>
    expect(screen.getByLabelText('Synthetic draft content')).toHaveValue(
      'ws-invoices.invoice_for_product'
    )
  );
}

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  testState.productSelectionInjected = false;
  testState.usersError = null;
  testState.userGroupsError = null;
  testState.createInvoice.mockReset();
  testState.createInvoice.mockResolvedValue({ invoice_id: 'synthetic' });
});

describe('basic invoice and an ended sign-in session', () => {
  it('a 401 before the save keeps the form as typed and offers sign-in', async () => {
    testState.createInvoice.mockRejectedValueOnce(
      Object.assign(new Error('Unauthorized'), {
        status: 401,
        guardReason: 'app-session-unauthenticated',
      })
    );
    mount();
    await ready();
    await productDescriptionApplied();
    fireEvent.change(screen.getByLabelText('Synthetic draft content'), {
      target: { value: 'Typed, not saved' },
    });
    fireEvent.click(createButton());
    await waitFor(() =>
      expect(testState.toast).toHaveBeenCalledWith(
        'ws-invoices.create_session_expired',
        expect.objectContaining({
          action: expect.objectContaining({
            label: 'ws-invoices.sign_in_again',
          }),
        })
      )
    );
    await ready();
    expect(screen.getByLabelText('Synthetic draft content')).toHaveValue(
      'Typed, not saved'
    );
    expect(testState.push).not.toHaveBeenCalled();
  });

  it("a handler's own 401 may have saved, so it never says 'not saved'", async () => {
    testState.createInvoice.mockRejectedValueOnce(
      Object.assign(new Error('Unauthorized'), { status: 401 })
    );
    mount();
    await ready();
    fireEvent.click(createButton());
    await waitFor(() =>
      expect(testState.toast).toHaveBeenCalledWith(
        'ws-invoices.create_outcome_unknown'
      )
    );
    expect(testState.toast).not.toHaveBeenCalledWith(
      'ws-invoices.create_session_expired',
      expect.anything()
    );
    expect(testState.push).not.toHaveBeenCalled();
  });
  it('a save whose answer is lost never invites a plain retry', async () => {
    testState.createInvoice.mockRejectedValueOnce(
      new TypeError('Failed to fetch')
    );
    mount();
    await ready();
    fireEvent.click(createButton());
    await waitFor(() =>
      expect(testState.toast).toHaveBeenCalledWith(
        'ws-invoices.create_outcome_unknown'
      )
    );
    expect(testState.toast).not.toHaveBeenCalledWith(
      'ws-invoices.error_creating_invoice'
    );
    expect(testState.push).not.toHaveBeenCalled();
  });

  it('a refusal keeps its message and says to check the list first', async () => {
    // Some refusals are written after the insert (promotion limit), so a
    // refusal never invites a plain retry.
    testState.createInvoice.mockRejectedValueOnce(
      Object.assign(new Error('Synthetic refusal'), { status: 400 })
    );
    mount();
    await ready();
    fireEvent.click(createButton());
    await waitFor(() =>
      expect(testState.toast).toHaveBeenCalledWith(
        'ws-invoices.error_creating_invoice',
        { description: 'ws-invoices.create_check_list_first' }
      )
    );
  });

  it('a 401 on its data keeps the form and shows the session notice', async () => {
    testState.userGroupsError = Object.assign(new Error('Unauthorized'), {
      status: 401,
    });
    mount();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'ws-invoices.session_expired'
    );
    expect(screen.queryByText('ws-invoices.load_failed')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'ws-invoices.sign_in_again' })
    ).toBeInTheDocument();
    expect(createButton()).toBeInTheDocument();
  });
});
