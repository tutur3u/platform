import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { MASKED_AMOUNT } from '../../logic/shared/money';
import { ThemeProvider } from '../../ui';
import { InventorySalesScreen } from './InventorySalesScreen';
import type {
  InventorySaleSummary,
  InventorySalesPeriodOption,
} from './partsTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const PERIODS: readonly InventorySalesPeriodOption[] = [
  {
    id: 'sp-1',
    name: 'Summer Booth',
    saleCount: 12,
    archived: false,
    pricingMode: 'legacy',
  },
  {
    id: 'sp-2',
    name: 'Winter Expo',
    saleCount: 4,
    archived: true,
    pricingMode: 'scheduled',
  },
];

const SALES: readonly InventorySaleSummary[] = [
  {
    id: 'sale-usd-1',
    notice: 'Coffee order',
    paidAmount: '12.50',
    itemsCount: 2,
    totalQuantity: 2,
    owners: ['Booth A'],
    source: 'finance_invoice',
    customerName: 'Linh',
    creatorName: 'Minh',
    walletName: 'Register USD',
    currency: 'USD',
    createdAt: '2026-10-03T10:00:00Z',
  },
  {
    id: 'sale-vnd-1',
    notice: 'Sticker pack',
    paidAmount: '30000',
    itemsCount: 1,
    totalQuantity: 1,
    owners: ['Booth B'],
    source: 'finance_invoice',
    walletName: 'Register VND',
    currency: 'VND',
    createdAt: '2026-10-03T11:00:00Z',
  },
  {
    id: 'sale-unknown',
    notice: 'Legacy receipt',
    paidAmount: '50',
    itemsCount: 1,
    totalQuantity: 1,
    owners: [],
    source: 'finance_invoice',
    currency: null,
  },
  {
    id: 'sale-pending',
    notice: 'Queued sale',
    paidAmount: '777',
    itemsCount: 1,
    totalQuantity: 1,
    owners: [],
    source: 'finance_invoice',
    currency: 'USD',
    pendingCreate: true,
  },
];

