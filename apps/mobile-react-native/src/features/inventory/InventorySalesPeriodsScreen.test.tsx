import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { InventorySalesPeriodsScreen } from './InventorySalesPeriodsScreen';
import { InventorySalesPeriodSheet } from './InventorySalesPeriodSheet';
import type { InventorySalesPeriod } from './types';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const PERIOD: InventorySalesPeriod = {
  id: 'sp-1',
  name: 'Summer 2026',
  startsAt: '2026-06-01',
  endsAt: '2026-06-30',
  archived: false,
  productScope: 'all',
  productIds: [],
};

describe('InventorySalesPeriodsScreen', () => {
  it('prevents duplicate archive calls while an archive toggle is pending', async () => {
    let resolveToggle: (() => void) | undefined;
    const onToggleArchive = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveToggle = resolve;
        })
    );
    const { getByTestId } = await wrap(
      <InventorySalesPeriodsScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        periods={[PERIOD]}
        products={[{ id: 'p-1', name: 'Notebook' }]}
        canCreateSales
        canUpdateSales
        onSavePeriod={jest.fn()}
        onToggleArchive={onToggleArchive}
      />
    );

    const archiveButton = getByTestId('inventory-period-archive-sp-1');
    await fireEvent.press(archiveButton);
    await fireEvent.press(archiveButton);
    expect(onToggleArchive).toHaveBeenCalledTimes(1);
    resolveToggle?.();
  });

  it('preserves picked dates across prop refresh, rejects inverted dates, and resets on scopeKey change', async () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    const onPickDate = jest.fn((field, _current, apply) => {
      apply(field === 'startsAt' ? '2026-07-10' : '2026-07-01');
    });

    const { getByTestId, rerender } = await wrap(
      <InventorySalesPeriodSheet
        visible
        scopeKey="acct-1:ws-1"
        initialPeriod={PERIOD}
        products={[{ id: 'p-1', name: 'Notebook' }]}
        onClose={jest.fn()}
        onSave={onSave}
        onPickDate={onPickDate}
      />
    );

    await fireEvent.press(getByTestId('inventory-period-starts-at'));
    await fireEvent.press(getByTestId('inventory-period-ends-at'));

    await rerender(
      <ThemeProvider mode="light">
        <InventorySalesPeriodSheet
          visible
          scopeKey="acct-1:ws-1"
          initialPeriod={{ ...PERIOD, name: 'Server Refresh' }}
          products={[{ id: 'p-1', name: 'Notebook' }]}
          onClose={jest.fn()}
          onSave={onSave}
          onPickDate={onPickDate}
        />
      </ThemeProvider>
    );

    await fireEvent.press(getByTestId('inventory-period-save'));
    expect(onSave).not.toHaveBeenCalled();
    expect(getByTestId('inventory-period-validation-error')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <InventorySalesPeriodSheet
          visible
          scopeKey="acct-2:ws-2"
          initialPeriod={null}
          products={[]}
          onClose={jest.fn()}
          onSave={onSave}
        />
      </ThemeProvider>
    );
    expect(getByTestId('inventory-period-name').props.value).toBe('');
  });

  it('hides create button, cached periods, and editor sheet when status is no-permission', async () => {
    const { getByText, queryByTestId, queryByText } = await wrap(
      <InventorySalesPeriodsScreen
        scopeKey="acct-1:ws-1"
        status="no-permission"
        periods={[PERIOD]}
        products={[{ id: 'p-1', name: 'Notebook' }]}
        canCreateSales
        canUpdateSales
        onSavePeriod={jest.fn()}
        onToggleArchive={jest.fn()}
      />
    );

    expect(getByText('Sales periods')).toBeTruthy();
    expect(getByText('No permission')).toBeTruthy();
    expect(queryByTestId('inventory-periods-create')).toBeNull();
    expect(queryByTestId('inventory-period-sp-1')).toBeNull();
    expect(queryByTestId('inventory-period-archive-sp-1')).toBeNull();
    expect(queryByTestId('inventory-period-editor-sheet')).toBeNull();
    expect(queryByText('Summer 2026')).toBeNull();
  });

  it('closes open period editor sheet and ignores late archive or save rejections when scopeKey changes', async () => {
    let rejectToggle: ((err: Error) => void) | undefined;
    const onToggleArchive = jest.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectToggle = reject;
        })
    );
    let rejectSave: ((err: Error) => void) | undefined;
    const onSavePeriod = jest.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectSave = reject;
        })
    );
    const onSaveError = jest.fn();

    const { getByTestId, queryByTestId, rerender } = await wrap(
      <InventorySalesPeriodsScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        periods={[PERIOD]}
        products={[{ id: 'p-1', name: 'Notebook' }]}
        canCreateSales
        canUpdateSales
        onSavePeriod={onSavePeriod}
        onToggleArchive={onToggleArchive}
        onSaveError={onSaveError}
      />
    );

    await fireEvent.press(getByTestId('inventory-period-archive-sp-1'));
    await fireEvent.press(getByTestId('inventory-periods-create'));
    await fireEvent.changeText(
      getByTestId('inventory-period-name'),
      'Winter 2026'
    );
    await fireEvent.press(getByTestId('inventory-period-save'));
    expect(getByTestId('inventory-period-editor-sheet')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <InventorySalesPeriodsScreen
          scopeKey="acct-2:ws-2"
          status="ready"
          periods={[]}
          products={[]}
          canCreateSales
          canUpdateSales
          onSavePeriod={onSavePeriod}
          onToggleArchive={onToggleArchive}
          onSaveError={onSaveError}
        />
      </ThemeProvider>
    );

    expect(queryByTestId('inventory-period-editor-sheet')).toBeNull();

    await act(async () => {
      rejectToggle?.(new Error('Stale archive error'));
      rejectSave?.(new Error('Stale save error'));
      await Promise.resolve();
    });

    expect(onSaveError).not.toHaveBeenCalled();
    expect(queryByTestId('screen-error-banner')).toBeNull();
  });
});
