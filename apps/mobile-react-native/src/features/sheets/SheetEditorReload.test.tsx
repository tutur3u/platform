import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import type {
  SheetEditorAccess,
  SheetEditorItem,
  SheetSaveResult,
} from './editTypes';
import { SheetEditorScreen } from './SheetEditorScreen';

const FULL_ACCESS: SheetEditorAccess = {
  canRead: true,
  canEdit: true,
  canManage: true,
};

function makeItem(overrides: Partial<SheetEditorItem> = {}): SheetEditorItem {
  return {
    id: 'wb-1',
    kind: 'sheet',
    title: 'Budget 2027',
    revision: 2,
    contentSchema: 'sheet',
    contentSchemaVersion: 1,
    content: {
      activeSheetId: 's1',
      sheets: [
        {
          id: 's1',
          name: 'Budget',
          columnCount: 6,
          rowCount: 10,
          cells: { B2: '1200', B3: '800', B4: '=SUM(B2:B3)' },
        },
      ],
    },
    ...overrides,
  };
}

describe('SheetEditorScreen reloads', () => {
  it('keeps typed cells while a reload passes no workbook, asks before leaving, and shows them to no other account', async () => {
    const en = getMessages('en');
    const onBack = jest.fn();
    const view = (
      status: 'ready' | 'loading',
      item: SheetEditorItem | null,
      scopeKey = 'u1:ws1'
    ) => (
      <ThemeProvider mode="light">
        <SheetEditorScreen
          scopeKey={scopeKey}
          status={status}
          item={item}
          access={FULL_ACCESS}
          onSave={jest.fn()}
          onBack={onBack}
        />
      </ThemeProvider>
    );
    const screen = await render(view('ready', makeItem()));
    await fireEvent.press(screen.getByTestId('sheet-cell-B2'));
    await fireEvent.changeText(
      screen.getByTestId('sheet-formula-bar-input'),
      '1500'
    );
    await fireEvent(
      screen.getByTestId('sheet-formula-bar-input'),
      'submitEditing'
    );

    await screen.rerender(view('loading', null));
    await fireEvent.press(screen.getByLabelText(en.navBack));
    expect(onBack).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText(en.commonCancel));

    await screen.rerender(view('ready', makeItem()));
    expect(screen.getByText('2300')).toBeTruthy();

    await screen.rerender(view('ready', makeItem(), 'u2:ws1'));
    expect(screen.getByText('2000')).toBeTruthy();
  });

  it('ignores an answer older than the last save', async () => {
    const onSave = jest.fn(async (): Promise<SheetSaveResult> => ({
      status: 'saved',
      revision: 3,
    }));
    const view = (item: SheetEditorItem) => (
      <ThemeProvider mode="light">
        <SheetEditorScreen
          scopeKey="u1:ws1"
          status="ready"
          item={item}
          access={FULL_ACCESS}
          onSave={onSave}
        />
      </ThemeProvider>
    );
    const screen = await render(view(makeItem()));
    await fireEvent.press(screen.getByTestId('sheet-cell-B2'));
    await fireEvent.changeText(
      screen.getByTestId('sheet-formula-bar-input'),
      '1500'
    );
    await fireEvent(
      screen.getByTestId('sheet-formula-bar-input'),
      'submitEditing'
    );
    await fireEvent.press(screen.getByTestId('sheet-save-button'));
    expect(onSave).toHaveBeenCalledTimes(1);

    await screen.rerender(view(makeItem({ revision: 2 })));
    expect(screen.getByText('2300')).toBeTruthy();
  });

  it('clean reload passing item: null keeps revision so a stale revision cannot overwrite saved cells', async () => {
    const onSave = jest.fn(async (): Promise<SheetSaveResult> => ({
      status: 'saved',
      revision: 3,
    }));
    const view = (
      status: 'ready' | 'loading',
      item: SheetEditorItem | null
    ) => (
      <ThemeProvider mode="light">
        <SheetEditorScreen
          scopeKey="u1:ws1"
          status={status}
          item={item}
          access={FULL_ACCESS}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    const screen = await render(view('ready', makeItem()));
    await fireEvent.press(screen.getByTestId('sheet-cell-B2'));
    await fireEvent.changeText(
      screen.getByTestId('sheet-formula-bar-input'),
      '1500'
    );
    await fireEvent(
      screen.getByTestId('sheet-formula-bar-input'),
      'submitEditing'
    );
    await fireEvent.press(screen.getByTestId('sheet-save-button'));
    expect(onSave).toHaveBeenCalledTimes(1);

    // Clean reload briefly passes item: null, then a stale revision 2 arrives.
    await screen.rerender(view('loading', null));
    await screen.rerender(view('ready', makeItem({ revision: 2 })));
    expect(screen.getByText('2300')).toBeTruthy();
  });

  it('offline reload passing item: null while dirty keeps the open spreadsheet visible instead of unsupported error', async () => {
    const view = (
      status: 'ready' | 'loading',
      item: SheetEditorItem | null,
      offline: boolean
    ) => (
      <ThemeProvider mode="light">
        <SheetEditorScreen
          scopeKey="u1:ws1"
          status={status}
          offline={offline}
          item={item}
          access={FULL_ACCESS}
          onSave={jest.fn()}
        />
      </ThemeProvider>
    );

    const screen = await render(view('ready', makeItem(), false));
    await fireEvent.press(screen.getByTestId('sheet-cell-B2'));
    await fireEvent.changeText(
      screen.getByTestId('sheet-formula-bar-input'),
      '1500'
    );
    await fireEvent(
      screen.getByTestId('sheet-formula-bar-input'),
      'submitEditing'
    );

    await screen.rerender(view('loading', null, true));
    expect(screen.queryByTestId('sheet-editor-unsupported')).toBeNull();
    expect(screen.getByTestId('sheet-grid')).toBeTruthy();
    expect(screen.getByText('2300')).toBeTruthy();
  });

  it('keeps the chosen worksheet tab across a same-revision background refresh', async () => {
    const twoTabItem = () =>
      makeItem({
        content: {
          activeSheetId: 's1',
          sheets: [
            {
              id: 's1',
              name: 'Budget',
              columnCount: 6,
              rowCount: 10,
              cells: { A1: 'Tab 1 Value' },
            },
            {
              id: 's2',
              name: 'Forecast',
              columnCount: 6,
              rowCount: 10,
              cells: { A1: 'Tab 2 Value' },
            },
          ],
        },
      });

    const view = (item: SheetEditorItem) => (
      <ThemeProvider mode="light">
        <SheetEditorScreen
          scopeKey="u1:ws1"
          status="ready"
          item={item}
          access={FULL_ACCESS}
        />
      </ThemeProvider>
    );

    const screen = await render(view(twoTabItem()));
    await fireEvent.press(screen.getByText('Forecast'));
    expect(screen.getByText('Tab 2 Value')).toBeTruthy();

    await screen.rerender(view(twoTabItem()));
    expect(screen.getByText('Tab 2 Value')).toBeTruthy();
  });

  it('scrolls horizontally past column L without snapping back to column A', async () => {
    const wideItem = makeItem({
      content: {
        activeSheetId: 's1',
        sheets: [
          {
            id: 's1',
            name: 'Wide',
            columnCount: 30,
            rowCount: 5,
            cells: { A1: 'Start', P1: 'Far Cell' },
          },
        ],
      },
    });

    const screen = await render(
      <ThemeProvider mode="light">
        <SheetEditorScreen
          scopeKey="u1:ws1"
          status="ready"
          item={wideItem}
          access={FULL_ACCESS}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('sheet-cell-P1')).toBeNull();
    const scrollView = screen.getByTestId('sheet-grid-scroll');
    await fireEvent.scroll(scrollView, {
      nativeEvent: { contentOffset: { x: 14 * 104, y: 0 } },
    });

    expect(screen.getByTestId('sheet-cell-P1')).toBeTruthy();
    expect(screen.getByText('Far Cell')).toBeTruthy();
  });

  it('unmounts open rename dialog immediately on no-permission with no workbook title leak', async () => {
    const view = (status: 'ready' | 'no-permission', canRead: boolean) => (
      <ThemeProvider mode="light">
        <SheetEditorScreen
          scopeKey="u1:ws1"
          status={status}
          item={makeItem({ title: 'Secret Financials' })}
          access={{ canRead, canEdit: canRead, canManage: canRead }}
          onRename={jest.fn()}
        />
      </ThemeProvider>
    );

    const screen = await render(view('ready', true));
    await fireEvent.press(screen.getByTestId('sheet-rename-button'));
    expect(screen.getByTestId('sheet-rename-dialog')).toBeTruthy();

    await screen.rerender(view('no-permission', false));
    expect(screen.queryByTestId('sheet-rename-dialog')).toBeNull();
    expect(screen.queryByText('Secret Financials')).toBeNull();
  });
});
