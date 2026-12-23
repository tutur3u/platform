import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps, PropsWithChildren } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SubscriptionInvoice } from './subscription-invoice';
import type { UserGroupProducts } from './types';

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
    name: 'Subscription seat',
    usage: null,
    ws_id: 'ws-1',
  };

  return {
    InvoicePaymentSettings: vi.fn(),
    SubscriptionAttendanceSummary: vi.fn(),
    categories: [] as Array<{ id: string; name: string }>,
    groupIds: ['group-1'],
    month: '2026-07',
    setMonth: vi.fn(),
    productSelectionInjected: false,
    products: [product],
    productsError: null as Error | null,
    userGroupsError: null as Error | null,
    groupProductsError: null as Error | null,
    contextError: null as Error | null,
    actualAutoSelection: false,
    groupProducts: [] as UserGroupProducts[],
    contextLoading: false,
    attendanceBased: true as boolean | undefined,
    billingModeError: null as Error | null,
    refetchBillingMode: vi.fn(),
    scheduleMap: { 'group-1': ['2026-07-05'] } as
      | Record<string, string[]>
      | undefined,
    createInvoice: vi.fn(),
    refetchUserGroups: vi.fn(),
    refetchGroupProducts: vi.fn(),
    refetchContext: vi.fn(),
    refetchProducts: vi.fn(),
    refetchUsers: vi.fn(),
    selectedProducts: [{ inventory, product, quantity: 1 }],
    useCategories: vi.fn(),
    useWallets: vi.fn(),
    userId: 'user-1',
    userGroups: [
      {
        workspace_user_groups: {
          ending_date: null as string | null,
          id: 'group-1',
          name: 'Group 1',
          sessions: ['2026-07-05'],
          starting_date: '2026-07-01' as string | null,
        },
      },
    ],
    wallets: [] as Array<{
      currency: string;
      id: string;
      name: string;
      type: string;
    }>,
  };
});

vi.mock('./internal-api', () => ({
  createSubscriptionInvoiceWithInternalApi: testState.createInvoice,
}));

