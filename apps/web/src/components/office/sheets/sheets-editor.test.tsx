// @vitest-environment jsdom
import { AxisModel } from '@tuturuuu/office-sheets-core/grid';
import { act, render, renderHook, screen } from '@testing-library/react';
import type { KeyboardEvent } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { handleSheetKeyDown } from './sheet-grid-keyboard';
import { SheetsCellValue } from './sheets-cell-display';
import type { SheetSelection } from './types';
import { useSheetsSave } from './use-sheets-save';
import {
  createWorksheet,
  type SheetsWorkbook,
  setCellSource,
} from './workbook-model';

vi.mock('next-intl', () => ({
  useTranslations: (namespace: string) => (key: string) =>
    `${namespace}.${key}`,
}));

function makeWorkbook(initialValue?: string): SheetsWorkbook {
  const base: SheetsWorkbook = {
    sheets: [
      createWorksheet('s1', 'Sheet 1', { columnCount: 4, rowCount: 10 }),
    ],
    activeSheetId: 's1',
  };
  return initialValue
    ? setCellSource(base, 's1', { column: 0, row: 0 }, initialValue)
    : base;
}

describe('SheetsCellValue', () => {
  it('renders circular reference errors with localized accessible labels', () => {
    render(<SheetsCellValue value={{ kind: 'error', text: '#CIRC!' }} />);
    const indicator = screen.getByText('#CIRC!');
    expect(indicator).toHaveClass('text-destructive');
    expect(indicator).toHaveAttribute(
      'aria-label',
      'office_sheets.circular_reference'
    );
    expect(indicator).toHaveAttribute(
      'title',
      'office_sheets.circular_reference'
    );
  });

  it('renders non-circular errors destructively without a circular label and plain values directly', () => {
    const { rerender, container } = render(
      <SheetsCellValue value={{ kind: 'error', text: '#DIV/0!' }} />
    );
    const errorEl = screen.getByText('#DIV/0!');
    expect(errorEl).toHaveClass('text-destructive');
    expect(errorEl).not.toHaveAttribute('aria-label');

    rerender(<SheetsCellValue value={{ kind: 'value', text: '42' }} />);
    expect(container.textContent).toBe('42');
    expect(container.querySelector('.text-destructive')).toBeNull();
  });
});

describe('useSheetsSave', () => {
  it('tracks clean, dirty, saving, error, and saved states and aborts on unmount', async () => {
    const initial = makeWorkbook();
    const edited = setCellSource(initial, 's1', { column: 0, row: 0 }, '=1+1');
    const editedAgain = setCellSource(
      edited,
      's1',
      { column: 0, row: 1 },
      '=A1*2'
    );

    const conflictError = Object.assign(new Error('Revision conflict'), {
      status: 409,
    });
    let resolveFresh: (() => void) | undefined;
    const signals: AbortSignal[] = [];
    const save = vi
      .fn<
        (
          workbook: SheetsWorkbook,
          context: { signal: AbortSignal }
        ) => Promise<void>
      >()
      .mockImplementationOnce(async (_wb, ctx) => {
        signals.push(ctx.signal);
        throw conflictError;
      })
      .mockImplementationOnce(
        (_wb, ctx) =>
          new Promise<void>((resolve) => {
            signals.push(ctx.signal);
            resolveFresh = resolve;
          })
      );

    const { result, rerender, unmount } = renderHook(
      ({ workbook, hasPendingEdit }) =>
        useSheetsSave(workbook, { save }, hasPendingEdit),
      { initialProps: { workbook: initial, hasPendingEdit: false } }
    );

    expect(result.current.state).toEqual({ status: 'clean' });
    // Saving an unmodified baseline is a no-op.
    await act(async () => {
      await result.current.save?.(initial);
    });
    expect(save).not.toHaveBeenCalled();

    // Pending in-cell edit marks the workbook dirty even before commit.
    rerender({ workbook: initial, hasPendingEdit: true });
    expect(result.current.state).toEqual({ status: 'dirty' });

    rerender({ workbook: edited, hasPendingEdit: false });
    expect(result.current.state).toEqual({ status: 'dirty' });

    await act(async () => {
      await result.current.save?.(edited);
    });
    expect(result.current.state).toEqual({
      status: 'error',
      error: conflictError,
    });

    // Retry starts saving; concurrent save calls while in flight are ignored.
    let pendingPromise: Promise<void> | undefined;
    act(() => {
      pendingPromise = result.current.save?.(edited);
    });
    expect(result.current.state).toEqual({ status: 'saving' });

    await act(async () => {
      await result.current.save?.(editedAgain);
    });
    expect(save).toHaveBeenCalledTimes(2);

    // Further edits while saving keep state dirty once the older snapshot resolves.
    rerender({ workbook: editedAgain, hasPendingEdit: false });
    await act(async () => {
      resolveFresh?.();
      await pendingPromise;
    });
    expect(result.current.state).toEqual({ status: 'dirty' });

    // Unmounting aborts any new in-flight save request.
    let abortedSignal: AbortSignal | undefined;
    const hanging = vi.fn(
      (_wb: SheetsWorkbook, ctx: { signal: AbortSignal }) => {
        abortedSignal = ctx.signal;
        return new Promise<void>(() => {});
      }
    );
    const { result: second, unmount: unmountSecond } = renderHook(() =>
      useSheetsSave(edited, { save: hanging }, false)
    );
    act(() => {
      void second.current.save?.(editedAgain);
    });
    expect(abortedSignal?.aborted).toBe(false);
    unmountSecond();
    expect(abortedSignal?.aborted).toBe(true);
    unmount();
  });

  it('omits the save handler when no adapter is provided', () => {
    const { result } = renderHook(() =>
      useSheetsSave(makeWorkbook(), undefined, false)
    );
    expect(result.current.save).toBeUndefined();
    expect(result.current.state).toEqual({ status: 'clean' });
  });
});

