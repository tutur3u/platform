import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { InventoryProductEditorScreen } from './InventoryProductEditorScreen';
import { parseInventoryStockRows } from './InventoryStockRowsEditor';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const BASE_PROPS = {
  scopeKey: 'acct-1:ws-1',
  status: 'ready' as const,
  currency: 'USD',
  categories: [{ id: 'cat-1', name: 'Books' }],
  owners: [{ id: 'own-1', name: 'Main' }],
  manufacturers: [],
  financeCategories: [],
  warehouses: [{ id: 'w-1', name: 'HQ' }],
  units: [{ id: 'u-1', name: 'pcs' }],
};

describe('InventoryProductEditorScreen', () => {
  it('hides stock rows and omits stockRows when editing an existing product even with canAdjustStock', async () => {
    const onSaveProduct = jest.fn();
    const { getByTestId, queryByTestId } = await wrap(
      <InventoryProductEditorScreen
        {...BASE_PROPS}
        canAdjustStock
        initialProduct={{
          id: 'p-1',
          name: 'Notebook',
          categoryId: 'cat-1',
          ownerId: 'own-1',
          archived: true,
          stockRows: [
            {
              id: 's-1',
              warehouseId: 'w-1',
              warehouseName: 'HQ',
              unitId: 'u-1',
              unitName: 'pcs',
              amount: 12,
              minAmount: 2,
              price: 25000,
            },
          ],
        }}
        onSaveProduct={onSaveProduct}
      />
    );

    expect(queryByTestId('inventory-editor-stock-section')).toBeNull();
    await fireEvent.press(getByTestId('inventory-editor-save'));
    expect(onSaveProduct).toHaveBeenCalledTimes(1);
    const saved = onSaveProduct.mock.calls[0][0];
    expect(saved.stockRows).toBeUndefined();
    expect(saved.archived).toBe(true);
  });

  it('defaults newly added stock rows to 0 and preserves stock edits across prop refresh', async () => {
    const onSaveProduct = jest.fn();
    const { getByTestId, rerender } = await wrap(
      <InventoryProductEditorScreen
        {...BASE_PROPS}
        scopeKey="acct-1:ws-1"
        canAdjustStock
        onSaveProduct={onSaveProduct}
      />
    );

    await fireEvent.changeText(getByTestId('inventory-editor-name'), 'Pencil');
    await fireEvent.press(getByTestId('inventory-editor-add-stock-row'));
    expect(getByTestId('inventory-stock-row-amount-0').props.value).toBe('0');
    expect(getByTestId('inventory-stock-row-min-0').props.value).toBe('0');

    await fireEvent.changeText(
      getByTestId('inventory-stock-row-amount-0'),
      '7'
    );
    await rerender(
      <ThemeProvider mode="light">
        <InventoryProductEditorScreen
          {...BASE_PROPS}
          scopeKey="acct-1:ws-1"
          canAdjustStock
          onSaveProduct={onSaveProduct}
        />
      </ThemeProvider>
    );
    expect(getByTestId('inventory-stock-row-amount-0').props.value).toBe('7');
  });

  it('allows fractional stock and Vietnamese comma decimals in stockFirst mode while rejecting negative values', async () => {
    const onSaveStockOnly = jest.fn();
    const { getByTestId, getByText } = await wrap(
      <InventoryProductEditorScreen
        {...BASE_PROPS}
        locale="vi"
        stockFirst
        canAdjustStock
        initialProduct={{
          id: 'p-1',
          name: 'Coffee Beans',
          categoryId: 'cat-1',
          ownerId: 'own-1',
          stockRows: [
            {
              id: 's-1',
              warehouseId: 'w-1',
              warehouseName: 'HQ',
              unitId: 'u-1',
              unitName: 'kg',
              amount: 2,
              minAmount: 1,
              price: 120000,
            },
          ],
        }}
        onSaveStockOnly={onSaveStockOnly}
      />
    );

    expect(getByTestId('inventory-stock-row-amount-0').props.keyboardType).toBe(
      'decimal-pad'
    );
    await fireEvent.changeText(
      getByTestId('inventory-stock-row-amount-0'),
      '-2'
    );
    await fireEvent.press(getByTestId('inventory-editor-save'));
    expect(onSaveStockOnly).not.toHaveBeenCalled();
    expect(getByTestId('inventory-editor-validation-error')).toBeTruthy();

    await fireEvent.changeText(
      getByTestId('inventory-stock-row-amount-0'),
      '2,5'
    );
    await fireEvent.changeText(
      getByTestId('inventory-stock-row-price-0'),
      '12,50'
    );
    await fireEvent.press(getByTestId('inventory-editor-save'));
    expect(onSaveStockOnly).toHaveBeenCalledWith([
      expect.objectContaining({
        amount: 2.5,
        minAmount: 1,
        price: 12.5,
      }),
    ]);

    const negativeMin = parseInventoryStockRows(
      [
        {
          key: 'r-1',
          warehouseId: 'w-1',
          unitId: 'u-1',
          amount: '5',
          minAmount: '-1',
          price: '10',
        },
      ],
      {
        validationError: 'invalid',
        priceRequired: 'price',
        wholeNumber: 'whole',
        numberInvalid: 'bad number',
      }
    );
    expect(negativeMin.error).toBe('bad number');
    expect(getByText('Điều chỉnh tồn kho')).toBeTruthy();
  });

  it('resets typed text and validation errors when scopeKey changes and stays read-only without canManage', async () => {
    const { getByTestId, queryByTestId, rerender } = await wrap(
      <InventoryProductEditorScreen
        {...BASE_PROPS}
        scopeKey="acct-1:ws-1"
        canManage
        onSaveProduct={jest.fn()}
      />
    );

    await fireEvent.changeText(
      getByTestId('inventory-editor-name'),
      'Draft Name'
    );
    await rerender(
      <ThemeProvider mode="light">
        <InventoryProductEditorScreen
          {...BASE_PROPS}
          scopeKey="acct-2:ws-2"
          canManage={false}
          onSaveProduct={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(getByTestId('inventory-editor-name').props.value).toBe('');
    expect(getByTestId('inventory-editor-name').props.editable).toBe(false);
    expect(queryByTestId('inventory-editor-save')).toBeNull();
  });

  it('reads EN/VI VND and USD stock prices via shared reader, refuses ambiguous values, and saves stored fractional rows unchanged in VI', async () => {
    const onSaveStockOnly = jest.fn();
    const { getByTestId, rerender } = await wrap(
      <InventoryProductEditorScreen
        {...BASE_PROPS}
        scopeKey="acct-1:ws-vi-usd"
        locale="vi"
        currency="USD"
        stockFirst
        canAdjustStock
        initialProduct={{
          id: 'p-stored',
          name: 'Coffee',
          categoryId: 'cat-1',
          ownerId: 'own-1',
          stockRows: [
            {
              id: 's-1',
              warehouseId: 'w-1',
              warehouseName: 'HQ',
              unitId: 'u-1',
              unitName: 'kg',
              amount: 2.5,
              minAmount: 0.5,
              price: 100.5,
            },
          ],
        }}
        onSaveStockOnly={onSaveStockOnly}
      />
    );

    // Stored fractional numbers open with Vietnamese comma and save back unchanged.
    expect(getByTestId('inventory-stock-row-amount-0').props.value).toBe('2,5');
    expect(getByTestId('inventory-stock-row-min-0').props.value).toBe('0,5');
    expect(getByTestId('inventory-stock-row-price-0').props.value).toBe(
      '100,5'
    );
    await fireEvent.press(getByTestId('inventory-editor-save'));
    expect(onSaveStockOnly).toHaveBeenLastCalledWith([
      expect.objectContaining({ amount: 2.5, minAmount: 0.5, price: 100.5 }),
    ]);

    for (const [locale, currency, priceInputs] of [
      [
        'en',
        'VND',
        [
          ['50.000', 50000],
          ['50,000', 50000],
        ],
      ],
      [
        'vi',
        'VND',
        [
          ['50.000', 50000],
          ['50,000', 50000],
        ],
      ],
      [
        'en',
        'USD',
        [
          ['100.50', 100.5],
          ['100,50', 100.5],
          ['1.250,50', 1250.5],
          ['1,250.50', 1250.5],
        ],
      ],
      [
        'vi',
        'USD',
        [
          ['100.50', 100.5],
          ['100,50', 100.5],
          ['1.250,50', 1250.5],
          ['1,250.50', 1250.5],
        ],
      ],
    ] as const) {
      await rerender(
        <ThemeProvider mode="light">
          <InventoryProductEditorScreen
            {...BASE_PROPS}
            scopeKey={`acct-${locale}-${currency}`}
            locale={locale}
            currency={currency}
            stockFirst
            canAdjustStock
            initialProduct={{
              id: 'p-1',
              name: 'Coffee',
              categoryId: 'cat-1',
              ownerId: 'own-1',
              stockRows: [
                {
                  id: 's-1',
                  warehouseId: 'w-1',
                  warehouseName: 'HQ',
                  unitId: 'u-1',
                  unitName: 'kg',
                  amount: 1,
                  minAmount: 0,
                  price: 10,
                },
              ],
            }}
            onSaveStockOnly={onSaveStockOnly}
          />
        </ThemeProvider>
      );
      for (const [rawPrice, expectedPrice] of priceInputs) {
        await fireEvent.changeText(
          getByTestId('inventory-stock-row-price-0'),
          rawPrice
        );
        await fireEvent.press(getByTestId('inventory-editor-save'));
        expect(onSaveStockOnly).toHaveBeenLastCalledWith([
          expect.objectContaining({ price: expectedPrice }),
        ]);
      }
    }

    // Ambiguous 1.250 in USD EN and 1,000 in USD VI are refused.
    const countBefore = onSaveStockOnly.mock.calls.length;
    await fireEvent.changeText(
      getByTestId('inventory-stock-row-price-0'),
      '1,000'
    );
    await fireEvent.press(getByTestId('inventory-editor-save'));
    expect(onSaveStockOnly).toHaveBeenCalledTimes(countBefore);
  });

  it('shows only the general area title and hides mode titles and inputs when status is no-permission', async () => {
    const { getByText, queryByTestId, queryByText } = await wrap(
      <InventoryProductEditorScreen
        {...BASE_PROPS}
        status="no-permission"
        stockFirst
        canManage
        canAdjustStock
        initialProduct={{
          id: 'p-1',
          name: 'Notebook',
          categoryId: 'cat-1',
          ownerId: 'own-1',
          stockRows: [],
        }}
        onSaveProduct={jest.fn()}
        onSaveStockOnly={jest.fn()}
      />
    );

    expect(getByText('Products')).toBeTruthy();
    expect(getByText('No permission')).toBeTruthy();
    expect(queryByText('Adjust stock')).toBeNull();
    expect(queryByText('Edit product')).toBeNull();
    expect(queryByText('Notebook')).toBeNull();
    expect(queryByTestId('inventory-editor-name')).toBeNull();
    expect(queryByTestId('inventory-editor-save')).toBeNull();
  });

  it('closes open picker sheets, unlocks save, and ignores late rejection when scopeKey changes', async () => {
    let rejectSave: ((err: Error) => void) | undefined;
    const onSaveProduct = jest.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectSave = reject;
        })
    );
    const onSaveError = jest.fn();

    const { getByTestId, queryByTestId, rerender } = await wrap(
      <InventoryProductEditorScreen
        {...BASE_PROPS}
        scopeKey="acct-1:ws-1"
        canManage
        initialProduct={{
          id: 'p-1',
          name: 'Notebook',
          categoryId: 'cat-1',
          ownerId: 'own-1',
          stockRows: [],
        }}
        onSaveProduct={onSaveProduct}
        onSaveError={onSaveError}
      />
    );

    await fireEvent.press(getByTestId('inventory-editor-owner'));
    expect(
      getByTestId('inventory-editor-owner').props.accessibilityState.expanded
    ).toBe(true);

    await fireEvent.press(getByTestId('inventory-editor-save'));
    expect(onSaveProduct).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider mode="light">
        <InventoryProductEditorScreen
          {...BASE_PROPS}
          scopeKey="acct-2:ws-2"
          canManage
          initialProduct={null}
          onSaveProduct={onSaveProduct}
          onSaveError={onSaveError}
        />
      </ThemeProvider>
    );

    expect(
      getByTestId('inventory-editor-owner').props.accessibilityState.expanded
    ).toBe(false);

    await act(async () => {
      rejectSave?.(new Error('Stale product save error'));
      await Promise.resolve();
    });

    expect(onSaveError).not.toHaveBeenCalled();
    expect(queryByTestId('screen-error-banner')).toBeNull();
  });
});