vi.mock('next-intl', () => ({
  useLocale: () => 'en-US',
  useTranslations: () => (key: string) => key,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('nuqs', () => ({
  parseAsArrayOf: () => ({
    withDefault: () => ({
      withOptions: () => ({}),
    }),
  }),
  parseAsString: {},
  useQueryState: (key: string, options?: { defaultValue?: unknown }) => {
    if (key === 'user_id') return [testState.userId, vi.fn()];
    if (key === 'group_ids') return [testState.groupIds, vi.fn()];
    if (key === 'month') return [testState.month, testState.setMonth];
    return [options?.defaultValue ?? '', vi.fn()];
  },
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

vi.mock('./components/invoice-blocked-state', () => ({
  InvoiceBlockedState: () => null,
}));

vi.mock('./components/invoice-checkout-summary', () => ({
  InvoiceCheckoutSummary: () => null,
}));

vi.mock('./components/invoice-content-editor', () => ({
  InvoiceContentEditor: () => null,
}));

vi.mock('./components/invoice-customer-select-card', () => ({
  InvoiceCustomerSelectCard: () => null,
}));

vi.mock('./components/invoice-payment-settings', () => ({
  InvoicePaymentSettings: (props: unknown) => {
    testState.InvoicePaymentSettings(props);
    return null;
  },
}));

vi.mock('./components/invoice-products-permission-warning', () => ({
  InvoiceProductsPermissionWarning: () => null,
  isPermissionRequestError: (error: { status?: number } | null) =>
    error?.status === 401 || error?.status === 403,
}));

vi.mock('./components/subscription-attendance-summary', () => ({
  SubscriptionAttendanceSummary: (props: unknown) => {
    testState.SubscriptionAttendanceSummary(props);
    return null;
  },
}));

vi.mock('./components/subscription-group-selector', () => ({
  SubscriptionGroupSelector: () => null,
}));

vi.mock('./components/subscription-prepaid-controls', () => ({
  SubscriptionPrepaidControls: () => null,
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
  useCategories: (wsId: string, options?: unknown) => {
    testState.useCategories(wsId, options);
    return { data: testState.categories };
  },
  useInvoiceAttendanceConfig: () => ({
    data: testState.attendanceBased,
    error: testState.billingModeError,
    refetch: testState.refetchBillingMode,
  }),
  useInvoiceBlockedGroups: () => ({ data: [] }),
  useInvoiceCustomerSearch: () => ({
    customers: [],
    refetch: testState.refetchUsers,
    error: null,
    fetchNextPage: vi.fn(),
    hasNextPage: false,
    isFetching: false,
    isFetchingNextPage: false,
    isLoading: false,
    selectedUser: { id: testState.userId, display_name: 'Customer' },
  }),
  useMultiGroupProducts: () => ({
    data: testState.groupProducts,
    error: testState.groupProductsError,
    refetch: testState.refetchGroupProducts,
    isLoading: false,
  }),
  useProducts: () => ({
    data: testState.products,
    error: testState.productsError,
    refetch: testState.refetchProducts,
    isLoading: false,
  }),
  useSubscriptionInvoiceContext: () => ({
    data: {
      attendance: [],
      latestInvoices: [],
      scheduledSessionsByGroupId: testState.scheduleMap,
    },
    error: testState.contextError,
    refetch: testState.refetchContext,
    isLoading: testState.contextLoading,
  }),
  useUserGroups: () => ({
    data: testState.userGroups,
    error: testState.userGroupsError,
    refetch: testState.refetchUserGroups,
    isLoading: false,
  }),
  useUserLinkedPromotions: () => ({ data: [] }),
  useUserReferralDiscounts: () => ({ data: [] }),
  useWallets: (wsId: string, options?: unknown) => {
    testState.useWallets(wsId, options);
    return { data: testState.wallets };
  },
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

vi.mock('./hooks/use-subscription-auto-selection', async (importOriginal) => {
  const original =
    await importOriginal<
      typeof import('./hooks/use-subscription-auto-selection')
    >();
  return {
    useSubscriptionAutoSelection: (
      props: Parameters<typeof original.useSubscriptionAutoSelection>[0]
    ) =>
      original.useSubscriptionAutoSelection({
        ...props,
        enabled: testState.actualAutoSelection,
      }),
  };
});

vi.mock('./hooks/use-subscription-invoice-content', () => ({
  useSubscriptionInvoiceContent: () => undefined,
}));

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });
}

function Wrapper({ children }: PropsWithChildren) {
  return (
    <QueryClientProvider client={createQueryClient()}>
      {children}
    </QueryClientProvider>
  );
}

function renderSubscriptionInvoice(
  props: Partial<ComponentProps<typeof SubscriptionInvoice>> = {}
) {
  return render(
    <SubscriptionInvoice
      wsId="ws-1"
      createMultipleInvoices={false}
      defaultCategoryId="category-default"
      defaultCurrency="VND"
      defaultWalletId="wallet-default"
      workspaceTimezone="Asia/Ho_Chi_Minh"
      {...props}
    />,
    { wrapper: Wrapper }
  );
}

describe('SubscriptionInvoice checkout defaults', () => {
  beforeEach(() => {
    testState.InvoicePaymentSettings.mockClear();
    testState.SubscriptionAttendanceSummary.mockClear();
    testState.useCategories.mockClear();
    testState.useWallets.mockClear();
    testState.productSelectionInjected = false;
    testState.productsError = null;
    testState.userGroupsError = null;
    testState.groupProductsError = null;
    testState.contextError = null;
    testState.contextLoading = false;
    testState.attendanceBased = true;
    testState.billingModeError = null;
    testState.refetchBillingMode.mockClear();
    testState.scheduleMap = { 'group-1': ['2026-07-05'] };
    testState.actualAutoSelection = false;
    testState.groupProducts = [];
    testState.createInvoice.mockReset();
    testState.refetchUserGroups.mockClear();
    testState.refetchGroupProducts.mockClear();
    testState.refetchContext.mockClear();
    testState.refetchProducts.mockClear();
    testState.refetchUsers.mockClear();
    testState.month = '2026-07';
    testState.setMonth.mockClear();
    testState.userGroups[0]!.workspace_user_groups.ending_date = null;
    testState.userGroups[0]!.workspace_user_groups.starting_date = '2026-07-01';
    testState.userGroups[0]!.workspace_user_groups.sessions = ['2026-07-05'];
    testState.products[0]!.finance_category_id = null;
    testState.wallets = [];
    testState.categories = [];
  });

  it('blocks the real invoice form for a null linked billing unit despite manually selected charges', async () => {
    testState.actualAutoSelection = true;
    testState.groupProducts = [
      {
        group_id: 'group-1',
        workspace_products: {
          id: 'product-1',
          name: 'Seat',
          product_categories: null,
        },
        inventory_units: null,
        warehouse_id: 'warehouse-1',
      },
    ];
    renderSubscriptionInvoice();
    expect(
      await screen.findByText('ws-invoices.invalid_subscription_inventory')
    ).toBeInTheDocument();
    const create = screen.getByRole('button', {
      name: 'ws-invoices.create_subscription_invoice',
    });
    expect(create).toBeDisabled();
    fireEvent.click(create);
    expect(testState.createInvoice).not.toHaveBeenCalled();
  });

  it.each(['pending', 'missing', 'missing-group'] as const)(
    'blocks creation for %s schedule authority instead of treating it as empty',
    async (state) => {
      testState.contextLoading = state === 'pending';
      testState.scheduleMap =
        state === 'missing'
          ? undefined
          : state === 'missing-group'
            ? {}
            : { 'group-1': [] };
      renderSubscriptionInvoice();
      expect(
        await screen.findByText('ws-invoices.subscription_context_not_ready')
      ).toBeInTheDocument();
      const create = screen.getByRole('button', {
        name: 'ws-invoices.create_subscription_invoice',
      });
      expect(create).toBeDisabled();
      fireEvent.click(create);
      expect(testState.createInvoice).not.toHaveBeenCalled();
    }
  );

  it('blocks creation until it knows whether the workspace bills by attendance', async () => {
    testState.attendanceBased = undefined;
    const { rerender } = renderSubscriptionInvoice();
    expect(
      await screen.findByText('ws-invoices.subscription_context_not_ready')
    ).toBeInTheDocument();
    const create = screen.getByRole('button', {
      name: 'ws-invoices.create_subscription_invoice',
    });
    expect(create).toBeDisabled();
    fireEvent.click(create);
    expect(testState.createInvoice).not.toHaveBeenCalled();

    testState.attendanceBased = false;
    rerender(
      <SubscriptionInvoice wsId="ws-1" createMultipleInvoices={false} />
    );
    expect(
      screen.queryByText('ws-invoices.subscription_context_not_ready')
    ).not.toBeInTheDocument();
  });

  it.each([
    ['times out', {}],
    ['is refused', { status: 403 }],
  ])('offers a retry when reading the billing setting %s', (_, details) => {
    testState.attendanceBased = undefined;
    testState.billingModeError = Object.assign(new Error('Failed'), details);
    const { rerender } = renderSubscriptionInvoice();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'ws-invoices.load_failed'
    );
    expect(
      screen.queryByText('ws-invoices.subscription_context_not_ready')
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'common.retry' }));
    expect(testState.refetchBillingMode).toHaveBeenCalledOnce();

    testState.attendanceBased = false;
    testState.billingModeError = null;
    rerender(
      <SubscriptionInvoice wsId="ws-1" createMultipleInvoices={false} />
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows a retry when product loading fails and reopens the form after recovery', async () => {
    testState.productsError = new Error('Timed out');
    const { rerender } = renderSubscriptionInvoice();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'ws-invoices.load_failed'
    );
    fireEvent.click(screen.getByRole('button', { name: 'common.retry' }));
    expect(testState.refetchProducts).toHaveBeenCalledOnce();
    expect(testState.refetchUsers).toHaveBeenCalledOnce();

    testState.productsError = null;
    rerender(
      <SubscriptionInvoice wsId="ws-1" createMultipleInvoices={false} />
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await waitFor(() =>
      expect(testState.InvoicePaymentSettings).toHaveBeenCalled()
    );
  });

  it.each(['userGroupsError', 'groupProductsError', 'contextError'] as const)(
    'recovers from a failed subscription %s read',
    async (key) => {
      testState[key] = new Error('Timed out');
      const { rerender } = renderSubscriptionInvoice();
      expect(screen.getByRole('alert')).toHaveTextContent(
        'ws-invoices.load_failed'
      );
      fireEvent.click(screen.getByRole('button', { name: 'common.retry' }));
      expect(testState.refetchUserGroups).toHaveBeenCalledOnce();
      expect(testState.refetchGroupProducts).toHaveBeenCalledOnce();
      expect(testState.refetchContext).toHaveBeenCalledOnce();
      testState[key] = null;
      rerender(
        <SubscriptionInvoice wsId="ws-1" createMultipleInvoices={false} />
      );
      await waitFor(() =>
        expect(testState.InvoicePaymentSettings).toHaveBeenCalled()
      );
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    }
  );

  it('preloads payment options from defaults and keeps default IDs while options load', async () => {
    const { rerender } = renderSubscriptionInvoice();

    expect(testState.useWallets).toHaveBeenCalledWith('ws-1', {
      enabled: true,
    });
    expect(testState.useCategories).toHaveBeenCalledWith('ws-1', {
      enabled: true,
    });

    await waitFor(() =>
      expect(testState.InvoicePaymentSettings).toHaveBeenLastCalledWith(
        expect.objectContaining({
          categories: [],
          selectedCategoryId: 'category-default',
          selectedWalletId: 'wallet-default',
          wallets: [],
        })
      )
    );

    testState.wallets = [
      {
        currency: 'VND',
        id: 'wallet-default',
        name: 'Default wallet',
        type: 'STANDARD',
      },
    ];
    testState.categories = [
      {
        id: 'category-default',
        name: 'Default category',
      },
    ];

    rerender(
      <SubscriptionInvoice
        wsId="ws-1"
        createMultipleInvoices={false}
        defaultCategoryId="category-default"
        defaultCurrency="VND"
        defaultWalletId="wallet-default"
        workspaceTimezone="Asia/Ho_Chi_Minh"
      />
    );

    await waitFor(() =>
      expect(testState.InvoicePaymentSettings).toHaveBeenLastCalledWith(
        expect.objectContaining({
          categories: testState.categories,
          selectedCategoryId: 'category-default',
          selectedWalletId: 'wallet-default',
          wallets: testState.wallets,
        })
      )
    );
  });

  it('keeps an advance month selected after the group schedule end', async () => {
    testState.month = '2026-09';
    testState.userGroups[0]!.workspace_user_groups.ending_date = '2026-08-31';
    testState.userGroups[0]!.workspace_user_groups.sessions = [
      '2026-07-05',
      '2026-08-05',
      '2026-09-05',
    ];

    renderSubscriptionInvoice();

    await waitFor(() =>
      expect(testState.SubscriptionAttendanceSummary).toHaveBeenCalledWith(
        expect.objectContaining({
          availableMonths: expect.arrayContaining([
            expect.objectContaining({ value: '2026-09' }),
          ]),
          selectedMonth: '2026-09',
        })
      )
    );
    expect(testState.setMonth).not.toHaveBeenCalledWith('2026-07');
    expect(testState.setMonth).not.toHaveBeenCalledWith('2026-08');
  });

  it('moves an undated class to next month when no later session exists', async () => {
    vi.useFakeTimers({
      now: new Date('2026-12-22T10:00:00Z'),
      toFake: ['Date'],
    });
    try {
      testState.month = '2026-12';
      testState.scheduleMap = { 'group-1': ['2026-12-05'] };
      testState.userGroups[0]!.workspace_user_groups.starting_date = null;
      testState.userGroups[0]!.workspace_user_groups.sessions = ['2026-12-05'];

      renderSubscriptionInvoice();

      await waitFor(() =>
        expect(testState.SubscriptionAttendanceSummary).toHaveBeenCalled()
      );
      const summary = testState.SubscriptionAttendanceSummary.mock.lastCall![0];
      expect(summary.canNavigateMonth('next')).toBe(true);
      summary.navigateMonth('next');
      expect(testState.setMonth).toHaveBeenCalledWith('2027-01');
    } finally {
      vi.useRealTimers();
    }
  });
});
