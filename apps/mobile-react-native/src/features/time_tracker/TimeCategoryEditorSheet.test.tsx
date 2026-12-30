import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { TimeCategoryEditorSheet } from './TimeCategoryEditorSheet';
import { TimeCategoryPickerSheet } from './TimeCategoryPickerSheet';
import {
  TIME_CATEGORY_COLOR_TOKENS,
  type TimeCategoryRecord,
} from './partsTypes';

const existingCategory: TimeCategoryRecord = {
  id: 'cat-1',
  name: 'Client Work',
  color: 'TEAL',
  description: 'External consulting',
  wsId: 'ws-1',
  preservedFields: { sortOrder: 4, archived: false },
};

describe('TimeCategoryEditorSheet and TimeCategoryPickerSheet', () => {
  test('creates a category with required name, 14 toggleable color tokens, double-submit lock, and no delete button', async () => {
    let resolveSave!: () => void;
    const onSave = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );
    const onClose = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <TimeCategoryEditorSheet
          scopeKey="u-1:ws-1"
          visible
          onSave={onSave}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('time-category-delete-button')).toBeNull();
    for (const token of TIME_CATEGORY_COLOR_TOKENS) {
      expect(
        screen.getByTestId(`time-category-color-${token}`)
      ).toBeOnTheScreen();
    }

    // Blank name refused.
    await fireEvent.press(screen.getByTestId('time-category-save-button'));
    expect(onSave).not.toHaveBeenCalled();

    // Color defaults to BLUE; pressing selected swatch keeps it selected (no deselecting).
    expect(
      screen.getByTestId('time-category-color-BLUE').props.accessibilityState
        .selected
    ).toBe(true);
    await fireEvent.press(screen.getByTestId('time-category-color-RED'));
    await fireEvent.press(screen.getByTestId('time-category-color-RED'));
    expect(
      screen.getByTestId('time-category-color-RED').props.accessibilityState
        .selected
    ).toBe(true);
    await fireEvent.press(screen.getByTestId('time-category-color-BLUE'));

    await fireEvent.changeText(
      screen.getByTestId('time-category-name-input'),
      '  Deep Focus  '
    );
    await fireEvent.changeText(
      screen.getByTestId('time-category-description-input'),
      'Uninterrupted work'
    );

    // Double press sends once with exact server POST body and undefined categoryId.
    await fireEvent.press(screen.getByTestId('time-category-save-button'));
    await fireEvent.press(screen.getByTestId('time-category-save-button'));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith(
      {
        name: 'Deep Focus',
        color: 'BLUE',
        description: 'Uninterrupted work',
      },
      undefined
    );

    resolveSave();
    await Promise.resolve();
    await Promise.resolve();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('preserves hidden fields on edit, keeps typed text on failed save, and asks with name and server impact on delete', async () => {
    const onSave = jest
      .fn()
      .mockRejectedValueOnce(new Error('Category name already exists'))
      .mockResolvedValueOnce(undefined);
    const onDelete = jest.fn().mockResolvedValue(undefined);
    const onClose = jest.fn();
    const onStopRunningTimer = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <TimeCategoryEditorSheet
          scopeKey="u-1:ws-1"
          visible
          category={existingCategory}
          canManage
          canDelete
          onSave={onSave}
          onDelete={onDelete}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      screen.getByTestId('time-category-name-input'),
      'Client Advisory'
    );
    await fireEvent.press(screen.getByTestId('time-category-save-button'));
    await Promise.resolve();
    await Promise.resolve();

    // Failed save keeps sheet open with typed text and inline error.
    expect(screen.getByTestId('time-category-save-error')).toBeOnTheScreen();
    expect(screen.getByText('Category name already exists')).toBeOnTheScreen();
    expect(screen.getByTestId('time-category-name-input').props.value).toBe(
      'Client Advisory'
    );
    expect(onClose).not.toHaveBeenCalled();

    // Retry succeeds with exact server PATCH body and categoryId as second arg.
    await fireEvent.press(screen.getByTestId('time-category-save-button'));
    await Promise.resolve();
    expect(onSave).toHaveBeenLastCalledWith(
      {
        name: 'Client Advisory',
        color: 'TEAL',
        description: 'External consulting',
      },
      'cat-1'
    );

    // Delete confirmation names the category and explains what happens to entries and goals.
    await fireEvent.press(screen.getByTestId('time-category-delete-button'));
    expect(screen.getByTestId('time-category-delete-dialog')).toBeOnTheScreen();
    expect(screen.getByText('Delete "Client Work"?')).toBeOnTheScreen();
    expect(
      screen.getByText(
        'Existing time entries and requests stay without a category. Goals linked to this category are removed.'
      )
    ).toBeOnTheScreen();

    await fireEvent.press(screen.getByText(getMessages('en').commonDelete));
    await Promise.resolve();
    expect(onDelete).toHaveBeenCalledWith('cat-1');
    expect(onStopRunningTimer).not.toHaveBeenCalled();
  });

  test('resets draft and ignores late errors on scopeKey change, asks before discarding unsaved edits, and enforces no-permission', async () => {
    const en = getMessages('en');
    let rejectSave!: (err: Error) => void;
    const onSave = jest.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectSave = reject;
        })
    );
    const onClose = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TimeCategoryEditorSheet
          scopeKey="u-1:ws-1"
          visible
          onSave={onSave}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      screen.getByTestId('time-category-name-input'),
      'Unsaved category'
    );
    await fireEvent.press(screen.getByLabelText(en.commonClose));
    expect(
      screen.getByTestId('time-category-discard-dialog')
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByText(en.commonCancel));

    // Start save then switch scopeKey -> draft clears, sheet closes, and late error is ignored.
    await fireEvent.press(screen.getByTestId('time-category-save-button'));
    await rerender(
      <ThemeProvider reducedMotion>
        <TimeCategoryEditorSheet
          scopeKey="u-2:ws-2"
          visible
          onSave={onSave}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('time-category-name-input').props.value).toBe('');
    rejectSave(new Error('Stale workspace error'));
    await Promise.resolve();
    await Promise.resolve();
    expect(screen.queryByText('Stale workspace error')).toBeNull();

    // Transient category=null reload while editing keeps edit mode and typed name intact.
    await rerender(
      <ThemeProvider reducedMotion>
        <TimeCategoryEditorSheet
          scopeKey="u-2:ws-2"
          visible
          category={existingCategory}
          onSave={onSave}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    await fireEvent.changeText(
      screen.getByTestId('time-category-name-input'),
      'Still editing'
    );
    await rerender(
      <ThemeProvider reducedMotion>
        <TimeCategoryEditorSheet
          scopeKey="u-2:ws-2"
          visible
          category={null}
          onSave={onSave}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('time-category-name-input').props.value).toBe(
      'Still editing'
    );
    expect(screen.getByText(en.timerEditCategory)).toBeOnTheScreen();

    // no-permission shows only general title, hides category name and buttons.
    await rerender(
      <ThemeProvider reducedMotion>
        <TimeCategoryEditorSheet
          scopeKey="u-2:ws-2"
          visible
          status="no-permission"
          category={existingCategory}
          canDelete
          onSave={onSave}
          onDelete={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(screen.getByText(en.timerCategory)).toBeOnTheScreen();
    expect(screen.queryByText('Client Work')).toBeNull();
    expect(screen.queryByTestId('time-category-save-button')).toBeNull();
    expect(screen.queryByTestId('time-category-delete-button')).toBeNull();
  });

  test('TimeCategoryPickerSheet selects categories, shows offline pending badge, and handles no-permission', async () => {
    const onSelect = jest.fn();
    const onClose = jest.fn();
    const onCreate = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TimeCategoryPickerSheet
          scopeKey="u-1:ws-1"
          visible
          offline
          locale="vi"
          categories={[{ ...existingCategory, syncPending: true }]}
          selectedCategoryId="cat-1"
          canCreateCategory
          onSelect={onSelect}
          onPressCreateCategory={onCreate}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Bạn đang ngoại tuyến')).toBeOnTheScreen();
    expect(screen.getByTestId('time-category-sync-cat-1')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('time-category-option-none'));
    expect(onSelect).toHaveBeenCalledWith(null);
    expect(onClose).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <TimeCategoryPickerSheet
          scopeKey="u-1:ws-1"
          visible
          status="no-permission"
          categories={[existingCategory]}
          selectedCategoryId="cat-1"
          canCreateCategory
          onSelect={onSelect}
          onPressCreateCategory={onCreate}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(screen.queryByText('Client Work')).toBeNull();
    expect(screen.queryByTestId('time-category-picker-create')).toBeNull();

    // Switching scopeKey closes the open picker sheet.
    await rerender(
      <ThemeProvider reducedMotion>
        <TimeCategoryPickerSheet
          scopeKey="u-2:ws-2"
          visible
          categories={[existingCategory]}
          selectedCategoryId="cat-1"
          onSelect={onSelect}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
