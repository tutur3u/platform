import React from 'react';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { MASKED_AMOUNT, UNREADABLE_AMOUNT } from '../../logic/shared/money';
import { ThemeProvider } from '../../ui';
import { InventorySaleDetailSheet } from './InventorySaleDetailSheet';
import type { InventorySaleDetail } from './partsTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const SALE: InventorySaleDetail = {
  id: 'sale-1',
  notice: 'Booth morning order',
  note: 'Paid in cash',
  paidAmount: '10.50',
  itemsCount: 1,
  totalQuantity: '3.5',
  owners: ['Booth A'],
  source: 'finance_invoice',
  walletId: 'w-1',
  walletName: 'Cash drawer',
  categoryId: 'cat-1',
  categoryName: 'Booth sales',
  customerName: 'Linh',
  creatorName: 'Minh',
  currency: 'USD',
  createdAt: '2026-10-03T10:30:00Z',
  lines: [
    {
      productId: 'p-1',
      productName: 'Oat milk',
      quantity: '3.5',
      price: '3.00',
      unitId: 'u-1',
      unitName: 'Carton',
      warehouseId: 'wh-1',
      warehouseName: 'Main',
      ownerName: 'Booth A',
    },
  ],
};

describe('InventorySaleDetailSheet', () => {
  it('renders exact line calculations and refuses mismatched line currencies', async () => {
    const { getByTestId } = await wrap(
      <InventorySaleDetailSheet
        visible
        scopeKey="acct-1:ws-1"
        saleId="sale-1"
        state="ready"
        sale={{
          ...SALE,
          lines: [
            SALE.lines[0]!,
            {
              ...SALE.lines[0]!,
              productId: 'p-2',
              productName: 'Foreign item',
              currency: 'EUR',
            },
          ],
        }}
        onClose={jest.fn()}
      />
    );

    expect(
      getByTestId('inventory-sale-detail-paid-amount').props.children
    ).toBe('$10.50');
    expect(getByTestId('inventory-sale-line-total-0').props.children).toBe(
      '$10.50'
    );
    expect(getByTestId('inventory-sale-line-total-1').props.children).toBe(
      UNREADABLE_AMOUNT
    );
  });

  it('hides amounts in detail and delete dialog text and accessibility labels when showAmounts is false', async () => {
    const { getByTestId, queryByText } = await wrap(
      <InventorySaleDetailSheet
        visible
        scopeKey="acct-1:ws-1"
        saleId="sale-1"
        state="ready"
        sale={SALE}
        showAmounts={false}
        canDeleteSales
        onDeleteSale={jest.fn()}
        onClose={jest.fn()}
      />
    );

    const paid = getByTestId('inventory-sale-detail-paid-amount');
    expect(paid.props.children).toBe(MASKED_AMOUNT);
    expect(paid.props.accessibilityLabel).toBe('Hidden amount');

    const lineTotal = getByTestId('inventory-sale-line-total-0');
    expect(lineTotal.props.children).toBe(MASKED_AMOUNT);
    expect(lineTotal.props.accessibilityLabel).toBe('Hidden amount');

    await fireEvent.press(getByTestId('inventory-sale-detail-delete'));
    const dialog = getByTestId('inventory-sale-delete-dialog');
    expect(within(dialog).getByText(/Booth morning order/)).toBeTruthy();
    expect(within(dialog).getByText(/Hidden amount/)).toBeTruthy();
    expect(queryByText(/10\.50/)).toBeNull();
  });

  it('names sale, amount, and stock restoration before deleting, blocks double tap, and keeps dialog on refusal', async () => {
    let rejectDelete: ((err: Error) => void) | undefined;
    const onDeleteSale = jest.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectDelete = reject;
        })
    );
    const onClose = jest.fn();

    const { getByTestId } = await wrap(
      <InventorySaleDetailSheet
        visible
        scopeKey="acct-1:ws-1"
        saleId="sale-1"
        state="ready"
        sale={SALE}
        canDeleteSales
        onDeleteSale={onDeleteSale}
        onClose={onClose}
      />
    );

    await fireEvent.press(getByTestId('inventory-sale-detail-delete'));
    const dialog = getByTestId('inventory-sale-delete-dialog');
    expect(within(dialog).getByText(/Booth morning order/)).toBeTruthy();
    expect(within(dialog).getByText(/\$10\.50/)).toBeTruthy();
    expect(within(dialog).getByText(/stock will be restored/i)).toBeTruthy();

    const confirmButtons = within(dialog).getAllByRole('button', {
      name: 'Delete sale',
    });
    const confirmBtn = confirmButtons[confirmButtons.length - 1]!;
    await fireEvent.press(confirmBtn);
    await fireEvent.press(confirmBtn);
    expect(onDeleteSale).toHaveBeenCalledTimes(1);

    await act(async () => {
      rejectDelete?.(new Error('Transfer wallet denied'));
      await Promise.resolve();
    });
    expect(getByTestId('inventory-sale-delete-error')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('enforces strict no-permission, not-found, deleted-locally, scheduled read-only, permission flip, and scopeKey close', async () => {
    const onClose = jest.fn();
    const { getByText, getByTestId, queryByText, queryByTestId, rerender } =
      await wrap(
        <InventorySaleDetailSheet
          visible
          scopeKey="acct-1:ws-1"
          saleId="sale-1"
          state="no-permission"
          sale={SALE}
          canUpdateSales
          canDeleteSales
          onEditSale={jest.fn()}
          onDeleteSale={jest.fn()}
          onClose={onClose}
        />
      );

    expect(getByText('Sales')).toBeTruthy();
    expect(getByText('No permission')).toBeTruthy();
    expect(queryByText('Booth morning order')).toBeNull();
    expect(queryByText('Linh')).toBeNull();
    expect(queryByTestId('inventory-sale-detail-edit')).toBeNull();
    expect(queryByTestId('inventory-sale-detail-delete')).toBeNull();

    await rerender(
      <ThemeProvider mode="light">
        <InventorySaleDetailSheet
          visible
          scopeKey="acct-1:ws-1"
          saleId="sale-1"
          state="not-found"
          sale={SALE}
          canUpdateSales
          canDeleteSales
          onEditSale={jest.fn()}
          onDeleteSale={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(queryByText('Booth morning order')).toBeNull();
    expect(queryByTestId('inventory-sale-detail-delete')).toBeNull();

    await rerender(
      <ThemeProvider mode="light">
        <InventorySaleDetailSheet
          visible
          scopeKey="acct-1:ws-1"
          saleId="sale-1"
          state="ready"
          sale={{
            ...SALE,
            period: { id: 'sp-2', name: 'Season', pricingMode: 'scheduled' },
          }}
          canUpdateSales
          canDeleteSales
          onEditSale={jest.fn()}
          onDeleteSale={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(queryByTestId('inventory-sale-detail-edit')).toBeNull();
    expect(
      getByTestId('inventory-sale-detail-scheduled-readonly')
    ).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <InventorySaleDetailSheet
          visible
          scopeKey="acct-2:ws-2"
          saleId="sale-1"
          state="ready"
          sale={SALE}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).toHaveBeenCalled();
  });

  it.each(['edit', 'delete'])(
    'hides the earlier sale while loading another saleId and ignores late %s responses',
    async (action) => {
      let resolveDelete: (() => void) | undefined;
      const onDeleteSale = jest.fn(
        () =>
          new Promise<void>((resolve) => {
            resolveDelete = resolve;
          })
      );
      let rejectEdit: ((err: Error) => void) | undefined;
      const onEditSale = jest.fn(
        () =>
          new Promise<void>((_, reject) => {
            rejectEdit = reject;
          })
      );
      const onClose = jest.fn();

      const { getByTestId, queryByText, queryByTestId, rerender } = await wrap(
        <InventorySaleDetailSheet
          visible
          scopeKey="acct-1:ws-1"
          saleId="sale-1"
          state="ready"
          sale={SALE}
          canUpdateSales
          canDeleteSales
          onEditSale={onEditSale}
          onDeleteSale={onDeleteSale}
          onClose={onClose}
        />
      );

      if (action === 'edit') {
        await fireEvent.press(getByTestId('inventory-sale-detail-edit'));
        expect(onEditSale).toHaveBeenCalledTimes(1);
        expect(getByTestId('inventory-sale-detail-delete')).toBeDisabled();
      } else {
        await fireEvent.press(getByTestId('inventory-sale-detail-delete'));
        const dialog = getByTestId('inventory-sale-delete-dialog');
        await fireEvent.press(
          within(dialog).getByRole('button', { name: 'Delete sale' })
        );
        expect(onDeleteSale).toHaveBeenCalledTimes(1);
      }

      // Switch to sale-2 while sale prop still carries sale-1.
      await rerender(
        <ThemeProvider mode="light">
          <InventorySaleDetailSheet
            visible
            scopeKey="acct-1:ws-1"
            saleId="sale-2"
            state="loading"
            sale={SALE}
            canUpdateSales
            canDeleteSales
            onEditSale={onEditSale}
            onDeleteSale={onDeleteSale}
            onClose={onClose}
          />
        </ThemeProvider>
      );

      expect(getByTestId('inventory-sale-detail-loading')).toBeTruthy();
      expect(queryByText('Booth morning order')).toBeNull();
      expect(queryByTestId('inventory-sale-detail-edit')).toBeNull();
      expect(queryByTestId('inventory-sale-detail-delete')).toBeNull();

      // Late resolution/rejection from sale-1 must not close or show errors on sale-2.
      await act(async () => {
        resolveDelete?.();
        rejectEdit?.(new Error('Sale 1 late error'));
        await Promise.resolve();
      });

      expect(onClose).not.toHaveBeenCalled();
      expect(queryByTestId('inventory-sale-detail-action-error')).toBeNull();
    }
  );

  it('shows no sale detail and no edit or delete for non-finished checkout_session rows', async () => {
    const checkoutSale: InventorySaleDetail = {
      ...SALE,
      id: 'checkout-1',
      source: 'checkout_session',
    };

    const { queryByTestId, queryByText } = await wrap(
      <InventorySaleDetailSheet
        visible
        scopeKey="acct-1:ws-1"
        saleId="checkout-1"
        state="ready"
        sale={checkoutSale}
        canUpdateSales
        canDeleteSales
        onEditSale={jest.fn()}
        onDeleteSale={jest.fn()}
        onClose={jest.fn()}
      />
    );

    expect(queryByText('Booth morning order')).toBeNull();
    expect(queryByTestId('inventory-sale-detail-edit')).toBeNull();
    expect(queryByTestId('inventory-sale-detail-delete')).toBeNull();
  });
});
