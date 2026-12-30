import React from 'react';
import { fireEvent, render, type screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import type {
  SheetContentV1,
  SheetEditorAccess,
  SheetEditorItem,
} from './editTypes';

export function wrap(ui: React.ReactElement) {
  return render(<ThemeProvider mode="light">{ui}</ThemeProvider>);
}

/**
 * Taps one cell twice, `gapMs` apart on a clock the test holds. The grid times a
 * double tap, so on the real clock the result would depend on the machine's speed.
 */
export async function tapCellTwice(
  view: Pick<typeof screen, 'getByTestId'>,
  cell: string,
  gapMs = 100
) {
  const start = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(start);
  try {
    await fireEvent.press(view.getByTestId(`sheet-cell-${cell}`));
    clock.mockReturnValue(start + gapMs);
    await fireEvent.press(view.getByTestId(`sheet-cell-${cell}`));
  } finally {
    clock.mockRestore();
  }
}

export const FULL_ACCESS: SheetEditorAccess = {
  canRead: true,
  canEdit: true,
  canManage: true,
};

export const READ_ONLY_ACCESS: SheetEditorAccess = {
  canRead: true,
  canEdit: false,
  canManage: false,
};

export function makeRichWorkbookContent(): SheetContentV1 {
  return {
    activeSheetId: 's1',
    theme: { palette: 'sorbet' },
    charts: [{ id: 'ch-1', type: 'bar' }],
    sheets: [
      {
        id: 's1',
        name: 'Budget',
        columnCount: 6,
        rowCount: 10,
        cells: {
          A1: 'Item',
          B1: 'Q1',
          A2: 'Hosting',
          B2: '1200',
          B3: '800',
          B4: '=SUM(B2:B3)',
          C1: '=literal-text',
        },
        literals: { C1: true },
        columnWidths: { A: 140, B: 110 },
        mergedCells: ['A9:B9'],
        formats: { B2: { bold: true } },
      },
      {
        id: 's2',
        name: 'Notes',
        columnCount: 4,
        rowCount: 5,
        cells: { A1: 'Second tab' },
        extraTabField: 'keep-me',
      },
    ],
  };
}

export function makeItem(
  overrides: Partial<SheetEditorItem> = {}
): SheetEditorItem {
  return {
    id: 'wb-1',
    kind: 'sheet',
    title: 'Budget 2027',
    revision: 2,
    contentSchema: 'sheet',
    contentSchemaVersion: 1,
    content: makeRichWorkbookContent(),
    ...overrides,
  };
}
