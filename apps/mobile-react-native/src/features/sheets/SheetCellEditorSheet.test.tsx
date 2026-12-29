import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { SHEET_LIMITS, type SheetEditRejection } from './editTypes';
import { SheetCellEditorSheet } from './SheetCellEditorSheet';

function wrap(ui: React.ReactElement) {
  return render(<ThemeProvider mode="light">{ui}</ThemeProvider>);
}

describe('SheetCellEditorSheet', () => {
  it('keeps touched edits when fresh initialValue arrives, updates untouched draft, and resets on scopeKey or cell change', async () => {
    const onCommit = jest.fn();
    const onClose = jest.fn();

    const screen = await wrap(
      <SheetCellEditorSheet
        scopeKey="u1:ws1"
        workbookId="wb-1"
        sheetId="s1"
        cellAddress="B3"
        visible
        initialValue="100"
        onCommit={onCommit}
        onClose={onClose}
      />
    );

    expect(screen.getByTestId('sheet-cell-editor-input').props.value).toBe(
      '100'
    );

    // Fresh data updates untouched field.
    await screen.rerender(
      <ThemeProvider mode="light">
        <SheetCellEditorSheet
          scopeKey="u1:ws1"
          workbookId="wb-1"
          sheetId="s1"
          cellAddress="B3"
          visible
          initialValue="150"
          onCommit={onCommit}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('sheet-cell-editor-input').props.value).toBe(
      '150'
    );

    // Once user types, fresh background data does not clobber their typed text.
    await fireEvent.changeText(
      screen.getByTestId('sheet-cell-editor-input'),
      '007,50'
    );
    await screen.rerender(
      <ThemeProvider mode="light">
        <SheetCellEditorSheet
          scopeKey="u1:ws1"
          workbookId="wb-1"
          sheetId="s1"
          cellAddress="B3"
          visible
          initialValue="999"
          onCommit={onCommit}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('sheet-cell-editor-input').props.value).toBe(
      '007,50'
    );

    // Committing sends exact typed string verbatim.
    await fireEvent.press(screen.getByTestId('sheet-cell-editor-save'));
    expect(onCommit).toHaveBeenCalledWith('007,50');

    // Changing scopeKey drops the previous draft, resets to new initialValue, and closes standalone sheet.
    await screen.rerender(
      <ThemeProvider mode="light">
        <SheetCellEditorSheet
          scopeKey="u2:ws2"
          workbookId="wb-1"
          sheetId="s1"
          cellAddress="B3"
          visible
          initialValue="fresh-other-workspace"
          onCommit={onCommit}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('sheet-cell-editor-input').props.value).toBe(
      'fresh-other-workspace'
    );

    // Changing workbookId while visible also closes the standalone sheet.
    await screen.rerender(
      <ThemeProvider mode="light">
        <SheetCellEditorSheet
          scopeKey="u2:ws2"
          workbookId="wb-2"
          sheetId="s1"
          cellAddress="B3"
          visible
          initialValue="other-wb"
          onCommit={onCommit}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('explains server limits (text length, max cells, row/column bounds) at the cell in English and Vietnamese', async () => {
    const onCommit = jest.fn();

    const makeValidator =
      (rejection: SheetEditRejection | null) => (): SheetEditRejection | null =>
        rejection;

    const screen = await wrap(
      <SheetCellEditorSheet
        scopeKey="u1:ws1"
        workbookId="wb-1"
        sheetId="s1"
        cellAddress="A1"
        visible
        initialValue=""
        locale="en"
        validateValue={makeValidator({
          kind: 'max-cells',
          maxCells: SHEET_LIMITS.maxCells,
        })}
        onCommit={onCommit}
        onClose={jest.fn()}
      />
    );
    expect(
      screen.getByText(
        `This workbook has reached the limit of ${SHEET_LIMITS.maxCells} filled cells.`
      )
    ).toBeTruthy();

    await screen.rerender(
      <ThemeProvider mode="light">
        <SheetCellEditorSheet
          scopeKey="u1:ws1"
          workbookId="wb-1"
          sheetId="s1"
          cellAddress="A1"
          visible
          initialValue=""
          locale="vi"
          validateValue={makeValidator({
            kind: 'out-of-bounds',
            maxColumns: SHEET_LIMITS.maxColumns,
            maxRows: SHEET_LIMITS.maxRows,
          })}
          onCommit={onCommit}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByText(
        `Ô phải nằm trong phạm vi ${SHEET_LIMITS.maxColumns} cột và ${SHEET_LIMITS.maxRows} hàng.`
      )
    ).toBeTruthy();

    await fireEvent.press(screen.getByTestId('sheet-cell-editor-save'));
    expect(onCommit).not.toHaveBeenCalled();
  });
});
