import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { InventoryProductsScreen } from './InventoryProductsScreen';
import {
  INVENTORY_SCAN_MAX_SEARCH_LENGTH,
  resolveInventoryScan,
  type InventoryProduct,
} from './types';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const PRODUCT: InventoryProduct = {
  id: 'p-1',
  name: 'Notebook',
  categoryName: 'Stationery',
  stockRows: [
    {
      id: 's-1',
      warehouseId: 'w-1',
      warehouseName: 'HQ',
      unitId: 'u-1',
      unitName: 'pcs',
      amount: 1400,
      minAmount: 5,
      price: 25000,
    },
  ],
};

describe('InventoryProductsScreen', () => {
  it('opens the filter sheet with distinct Status and Stock labels', async () => {
    const { getByTestId, getAllByText, getByText } = await wrap(
      <InventoryProductsScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        products={[PRODUCT]}
        categories={[{ id: 'c-1', name: 'Stationery' }]}
        warehouses={[{ id: 'w-1', name: 'HQ' }]}
        searchQuery=""
        onSearchChange={jest.fn()}
        statusFilter="active"
        categoryId={null}
        warehouseId={null}
        stockFilter="any"
        sortBy="newest"
        onFiltersChange={jest.fn()}
        canViewStock
        canManageCatalog={false}
        onSelectProduct={jest.fn()}
      />
    );

    await fireEvent.press(getByTestId('inventory-products-filters-button'));
    expect(getByTestId('inventory-filter-status')).toBeTruthy();
    expect(getByText('Status')).toBeTruthy();
    expect(getAllByText('Stock').length).toBe(1);
  });

  it('shows generic no-permission message instead of project management copy and supports VI locale', async () => {
    const { getByText, queryByText } = await wrap(
      <InventoryProductsScreen
        scopeKey="acct-1:ws-1"
        status="no-permission"
        locale="vi"
        products={[]}
        categories={[]}
        warehouses={[]}
        searchQuery=""
        onSearchChange={jest.fn()}
        statusFilter="active"
        categoryId={null}
        warehouseId={null}
        stockFilter="any"
        sortBy="newest"
        onFiltersChange={jest.fn()}
        onSelectProduct={jest.fn()}
      />
    );

    expect(getByText('Không có quyền truy cập')).toBeTruthy();
    expect(queryByText(/project management/i)).toBeNull();
  });

  it('hides filter button, create button, search field, and cached products when status is no-permission', async () => {
    const { getByText, queryByTestId, queryByText } = await wrap(
      <InventoryProductsScreen
        scopeKey="acct-1:ws-1"
        status="no-permission"
        products={[PRODUCT]}
        categories={[{ id: 'c-1', name: 'Stationery' }]}
        warehouses={[{ id: 'w-1', name: 'HQ' }]}
        searchQuery="Notebook"
        onSearchChange={jest.fn()}
        statusFilter="active"
        categoryId="c-1"
        warehouseId="w-1"
        stockFilter="low"
        sortBy="nameAsc"
        onFiltersChange={jest.fn()}
        canViewStock
        canManageCatalog
        onCreateProduct={jest.fn()}
        onSelectProduct={jest.fn()}
      />
    );

    expect(getByText('Products')).toBeTruthy();
    expect(getByText('No permission')).toBeTruthy();
    expect(queryByTestId('inventory-products-filters-button')).toBeNull();
    expect(queryByTestId('inventory-products-create')).toBeNull();
    expect(queryByTestId('inventory-products-search')).toBeNull();
    expect(queryByTestId('inventory-products-filter-sheet')).toBeNull();
    expect(queryByText('Notebook')).toBeNull();
  });

  it('closes the open filter sheet when scopeKey changes', async () => {
    const { getByTestId, queryByTestId, rerender } = await wrap(
      <InventoryProductsScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        products={[PRODUCT]}
        categories={[{ id: 'c-1', name: 'Stationery' }]}
        warehouses={[{ id: 'w-1', name: 'HQ' }]}
        searchQuery=""
        onSearchChange={jest.fn()}
        statusFilter="active"
        categoryId={null}
        warehouseId={null}
        stockFilter="any"
        sortBy="newest"
        onFiltersChange={jest.fn()}
        canViewStock
        canManageCatalog
        onSelectProduct={jest.fn()}
      />
    );

    await fireEvent.press(getByTestId('inventory-products-filters-button'));
    expect(getByTestId('inventory-products-filter-sheet')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <InventoryProductsScreen
          scopeKey="acct-2:ws-2"
          status="ready"
          products={[]}
          categories={[]}
          warehouses={[]}
          searchQuery=""
          onSearchChange={jest.fn()}
          statusFilter="active"
          categoryId={null}
          warehouseId={null}
          stockFilter="any"
          sortBy="newest"
          onFiltersChange={jest.fn()}
          canViewStock
          canManageCatalog
          onSelectProduct={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(queryByTestId('inventory-products-filter-sheet')).toBeNull();
  });

  it('accepts only https product links and rejects http or non-product URI schemes without global URL', () => {
    expect(
      resolveInventoryScan(
        'https://tuturuuu.com/inventory/products/123E4567-E89B-12D3-A456-426614174000'
      )
    ).toEqual({
      kind: 'product',
      productId: '123e4567-e89b-12d3-a456-426614174000',
    });
    expect(
      resolveInventoryScan(
        'http://tuturuuu.com/inventory/products/123E4567-E89B-12D3-A456-426614174000'
      )
    ).toEqual({ kind: 'unsupported' });
    expect(
      resolveInventoryScan('otpauth://totp/Example:alice?secret=ABC')
    ).toEqual({
      kind: 'unsupported',
    });
    expect(
      resolveInventoryScan('a'.repeat(INVENTORY_SCAN_MAX_SEARCH_LENGTH + 1))
    ).toEqual({ kind: 'unsupported' });
    expect(resolveInventoryScan('Notebook A5')).toEqual({
      kind: 'search',
      query: 'Notebook A5',
    });
  });
});