describe('InventorySalesScreen', () => {
  it('separates currencies in exact totals, excludes pending and unknown currencies, and filters by search', async () => {
    const { getByTestId, getByText, queryByText } = await wrap(
      <InventorySalesScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        sales={SALES}
        salesPeriods={PERIODS}
        selectedPeriodId={null}
        onSelectPeriod={jest.fn()}
        canViewSales
      />
    );

    expect(getByTestId('inventory-sales-total-USD').props.children).toBe(
      '$12.50'
    );
    expect(getByTestId('inventory-sales-total-VND').props.children).toBe(
      '30.000 \u20ab'
    );
    expect(getByTestId('inventory-sales-unknown-currencies')).toBeTruthy();
    expect(queryByText(/777/)).toBeNull();
    expect(getByText('Coffee order')).toBeTruthy();

    await fireEvent.changeText(
      getByTestId('inventory-sales-search'),
      'Booth B'
    );
    expect(getByText('Sticker pack')).toBeTruthy();
    expect(queryByText('Coffee order')).toBeNull();
  });

  it('hides all amounts in both text and accessibility labels when showAmounts is false', async () => {
    const { getByTestId } = await wrap(
      <InventorySalesScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        showAmounts={false}
        sales={SALES.slice(0, 1)}
        salesPeriods={PERIODS}
        selectedPeriodId={null}
        onSelectPeriod={jest.fn()}
        canViewSales
      />
    );

    const totalNode = getByTestId('inventory-sales-total-USD');
    expect(totalNode.props.children).toBe(MASKED_AMOUNT);
    expect(totalNode.props.accessibilityLabel).toBe('Hidden amount');

    const rowAmount = getByTestId('inventory-sale-amount-sale-usd-1');
    expect(rowAmount.props.children).toBe(MASKED_AMOUNT);
    expect(rowAmount.props.accessibilityLabel).toBe('Hidden amount');

    const rowCard = getByTestId('inventory-sale-row-sale-usd-1');
    expect(rowCard.props.accessibilityLabel).not.toContain('12.50');
    expect(rowCard.props.accessibilityLabel).toContain('Hidden amount');
  });

  it('enforces strict no-permission isolation with only the general area title and no cached rows or buttons', async () => {
    const { getByText, queryByTestId, queryByText } = await wrap(
      <InventorySalesScreen
        scopeKey="acct-1:ws-1"
        status="no-permission"
        sales={SALES}
        salesPeriods={PERIODS}
        selectedPeriodId={null}
        onSelectPeriod={jest.fn()}
        canViewSales={false}
        canCreateSales
        onOpenCheckout={jest.fn()}
        onToggleShowAmounts={jest.fn()}
      />
    );

    expect(getByText('Sales')).toBeTruthy();
    expect(getByText('No permission')).toBeTruthy();
    expect(queryByText('Coffee order')).toBeNull();
    expect(queryByTestId('inventory-sales-search')).toBeNull();
    expect(queryByTestId('inventory-sales-totals-card')).toBeNull();
    expect(queryByTestId('inventory-sales-checkout')).toBeNull();
    expect(queryByTestId('inventory-sales-toggle-amounts')).toBeNull();
  });

  it('defaults canViewSales to false when omitted and hides all sales data and controls', async () => {
    const { getByText, queryByTestId, queryByText } = await wrap(
      <InventorySalesScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        sales={SALES}
        salesPeriods={PERIODS}
        selectedPeriodId={null}
        onSelectPeriod={jest.fn()}
        canCreateSales
        onOpenCheckout={jest.fn()}
      />
    );

    expect(getByText('Sales')).toBeTruthy();
    expect(getByText('No permission')).toBeTruthy();
    expect(queryByText('Coffee order')).toBeNull();
    expect(queryByTestId('inventory-sales-search')).toBeNull();
    expect(queryByTestId('inventory-sales-period-select')).toBeNull();
    expect(queryByTestId('inventory-sales-totals-card')).toBeNull();
    expect(queryByTestId('inventory-sales-checkout')).toBeNull();
  });

  it('keeps the sales-period selector visible in loading, empty, and error states so the user is never trapped', async () => {
    const onSelectPeriod = jest.fn();
    const { getByTestId, rerender } = await wrap(
      <InventorySalesScreen
        scopeKey="acct-1:ws-1"
        status="empty"
        sales={[]}
        salesPeriods={PERIODS}
        selectedPeriodId="sp-1"
        onSelectPeriod={onSelectPeriod}
        canViewSales
      />
    );

    expect(getByTestId('inventory-sales-period-select')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <InventorySalesScreen
          scopeKey="acct-1:ws-1"
          status="loading"
          sales={[]}
          salesPeriods={PERIODS}
          selectedPeriodId="sp-1"
          onSelectPeriod={onSelectPeriod}
          canViewSales
        />
      </ThemeProvider>
    );
    expect(getByTestId('inventory-sales-period-select')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <InventorySalesScreen
          scopeKey="acct-1:ws-1"
          status="error"
          sales={[]}
          salesPeriods={PERIODS}
          selectedPeriodId="sp-1"
          onSelectPeriod={onSelectPeriod}
          canViewSales
        />
      </ThemeProvider>
    );
    expect(getByTestId('inventory-sales-period-select')).toBeTruthy();
  });

  it('does not open sale detail for rows that are not finished finance_invoice sales', async () => {
    const onSelectSale = jest.fn();
    const checkoutRow: InventorySaleSummary = {
      id: 'checkout-1',
      notice: 'Storefront order',
      paidAmount: '15.00',
      itemsCount: 1,
      totalQuantity: 1,
      owners: [],
      source: 'checkout_session',
      currency: 'USD',
    };

    const { getByTestId, queryByTestId } = await wrap(
      <InventorySalesScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        sales={[SALES[0]!, checkoutRow]}
        salesPeriods={PERIODS}
        selectedPeriodId={null}
        onSelectPeriod={jest.fn()}
        canViewSales
        onSelectSale={onSelectSale}
        selectedSaleId="checkout-1"
        selectedSaleState="ready"
      />
    );

    expect(queryByTestId('inventory-sale-detail-sheet')).toBeNull();
    await fireEvent.press(getByTestId('inventory-sale-row-checkout-1'));
    expect(onSelectSale).not.toHaveBeenCalled();

    await fireEvent.press(getByTestId('inventory-sale-row-sale-usd-1'));
    expect(onSelectSale).toHaveBeenCalledWith(SALES[0]);
  });

  it('renders loading, empty, error with retry, offline banner, and offline empty states', async () => {
    const onRetry = jest.fn();
    const { getByText, getByTestId, rerender } = await wrap(
      <InventorySalesScreen
        scopeKey="acct-1:ws-1"
        status="loading"
        sales={[]}
        salesPeriods={[]}
        selectedPeriodId={null}
        onSelectPeriod={jest.fn()}
        canViewSales
        onRetry={onRetry}
      />
    );

    expect(getByText('Sales')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <InventorySalesScreen
          scopeKey="acct-1:ws-1"
          status="error"
          sales={[]}
          salesPeriods={[]}
          selectedPeriodId={null}
          onSelectPeriod={jest.fn()}
          canViewSales
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider mode="light">
        <InventorySalesScreen
          scopeKey="acct-1:ws-1"
          status="empty"
          offline
          sales={[]}
          salesPeriods={[]}
          selectedPeriodId={null}
          onSelectPeriod={jest.fn()}
          canViewSales
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(getByText('You are offline')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <InventorySalesScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          offline
          sales={SALES.slice(0, 1)}
          salesPeriods={PERIODS}
          selectedPeriodId={null}
          onSelectPeriod={jest.fn()}
          canViewSales
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(getByTestId('screen-offline-banner')).toBeTruthy();
    expect(getByText('Coffee order')).toBeTruthy();
  });

  it('resets search query and closes open sale detail when scopeKey changes, and follows live permission props', async () => {
    const onCloseSaleDetail = jest.fn();
    const onOpenCheckout = jest.fn();

    const { getByTestId, queryByTestId, rerender } = await wrap(
      <InventorySalesScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        sales={SALES.slice(0, 1)}
        salesPeriods={PERIODS}
        selectedPeriodId={null}
        onSelectPeriod={jest.fn()}
        canViewSales
        canCreateSales
        onOpenCheckout={onOpenCheckout}
        selectedSaleId="sale-usd-1"
        selectedSaleState="loading"
        onCloseSaleDetail={onCloseSaleDetail}
      />
    );

    expect(getByTestId('inventory-sales-checkout')).toBeTruthy();
    await fireEvent.changeText(getByTestId('inventory-sales-search'), 'Coffee');

    await rerender(
      <ThemeProvider mode="light">
        <InventorySalesScreen
          scopeKey="acct-2:ws-2"
          status="ready"
          sales={[]}
          salesPeriods={[]}
          selectedPeriodId={null}
          onSelectPeriod={jest.fn()}
          canViewSales
          canCreateSales={false}
          onOpenCheckout={onOpenCheckout}
          selectedSaleId={null}
          onCloseSaleDetail={onCloseSaleDetail}
        />
      </ThemeProvider>
    );

    expect(onCloseSaleDetail).toHaveBeenCalled();
    expect(getByTestId('inventory-sales-search').props.value).toBe('');
    expect(queryByTestId('inventory-sales-checkout')).toBeNull();
  });

  it('closes an open sales-period picker sheet when scopeKey changes', async () => {
    const { getByTestId, rerender } = await wrap(
      <InventorySalesScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        sales={SALES.slice(0, 1)}
        salesPeriods={PERIODS}
        selectedPeriodId={null}
        onSelectPeriod={jest.fn()}
        canViewSales
      />
    );

    await fireEvent.press(getByTestId('inventory-sales-period-select'));
    expect(
      getByTestId('inventory-sales-period-select').props.accessibilityState
        .expanded
    ).toBe(true);

    await rerender(
      <ThemeProvider mode="light">
        <InventorySalesScreen
          scopeKey="acct-2:ws-2"
          status="ready"
          sales={[]}
          salesPeriods={[]}
          selectedPeriodId={null}
          onSelectPeriod={jest.fn()}
          canViewSales
        />
      </ThemeProvider>
    );

    expect(
      getByTestId('inventory-sales-period-select').props.accessibilityState
        .expanded
    ).toBe(false);
  });
});
