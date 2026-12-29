import React from 'react';
import { render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { InventoryOverviewScreen } from './InventoryOverviewScreen';
import type { InventoryProduct } from './types';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const LOW_STOCK_PRODUCT: InventoryProduct = {
  id: 'p-1',
  name: 'Notebook',
  stockRows: [
    {
      id: 's-1',
      warehouseId: 'w-1',
      warehouseName: 'HQ',
      unitId: 'u-1',
      unitName: 'pcs',
      amount: 2,
      minAmount: 5,
      price: 25000,
    },
  ],
};

describe('InventoryOverviewScreen', () => {
  it('formats stock metrics and snapshot timestamp in Vietnamese locale without raw UTC ISO string', async () => {
    const rawTimestamp = '2026-12-25T10:15:00Z';
    const { getByTestId, getByText } = await wrap(
      <InventoryOverviewScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        locale="vi"
        stockHealth={{
          status: 'ready',
          activeProducts: 1250,
          lowStockRows: 3,
          outOfStockRows: 1,
          unlimitedRows: 2,
          asOfUtc: rawTimestamp,
        }}
        pendingOfflineCount={2}
        lowStockProducts={[]}
        onOpenProducts={jest.fn()}
        onOpenManage={jest.fn()}
        onOpenAuditLogs={jest.fn()}
        onSelectProduct={jest.fn()}
      />
    );

    expect(getByText('1.250')).toBeTruthy();
    expect(getByTestId('inventory-health-as-of').props.children).not.toContain(
      rawTimestamp
    );
  });

  it('renders generic no-permission description', async () => {
    const { getByText, queryByText } = await wrap(
      <InventoryOverviewScreen
        scopeKey="acct-1:ws-1"
        status="no-permission"
        stockHealth={{ status: 'denied' }}
        lowStockProducts={[]}
        onOpenProducts={jest.fn()}
        onOpenManage={jest.fn()}
        onOpenAuditLogs={jest.fn()}
        onSelectProduct={jest.fn()}
      />
    );

    expect(getByText('No permission')).toBeTruthy();
    expect(queryByText(/project management/i)).toBeNull();
  });

  it('requires scopeKey and switches cleanly between scopes', async () => {
    const { getByText, queryByText, rerender } = await wrap(
      <InventoryOverviewScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        stockHealth={{
          status: 'ready',
          activeProducts: 12,
          lowStockRows: 1,
          outOfStockRows: 0,
          unlimitedRows: 0,
        }}
        lowStockProducts={[LOW_STOCK_PRODUCT]}
        canAdjustStock
        onOpenProducts={jest.fn()}
        onOpenManage={jest.fn()}
        onOpenAuditLogs={jest.fn()}
        onSelectProduct={jest.fn()}
        onAdjustStock={jest.fn()}
      />
    );

    expect(getByText('Notebook')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <InventoryOverviewScreen
          scopeKey="acct-2:ws-2"
          status="ready"
          stockHealth={{
            status: 'ready',
            activeProducts: 0,
            lowStockRows: 0,
            outOfStockRows: 0,
            unlimitedRows: 0,
          }}
          lowStockProducts={[]}
          canAdjustStock={false}
          onOpenProducts={jest.fn()}
          onOpenManage={jest.fn()}
          onOpenAuditLogs={jest.fn()}
          onSelectProduct={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(queryByText('Notebook')).toBeNull();
    expect(getByText('No low-stock products right now.')).toBeTruthy();
  });
});
