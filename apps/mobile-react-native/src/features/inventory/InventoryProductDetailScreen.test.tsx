import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { InventoryProductDetailScreen } from './InventoryProductDetailScreen';
import { formatInventoryMoney } from './formatters';
import type { InventoryProduct } from './types';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const PRODUCT: InventoryProduct = {
  id: 'p-1',
  name: 'Notebook',
  categoryName: 'Stationery',
  ownerName: 'Main',
  stockRows: [
    {
      id: 's-1',
      warehouseId: 'w-1',
      warehouseName: 'HQ',
      unitId: 'u-1',
      unitName: 'pcs',
      amount: 1200,
      minAmount: 5,
      price: 1234.5,
    },
  ],
};

describe('InventoryProductDetailScreen', () => {
  it('hides edit, delete, and adjust stock actions when notFound is true', async () => {
    const { queryByTestId, getByText } = await wrap(
      <InventoryProductDetailScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        notFound
        workspaceCurrency="USD"
        product={PRODUCT}
        canManageCatalog
        canViewStock
        canAdjustStock
        onEdit={jest.fn()}
        onDelete={jest.fn()}
        onAdjustStock={jest.fn()}
      />
    );

    expect(getByText('This product is no longer available')).toBeTruthy();
    expect(queryByTestId('inventory-detail-edit')).toBeNull();
    expect(queryByTestId('inventory-detail-delete')).toBeNull();
    expect(queryByTestId('inventory-detail-adjust-stock')).toBeNull();
  });

  it('formats non-VND currency with Vietnamese separators when locale is vi', async () => {
    expect(formatInventoryMoney(1234.5, 'USD', 'vi')).toBe('$1.234,50');
    expect(formatInventoryMoney(1234.5, 'USD', 'en')).toBe('$1,234.50');
    expect(formatInventoryMoney(25000, 'VND', 'vi')).toBe('25.000 \u20ab');

    const { getByText } = await wrap(
      <InventoryProductDetailScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        locale="vi"
        workspaceCurrency="USD"
        product={PRODUCT}
        canViewStock
      />
    );

    expect(getByText('$1.234,50')).toBeTruthy();
  });

  it('keeps delete dialog open while awaiting onDelete and shows error on rejection', async () => {
    const onDelete = jest.fn().mockRejectedValue(new Error('Delete refused'));
    const { getByTestId, getAllByText } = await wrap(
      <InventoryProductDetailScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        workspaceCurrency="USD"
        product={PRODUCT}
        canManageCatalog
        onDelete={onDelete}
      />
    );

    await fireEvent.press(getByTestId('inventory-detail-delete'));
    const deleteButtons = getAllByText('Delete');
    await fireEvent.press(deleteButtons[deleteButtons.length - 1]!);
    expect(onDelete).toHaveBeenCalledWith(PRODUCT);
    expect(getByTestId('inventory-detail-delete-error')).toBeTruthy();
  });

  it('shows only the general area title and hides product name, header actions, and details when status is no-permission', async () => {
    const { getByText, queryByTestId, queryByText } = await wrap(
      <InventoryProductDetailScreen
        scopeKey="acct-1:ws-1"
        status="no-permission"
        workspaceCurrency="USD"
        product={PRODUCT}
        canManageCatalog
        canViewStock
        canReadStockDetail
        canAdjustStock
        onEdit={jest.fn()}
        onDelete={jest.fn()}
        onAdjustStock={jest.fn()}
      />
    );

    expect(getByText('Product details')).toBeTruthy();
    expect(getByText('No permission')).toBeTruthy();
    expect(queryByText('Notebook')).toBeNull();
    expect(queryByTestId('inventory-detail-edit')).toBeNull();
    expect(queryByTestId('inventory-detail-delete')).toBeNull();
    expect(queryByTestId('inventory-detail-adjust-stock')).toBeNull();
    expect(queryByTestId('inventory-detail-stock-row-s-1')).toBeNull();
  });

  it('closes open delete dialog and ignores late delete rejection when scopeKey changes', async () => {
    let rejectDelete: ((err: Error) => void) | undefined;
    const onDelete = jest.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectDelete = reject;
        })
    );
    const onDeleteError = jest.fn();

    const { getByTestId, getAllByText, queryByTestId, rerender } = await wrap(
      <InventoryProductDetailScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        workspaceCurrency="USD"
        product={PRODUCT}
        canManageCatalog
        onDelete={onDelete}
        onDeleteError={onDeleteError}
      />
    );

    await fireEvent.press(getByTestId('inventory-detail-delete'));
    const deleteButtons = getAllByText('Delete');
    await fireEvent.press(deleteButtons[deleteButtons.length - 1]!);
    expect(getByTestId('inventory-detail-delete-dialog')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <InventoryProductDetailScreen
          scopeKey="acct-2:ws-2"
          status="ready"
          workspaceCurrency="USD"
          product={null}
          canManageCatalog
          onDelete={onDelete}
          onDeleteError={onDeleteError}
        />
      </ThemeProvider>
    );

    expect(queryByTestId('inventory-detail-delete-dialog')).toBeNull();

    await act(async () => {
      rejectDelete?.(new Error('Stale product delete error'));
      await Promise.resolve();
    });

    expect(onDeleteError).not.toHaveBeenCalled();
    expect(queryByTestId('screen-error-banner')).toBeNull();
  });
});
