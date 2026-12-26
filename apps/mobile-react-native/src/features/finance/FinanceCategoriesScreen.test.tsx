import React from 'react';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { FinanceCategoriesScreen } from './FinanceCategoriesScreen';
import type { FinanceCategoryItem, FinanceTagItem } from './types';

const categories: FinanceCategoryItem[] = [
  {
    id: 'c-1',
    name: 'Cà phê',
    kind: 'expense',
    tone: 'orange',
    icon: 'coffee',
    color: '#94480A',
  },
  {
    id: 'c-2',
    name: 'Salary',
    kind: 'income',
    tone: 'green',
    color: '#2B6E22',
  },
];

const tags: FinanceTagItem[] = [
  {
    id: 't-1',
    name: 'Trip',
    tone: 'blue',
    color: '#2A55A8',
    description: 'Da Nang',
  },
];

describe('FinanceCategoriesScreen', () => {
  test('uses valid Sorbet hues, preserves icon and hex color on edit, omits category description, and surfaces save errors inside sheet', async () => {
    const onSaveCategory = jest
      .fn()
      .mockRejectedValueOnce(new Error('duplicate'))
      .mockResolvedValueOnce(undefined);

    await render(
      <ThemeProvider reducedMotion>
        <FinanceCategoriesScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          categories={categories}
          describeError={() => 'Category name already exists'}
          onSaveCategory={onSaveCategory}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('finance-category-edit-c-1'));
    expect(screen.getByPlaceholderText('Category name')).toBeOnTheScreen();
    expect(
      screen.queryByTestId('finance-category-description-input')
    ).toBeNull();

    await fireEvent.press(screen.getByTestId('finance-category-save'));
    expect(
      within(screen.getByTestId('finance-category-form-error')).getByText(
        'Category name already exists'
      )
    ).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('finance-category-save'));
    expect(onSaveCategory).toHaveBeenLastCalledWith({
      id: 'c-1',
      name: 'Cà phê',
      isExpense: true,
      kind: 'expense',
      tone: 'orange',
      icon: 'coffee',
      color: '#94480A',
    });
  });

  test('supports Tags tab with description and resets state on scopeKey change', async () => {
    const onSaveTag = jest.fn().mockResolvedValue(undefined);
    const onDeleteCategory = jest
      .fn()
      .mockRejectedValueOnce(new Error('TRANSACTION_CATEGORY_IN_USE'));

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <FinanceCategoriesScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          categories={categories}
          tags={tags}
          onSaveCategory={jest.fn()}
          onDeleteCategory={onDeleteCategory}
          onSaveTag={onSaveTag}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('finance-category-delete-c-1'));
    await fireEvent.press(
      within(screen.getByTestId('finance-category-delete-dialog')).getByRole(
        'button',
        { name: 'Delete' }
      )
    );
    expect(
      screen.getByText(
        "This category is still in use, so it can't be deleted. Move its transactions and budgets to another category first. A category used by an invoice can't be deleted. Some records may be in wallets you can't see."
      )
    ).toBeOnTheScreen();

    await fireEvent.press(screen.getByText('Tags'));
    expect(screen.getByText('Trip')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('finance-categories-create'));
    await fireEvent.changeText(
      screen.getByTestId('finance-tag-name-input'),
      'Work'
    );
    await fireEvent.changeText(
      screen.getByTestId('finance-tag-description-input'),
      'Client travel'
    );
    await fireEvent.press(screen.getByTestId('finance-tag-save'));
    expect(onSaveTag).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Work',
        description: 'Client travel',
        color: expect.stringMatching(/^#[0-9A-F]{6}$/),
      })
    );

    await fireEvent.press(screen.getByTestId('finance-categories-create'));
    await rerender(
      <ThemeProvider reducedMotion>
        <FinanceCategoriesScreen
          scopeKey="acc-2:ws-2"
          status="ready"
          categories={categories}
          tags={tags}
          onSaveCategory={jest.fn()}
          onSaveTag={onSaveTag}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('finance-tag-sheet')).toBeNull();
  });
});
