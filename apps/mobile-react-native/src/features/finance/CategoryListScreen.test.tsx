import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { CategoryListScreen } from './CategoryListScreen';
import type { FinanceCategory } from './types';

const categories: FinanceCategory[] = [
  { id: 'c-1', name: 'Groceries', isExpense: true, totalAmount: '320.00' },
  { id: 'c-2', name: 'Salary', isExpense: false, totalAmount: '4500.00' },
];

describe('CategoryListScreen', () => {
  test('renders categories, filters by type, edits, and confirms delete', async () => {
    const onFilterChange = jest.fn();
    const onEditCategory = jest.fn();
    const onDeleteCategory = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <CategoryListScreen
          status="ready"
          categories={categories}
          workspaceCurrency="USD"
          filter="all"
          onFilterChange={onFilterChange}
          showAmounts
          onToggleAmounts={jest.fn()}
          onEditCategory={onEditCategory}
          onDeleteCategory={onDeleteCategory}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Groceries')).toBeOnTheScreen();
    expect(screen.getByText('$320.00')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('categories-filter-tabs-income'));
    expect(onFilterChange).toHaveBeenCalledWith('income');

    await fireEvent.press(screen.getByTestId('category-edit-c-1'));
    expect(onEditCategory).toHaveBeenCalledWith(categories[0]);

    await fireEvent.press(screen.getByTestId('category-delete-c-1'));
    expect(onDeleteCategory).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Delete' }));
    expect(onDeleteCategory).toHaveBeenCalledWith(categories[0]);
  });

  test('keeps saved categories visible while offline', async () => {
    await render(
      <ThemeProvider reducedMotion>
        <CategoryListScreen
          status="ready"
          offline
          categories={categories}
          workspaceCurrency="USD"
          filter="all"
          onFilterChange={jest.fn()}
          showAmounts
          onToggleAmounts={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(screen.getByText('Groceries')).toBeOnTheScreen();
  });

  test('locks async category delete against double confirmation', async () => {
    let resolveDelete!: () => void;
    const onDeleteCategory = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveDelete = resolve;
        })
    );

    await render(
      <ThemeProvider reducedMotion>
        <CategoryListScreen
          status="ready"
          categories={categories}
          workspaceCurrency="USD"
          filter="all"
          onFilterChange={jest.fn()}
          showAmounts
          onToggleAmounts={jest.fn()}
          onDeleteCategory={onDeleteCategory}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('category-delete-c-1'));
    await fireEvent.press(screen.getByRole('button', { name: 'Delete' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Delete' }));
    expect(onDeleteCategory).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveDelete();
      await Promise.resolve();
    });
  });
});