describe('handleSheetKeyDown', () => {
  function keyEvent(
    key: string,
    options: Partial<KeyboardEvent> = {}
  ): KeyboardEvent {
    const target = document.createElement('div');
    return {
      key,
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      target,
      currentTarget: target,
      preventDefault: vi.fn(),
      ...options,
    } as unknown as KeyboardEvent;
  }

  it('navigates, extends selections, triggers edits, clears cells, and ignores bubbled editor events', () => {
    const columns = new AxisModel({
      axis: 'column',
      defaultSize: 80,
      maxIndex: 5,
    });
    const rows = new AxisModel({ axis: 'row', defaultSize: 24, maxIndex: 20 });
    const select = vi.fn<(selection: SheetSelection) => void>();
    const onEditRequest = vi.fn();
    const onClearRequest = vi.fn();
    const baseSelection: SheetSelection = {
      anchor: { column: 1, row: 2 },
      focus: { column: 1, row: 2 },
    };

    const ctx = {
      columns,
      rows,
      selection: baseSelection,
      cellAreaHeight: 120,
      select,
      onEditRequest,
      onClearRequest,
    };

    handleSheetKeyDown(keyEvent('ArrowRight', { shiftKey: true }), ctx);
    expect(select).toHaveBeenLastCalledWith({
      anchor: { column: 1, row: 2 },
      focus: { column: 2, row: 2 },
    });

    handleSheetKeyDown(keyEvent('End', { ctrlKey: true }), ctx);
    expect(select).toHaveBeenLastCalledWith({
      anchor: { column: 5, row: 20 },
      focus: { column: 5, row: 20 },
    });

    handleSheetKeyDown(keyEvent('a', { ctrlKey: true }), ctx);
    expect(select).toHaveBeenLastCalledWith({
      anchor: { column: 5, row: 20 },
      focus: { column: 0, row: 0 },
    });

    handleSheetKeyDown(keyEvent('F2'), ctx);
    expect(onEditRequest).toHaveBeenLastCalledWith({ column: 1, row: 2 });

    handleSheetKeyDown(keyEvent('='), ctx);
    expect(onEditRequest).toHaveBeenLastCalledWith({ column: 1, row: 2 }, '=');

    handleSheetKeyDown(keyEvent('Delete'), ctx);
    expect(onClearRequest).toHaveBeenLastCalledWith(baseSelection);

    // Events bubbled from an in-cell editor must not hijack grid commands.
    select.mockClear();
    onEditRequest.mockClear();
    const bubbled = keyEvent('ArrowDown', {
      target: document.createElement('input'),
      currentTarget: document.createElement('div'),
    });
    handleSheetKeyDown(bubbled, ctx);
    expect(select).not.toHaveBeenCalled();
    expect(onEditRequest).not.toHaveBeenCalled();
  });
});
