import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { BoardActiveFiltersBar } from './BoardActiveFiltersBar';
import { BoardFilterSheet } from './BoardFilterSheet';
import {
  DEFAULT_BOARD_DISPLAY_SETTINGS,
  EMPTY_BOARD_FILTER_VALUES,
  type BoardFilterListOption,
  type BoardFilterProjectOption,
} from './boardFormTypes';
import type { BoardAssignee, BoardLabel } from './types';

const lists: BoardFilterListOption[] = [
  { id: 'l-docs', name: 'Specs', status: 'documents' },
  { id: 'l-active', name: 'In Progress', status: 'active' },
  { id: 'l-done', name: 'Completed', status: 'done' },
];

const members: BoardAssignee[] = [
  { id: 'u-1', name: 'An Le' },
  { id: 'u-2', name: 'Binh Tran' },
];

const labels: BoardLabel[] = [
  { id: 'lbl-1', name: 'Backend', tone: 'blue' },
  { id: 'lbl-2', name: 'Urgent', tone: 'red' },
];

const projects: BoardFilterProjectOption[] = [
  { id: 'p-1', name: 'Mobile Rewrite' },
];

describe('BoardFilterSheet', () => {
  test('edits filters and display settings, flips hidden-lists notice, separates Clear, and discards on close', async () => {
    const onApply = jest.fn();
    const onClose = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <BoardFilterSheet
          visible
          scopeKey="acc-1:ws-1"
          boardId="b-1"
          initialFilters={EMPTY_BOARD_FILTER_VALUES}
          initialSettings={DEFAULT_BOARD_DISPLAY_SETTINGS}
          lists={lists}
          members={members}
          labels={labels}
          projects={[]}
          onApply={onApply}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    // Empty dimension displays "No options available".
    expect(
      screen.getByTestId('board-filter-empty-projectIds')
    ).toBeOnTheScreen();
    expect(screen.getByText('Hidden by default')).toBeOnTheScreen();

    // Selecting a list flips the Documents hidden-lists notice.
    await fireEvent.press(screen.getByTestId('board-filter-trigger-listIds'));
    await fireEvent.press(screen.getByTestId('board-filter-option-l-active'));
    await fireEvent.press(screen.getByTestId('board-filter-selection-apply'));
    expect(
      screen.getByText('Default hidden lists are visible')
    ).toBeOnTheScreen();

    // Toggle display setting + undated filter.
    await fireEvent.press(screen.getByTestId('board-setting-show-completed'));
    await fireEvent.press(screen.getByTestId('board-filter-undated'));

    // Clear resets filter dimensions and undatedOnly, keeping display settings intact, and does NOT call onApply.
    await fireEvent.press(screen.getByTestId('board-filter-clear'));
    expect(screen.getByText('Hidden by default')).toBeOnTheScreen();
    expect(onApply).not.toHaveBeenCalled();

    // Closing without applying changes nothing.
    await fireEvent.press(screen.getAllByLabelText('Close')[0]!);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onApply).not.toHaveBeenCalled();
  });

  test('applies plain filter arrays and display settings on Apply', async () => {
    const onApply = jest.fn();
    const onClose = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <BoardFilterSheet
          visible
          scopeKey="acc-1:ws-1"
          boardId="b-1"
          initialFilters={EMPTY_BOARD_FILTER_VALUES}
          initialSettings={DEFAULT_BOARD_DISPLAY_SETTINGS}
          lists={lists}
          members={members}
          labels={labels}
          projects={projects}
          onApply={onApply}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await fireEvent.press(
      screen.getByTestId('board-filter-trigger-priorities')
    );
    await fireEvent.press(screen.getByTestId('board-filter-option-critical'));
    await fireEvent.press(screen.getByTestId('board-filter-option-high'));
    await fireEvent.press(screen.getByTestId('board-filter-selection-apply'));

    await fireEvent.press(
      screen.getByTestId('board-filter-trigger-assigneeIds')
    );
    await fireEvent.press(screen.getByTestId('board-filter-option-u-1'));
    await fireEvent.press(screen.getByTestId('board-filter-selection-apply'));

    await fireEvent.press(screen.getByTestId('board-filter-undated'));
    await fireEvent.press(screen.getByTestId('board-setting-compact'));
    await fireEvent.press(screen.getByTestId('board-filter-apply'));

    expect(onApply).toHaveBeenCalledTimes(1);
    const [filtersArg, settingsArg] = onApply.mock.calls[0];
    expect(Array.isArray(filtersArg.priorities)).toBe(true);
    expect(filtersArg).toEqual({
      listIds: [],
      statuses: [],
      priorities: ['critical', 'high'],
      assigneeIds: ['u-1'],
      labelIds: [],
      projectIds: [],
      undatedOnly: true,
    });
    expect(settingsArg).toEqual({
      showCompleted: false,
      hideEmptyLists: true,
      compactCards: true,
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('starts empty and closes sheet when scopeKey or boardId changes, and handles Android back', async () => {
    const listeners: (() => boolean)[] = [];
    const addListenerSpy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_event, handler) => {
        const listener = () =>
          handler({ type: 'hardwareBackPress', timeStamp: 1 }) ?? false;
        listeners.push(listener);
        return {
          remove: () => {
            const idx = listeners.indexOf(listener);
            if (idx >= 0) listeners.splice(idx, 1);
          },
        };
      });

    const onApply = jest.fn();
    const onClose = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <BoardFilterSheet
          visible
          scopeKey="acc-1:ws-1"
          boardId="b-1"
          initialFilters={{
            ...EMPTY_BOARD_FILTER_VALUES,
            listIds: ['l-active'],
            undatedOnly: true,
          }}
          initialSettings={DEFAULT_BOARD_DISPLAY_SETTINGS}
          lists={lists}
          members={members}
          labels={labels}
          projects={projects}
          onApply={onApply}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(
      screen.getByText('Default hidden lists are visible')
    ).toBeOnTheScreen();

    // Android back closes without applying.
    await act(async () => {
      listeners[listeners.length - 1]?.();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onApply).not.toHaveBeenCalled();

    // Scope change resets drafts to empty and closes.
    await rerender(
      <ThemeProvider reducedMotion>
        <BoardFilterSheet
          visible
          scopeKey="acc-2:ws-2"
          boardId="b-1"
          initialFilters={{
            ...EMPTY_BOARD_FILTER_VALUES,
            listIds: ['l-active'],
            undatedOnly: true,
          }}
          initialSettings={DEFAULT_BOARD_DISPLAY_SETTINGS}
          lists={lists}
          members={members}
          labels={labels}
          projects={projects}
          onApply={onApply}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(onClose).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Hidden by default')).toBeOnTheScreen();

    addListenerSpy.mockRestore();
  });

  test('renders loading, empty, error, offline, partial unavailable, no-permission, and Vietnamese locale', async () => {
    const onRetry = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <BoardFilterSheet
          visible
          scopeKey="acc-1:ws-1"
          boardId="b-1"
          initialFilters={EMPTY_BOARD_FILTER_VALUES}
          initialSettings={DEFAULT_BOARD_DISPLAY_SETTINGS}
          lists={lists}
          members={members}
          labels={labels}
          projects={projects}
          status="loading"
          onApply={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('board-filter-apply')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardFilterSheet
          visible
          scopeKey="acc-1:ws-1"
          boardId="b-1"
          initialFilters={EMPTY_BOARD_FILTER_VALUES}
          initialSettings={DEFAULT_BOARD_DISPLAY_SETTINGS}
          lists={[]}
          members={[]}
          labels={[]}
          projects={[]}
          status="error"
          onRetry={onRetry}
          onApply={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardFilterSheet
          visible
          scopeKey="acc-1:ws-1"
          boardId="b-1"
          initialFilters={EMPTY_BOARD_FILTER_VALUES}
          initialSettings={DEFAULT_BOARD_DISPLAY_SETTINGS}
          lists={lists}
          members={members}
          labels={labels}
          projects={projects}
          status="ready"
          offline
          unavailableParts={['labels']}
          onRetry={onRetry}
          onApply={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('board-filter-offline-banner')).toBeOnTheScreen();
    expect(screen.getByTestId('board-filter-partial-banner')).toBeOnTheScreen();

    // No permission hides people, labels, lists, and footer buttons; shows only general area title.
    await rerender(
      <ThemeProvider reducedMotion>
        <BoardFilterSheet
          visible
          scopeKey="acc-1:ws-1"
          boardId="b-1"
          initialFilters={EMPTY_BOARD_FILTER_VALUES}
          initialSettings={DEFAULT_BOARD_DISPLAY_SETTINGS}
          lists={lists}
          members={members}
          labels={labels}
          projects={projects}
          canView={false}
          onApply={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Boards')).toBeOnTheScreen();
    expect(screen.getByText('Access restricted')).toBeOnTheScreen();
    expect(screen.queryByText('An Le')).toBeNull();
    expect(screen.queryByTestId('board-filter-apply')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardFilterSheet
          visible
          scopeKey="acc-1:ws-1"
          boardId="b-1"
          initialFilters={EMPTY_BOARD_FILTER_VALUES}
          initialSettings={DEFAULT_BOARD_DISPLAY_SETTINGS}
          lists={lists}
          members={members}
          labels={labels}
          projects={projects}
          canView
          locale="vi"
          onApply={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Bộ lọc')).toBeOnTheScreen();
    expect(screen.getByText('Hiển thị')).toBeOnTheScreen();
  });

  test('BoardActiveFiltersBar renders active chips including undated and clears filters', async () => {
    const onOpenFilters = jest.fn();
    const onClearFilters = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <BoardActiveFiltersBar
          filters={{
            ...EMPTY_BOARD_FILTER_VALUES,
            priorities: ['high'],
            undatedOnly: true,
          }}
          settings={DEFAULT_BOARD_DISPLAY_SETTINGS}
          onOpenFilters={onOpenFilters}
          onClearFilters={onClearFilters}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Active tasks only')).toBeOnTheScreen();
    expect(screen.getByText('Priority (1)')).toBeOnTheScreen();
    expect(screen.getByText('Without dates')).toBeOnTheScreen();

    await fireEvent.press(screen.getByText('Priority (1)'));
    expect(onOpenFilters).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('board-active-filters-clear'));
    expect(onClearFilters).toHaveBeenCalledTimes(1);
  });
});
