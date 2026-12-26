import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { InventoryManageScreen } from './InventoryManageScreen';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

describe('InventoryManageScreen', () => {
  it('creates, edits, and awaits delete with error handling in a catalog section', async () => {
    const onSaveItem = jest.fn().mockResolvedValue(undefined);
    const onDeleteItem = jest
      .fn()
      .mockRejectedValue(new Error('Cannot remove'));
    const { getByTestId, getAllByText } = await wrap(
      <InventoryManageScreen
        status="ready"
        scopeKey="acct-1:ws-1"
        section="categories"
        items={[{ id: 'c-1', name: 'Books' }]}
        canManageSetup
        onSaveItem={onSaveItem}
        onDeleteItem={onDeleteItem}
      />
    );

    await fireEvent.press(getByTestId('inventory-manage-create'));
    await fireEvent.changeText(
      getByTestId('inventory-manage-name-input'),
      'Drinks'
    );
    await fireEvent.press(getByTestId('inventory-manage-save'));
    expect(onSaveItem).toHaveBeenCalledWith('categories', {
      id: undefined,
      name: 'Drinks',
    });

    await fireEvent.press(getByTestId('inventory-manage-delete-c-1'));
    const deleteLabels = getAllByText('Delete');
    await fireEvent.press(deleteLabels[deleteLabels.length - 1]!);
    expect(onDeleteItem).toHaveBeenCalledWith('categories', {
      id: 'c-1',
      name: 'Books',
    });
    expect(getByTestId('inventory-manage-delete-error')).toBeTruthy();
  });

  it('clears search and active sheet when scopeKey changes and renders VI locale', async () => {
    const { getByTestId, getByText, rerender } = await wrap(
      <InventoryManageScreen
        status="ready"
        locale="vi"
        scopeKey="acct-1:ws-1"
        section="warehouses"
        items={[{ id: 'w-1', name: 'Kho A' }]}
        canManageSetup
        onSaveItem={jest.fn()}
      />
    );

    await fireEvent.changeText(getByTestId('inventory-manage-search'), 'Kho');
    await rerender(
      <ThemeProvider mode="light">
        <InventoryManageScreen
          status="ready"
          locale="vi"
          scopeKey="acct-2:ws-2"
          section="warehouses"
          items={[{ id: 'w-1', name: 'Kho A' }]}
          canManageSetup
          onSaveItem={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(getByTestId('inventory-manage-search').props.value).toBe('');
    expect(getByText('Kho hàng')).toBeTruthy();
  });

  it('shows only general area title and hides create button, search, and cached items when status is no-permission', async () => {
    const { getByText, queryByTestId, queryByText } = await wrap(
      <InventoryManageScreen
        status="no-permission"
        scopeKey="acct-1:ws-1"
        section="warehouses"
        items={[{ id: 'w-1', name: 'Kho A' }]}
        canManageSetup
        onSaveItem={jest.fn()}
        onDeleteItem={jest.fn()}
      />
    );

    expect(getByText('Manage')).toBeTruthy();
    expect(getByText('No permission')).toBeTruthy();
    expect(queryByText('Warehouses')).toBeNull();
    expect(queryByText('Kho A')).toBeNull();
    expect(queryByTestId('inventory-manage-create')).toBeNull();
    expect(queryByTestId('inventory-manage-search')).toBeNull();
    expect(queryByTestId('inventory-manage-editor-sheet')).toBeNull();
    expect(queryByTestId('inventory-manage-delete-dialog')).toBeNull();
  });

  it('closes open editor sheet and ignores late save rejection when scopeKey changes', async () => {
    let rejectSave: ((err: Error) => void) | undefined;
    const onSaveItem = jest.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectSave = reject;
        })
    );
    const onSaveError = jest.fn();

    const { getByTestId, queryByTestId, rerender } = await wrap(
      <InventoryManageScreen
        status="ready"
        scopeKey="acct-1:ws-1"
        section="categories"
        items={[{ id: 'c-1', name: 'Books' }]}
        canManageSetup
        onSaveItem={onSaveItem}
        onSaveError={onSaveError}
      />
    );

    await fireEvent.press(getByTestId('inventory-manage-create'));
    await fireEvent.changeText(
      getByTestId('inventory-manage-name-input'),
      'Drinks'
    );
    await fireEvent.press(getByTestId('inventory-manage-save'));
    expect(getByTestId('inventory-manage-editor-sheet')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <InventoryManageScreen
          status="ready"
          scopeKey="acct-2:ws-2"
          section="categories"
          items={[]}
          canManageSetup
          onSaveItem={onSaveItem}
          onSaveError={onSaveError}
        />
      </ThemeProvider>
    );

    expect(queryByTestId('inventory-manage-editor-sheet')).toBeNull();

    await act(async () => {
      rejectSave?.(new Error('Stale catalog save error'));
      await Promise.resolve();
    });

    expect(onSaveError).not.toHaveBeenCalled();
    expect(queryByTestId('screen-error-banner')).toBeNull();
  });
});
