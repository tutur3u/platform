import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import type { SheetSavePayload, SheetSaveResult } from './editTypes';
import { SheetEditorScreen } from './SheetEditorScreen';
import {
  FULL_ACCESS,
  READ_ONLY_ACCESS,
  makeItem,
  wrap,
} from './sheetEditorTestFixtures';

describe('SheetEditorScreen states and safety', () => {
  it('prevents double-save while in flight, keeps typed edits on offline/failed save in vi, and ignores late responses after scopeKey or sheet change', async () => {
    const vi = getMessages('vi');
    let resolveSave!: (result: SheetSaveResult) => void;
    const onSave = jest.fn<Promise<SheetSaveResult>, [SheetSavePayload]>(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        })
    );

    const screen = await wrap(
      <SheetEditorScreen
        scopeKey="u1:ws1"
        status="ready"
        offline
        locale="vi"
        item={makeItem()}
        access={FULL_ACCESS}
        onSave={onSave}
      />
    );

    await fireEvent.press(screen.getByTestId('sheet-cell-B2'));
    await fireEvent.changeText(
      screen.getByTestId('sheet-formula-bar-input'),
      '1550'
    );
    await fireEvent(
      screen.getByTestId('sheet-formula-bar-input'),
      'submitEditing'
    );

    // Second tap while promise is open never saves twice.
    await fireEvent.press(screen.getByTestId('sheet-save-button'));
    await fireEvent.press(screen.getByTestId('sheet-save-button'));
    expect(onSave).toHaveBeenCalledTimes(1);

    // Failed save keeps typed edits and shows Vietnamese error banner.
    await act(async () => {
      resolveSave({ status: 'error' });
      await Promise.resolve();
    });
    expect(screen.getByTestId('sheet-editor-save-error')).toBeTruthy();
    expect(
      screen.getAllByText(vi.officeSaveFailed).length
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('2350')).toBeTruthy();

    // Start another save, then change scopeKey before it finishes.
    await fireEvent.press(screen.getByTestId('sheet-save-button'));
    expect(onSave).toHaveBeenCalledTimes(2);

    await screen.rerender(
      <ThemeProvider mode="light">
        <SheetEditorScreen
          scopeKey="u2:ws2"
          status="ready"
          locale="vi"
          item={makeItem({ id: 'wb-2', title: 'Other sheet' })}
          access={FULL_ACCESS}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    // Late conflict response for the previous scope changes nothing on the new sheet.
    await act(async () => {
      resolveSave({ status: 'conflict' });
      await Promise.resolve();
    });
    expect(screen.queryByTestId('sheet-conflict-dialog')).toBeNull();
    expect(screen.queryByTestId('sheet-editor-save-error')).toBeNull();
    expect(screen.getByText('2000')).toBeTruthy();
  });

  it('asks before leaving with unsaved changes via header Back and Android hardware back, including after closing the cell editor', async () => {
    const en = getMessages('en');
    const onBack = jest.fn();
    let hardwareBackCb: (() => boolean) | undefined;
    const addSpy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_event, handler) => {
        hardwareBackCb = handler as () => boolean;
        return { remove: jest.fn() };
      });

    try {
      const screen = await wrap(
        <SheetEditorScreen
          scopeKey="u1:ws1"
          status="ready"
          item={makeItem()}
          access={FULL_ACCESS}
          onSave={jest.fn()}
          onBack={onBack}
        />
      );

      // Edit via cell editor sheet and confirm (sheet closes, workbook is dirty).
      await fireEvent.press(screen.getByTestId('sheet-cell-B2'));
      await fireEvent.press(screen.getByTestId('sheet-cell-B2'));
      await fireEvent.changeText(
        screen.getByTestId('sheet-cell-editor-input'),
        '1700'
      );
      await fireEvent.press(screen.getByTestId('sheet-cell-editor-save'));

      // Header Back opens discard dialog.
      await fireEvent.press(screen.getByLabelText(en.navBack));
      expect(screen.getByTestId('sheet-discard-dialog')).toBeTruthy();
      expect(onBack).not.toHaveBeenCalled();

      await fireEvent.press(screen.getByText(en.commonCancel));
      expect(onBack).not.toHaveBeenCalled();

      // Android hardware back also opens discard dialog.
      let handled = false;
      await act(async () => {
        handled = hardwareBackCb?.() ?? false;
      });
      expect(handled).toBe(true);
      expect(screen.getByTestId('sheet-discard-dialog')).toBeTruthy();

      await fireEvent.press(screen.getByText(en.officeDiscard));
      expect(onBack).toHaveBeenCalledTimes(1);
    } finally {
      addSpy.mockRestore();
    }
  });

  it('opens unreadable or unsupported sheets read-only and never saves; enforces no-permission, read-only, loading, error, and empty workbook creation', async () => {
    const en = getMessages('en');
    const onSave = jest.fn();
    const onRetry = jest.fn();

    // 1. Unreadable content -> unsupported, read-only, no Save/Add controls.
    const screen = await wrap(
      <SheetEditorScreen
        scopeKey="u1:ws1"
        status="ready"
        item={makeItem({
          content: {
            activeSheetId: 's1',
            sheets: [
              {
                id: 's1',
                name: 'Bad',
                columnCount: 2,
                rowCount: 2,
                cells: { a1: '1' },
              },
            ],
          },
        })}
        access={FULL_ACCESS}
        onSave={onSave}
      />
    );
    expect(screen.getByTestId('sheet-editor-unsupported')).toBeTruthy();
    expect(screen.queryByTestId('sheet-save-button')).toBeNull();
    expect(screen.queryByTestId('sheet-add-tab-button')).toBeNull();

    // 2. no-permission hides workbook title, buttons, and cached content even offline.
    await screen.rerender(
      <ThemeProvider mode="light">
        <SheetEditorScreen
          scopeKey="u1:ws1"
          status="no-permission"
          offline
          item={makeItem()}
          access={FULL_ACCESS}
          onSave={onSave}
        />
      </ThemeProvider>
    );
    expect(screen.getByText(en.officeSheetsTitle)).toBeTruthy();
    expect(screen.queryByText('Budget 2027')).toBeNull();
    expect(screen.queryByTestId('sheet-save-button')).toBeNull();
    expect(screen.queryByTestId('sheet-cell-A1')).toBeNull();

    // 3. Read-only access (canEdit: false) hides Save and Add Sheet, blocks cell editor.
    await screen.rerender(
      <ThemeProvider mode="light">
        <SheetEditorScreen
          scopeKey="u1:ws1"
          status="ready"
          item={makeItem()}
          access={READ_ONLY_ACCESS}
          onSave={onSave}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('sheet-editor-readonly-badge')).toBeTruthy();
    expect(screen.queryByTestId('sheet-save-button')).toBeNull();
    expect(screen.queryByTestId('sheet-add-tab-button')).toBeNull();
    await fireEvent.press(screen.getByTestId('sheet-cell-B2'));
    await fireEvent.press(screen.getByTestId('sheet-cell-B2'));
    expect(screen.queryByTestId('sheet-cell-editor-sheet')).toBeNull();

    // 4. Read-only on revision 0 even when canEdit is true.
    await screen.rerender(
      <ThemeProvider mode="light">
        <SheetEditorScreen
          scopeKey="u1:ws1"
          status="ready"
          key="zero-revision"
          item={makeItem({ revision: 0 })}
          access={FULL_ACCESS}
          onSave={onSave}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('sheet-editor-readonly-badge')).toBeTruthy();
    expect(screen.queryByTestId('sheet-save-button')).toBeNull();

    // 5. Wrong kind (slides) opens unsupported without leaking workbook title.
    await screen.rerender(
      <ThemeProvider mode="light">
        <SheetEditorScreen
          scopeKey="u1:ws1"
          status="ready"
          item={makeItem({ kind: 'slides', title: 'Secret Deck' })}
          access={FULL_ACCESS}
          onSave={onSave}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('sheet-editor-unsupported')).toBeTruthy();
    expect(screen.queryByText('Secret Deck')).toBeNull();

    // 6. Loading and Error states with retry.
    await screen.rerender(
      <ThemeProvider mode="light">
        <SheetEditorScreen
          scopeKey="u1:ws1"
          status="loading"
          item={null}
          access={FULL_ACCESS}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('sheet-save-button')).toBeNull();

    await screen.rerender(
      <ThemeProvider mode="light">
        <SheetEditorScreen
          scopeKey="u1:ws1"
          status="error"
          item={null}
          access={FULL_ACCESS}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText(en.commonRetry));
    expect(onRetry).toHaveBeenCalledTimes(1);

    // 7. Empty new workbook (content: null) initializes Sheet 1 and supports adding Sheet 2.
    let seq = 0;
    await screen.rerender(
      <ThemeProvider mode="light">
        <SheetEditorScreen
          scopeKey="u1:ws1"
          status="ready"
          item={makeItem({
            id: 'wb-new',
            contentSchema: '',
            contentSchemaVersion: 0,
            content: null,
          })}
          access={FULL_ACCESS}
          onSave={onSave}
          generateSheetId={() => `sheet-${++seq}`}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Sheet 1')).toBeTruthy();
    expect(screen.getByTestId('sheet-editor-save-status').props.children).toBe(
      en.officeSaved
    );

    await fireEvent.press(screen.getByTestId('sheet-add-tab-button'));
    expect(screen.getByText('Sheet 2')).toBeTruthy();
    expect(screen.getByTestId('sheet-editor-save-status').props.children).toBe(
      en.officeUnsaved
    );
    expect(onSave).not.toHaveBeenCalled();
  });

  it('rejects non-newer revision responses, keeps edits made during an in-flight save dirty, and validates inline rename', async () => {
    const en = getMessages('en');
    let resolveSave!: (result: SheetSaveResult) => void;
    const onSave = jest.fn<Promise<SheetSaveResult>, [SheetSavePayload]>(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        })
    );
    const onRename = jest.fn(async (title: string) => title);

    const screen = await wrap(
      <SheetEditorScreen
        scopeKey="u1:ws1"
        status="ready"
        item={makeItem()}
        access={FULL_ACCESS}
        onSave={onSave}
        onRename={onRename}
      />
    );

    // Edit B2 and start saving.
    await fireEvent.press(screen.getByTestId('sheet-cell-B2'));
    await fireEvent.changeText(
      screen.getByTestId('sheet-formula-bar-input'),
      '1300'
    );
    await fireEvent(
      screen.getByTestId('sheet-formula-bar-input'),
      'submitEditing'
    );
    await fireEvent.press(screen.getByTestId('sheet-save-button'));

    // Server returns same revision (2 <= 2): must remain dirty and show error.
    await act(async () => {
      resolveSave({ status: 'saved', revision: 2 });
      await Promise.resolve();
    });
    expect(screen.getByTestId('sheet-editor-save-error')).toBeTruthy();

    // Start another save and make an extra edit while save is in flight.
    await fireEvent.press(screen.getByTestId('sheet-save-button'));
    await fireEvent.press(screen.getByTestId('sheet-cell-B3'));
    await fireEvent.changeText(
      screen.getByTestId('sheet-formula-bar-input'),
      '900'
    );
    await fireEvent(
      screen.getByTestId('sheet-formula-bar-input'),
      'submitEditing'
    );

    await act(async () => {
      resolveSave({ status: 'saved', revision: 3 });
      await Promise.resolve();
    });
    // Because B3 changed during flight, workbook stays dirty for the newer edit.
    expect(screen.getByTestId('sheet-editor-save-status').props.children).toBe(
      en.officeUnsaved
    );

    // Inline rename rejects empty input and updates title on valid input.
    await fireEvent.press(screen.getByTestId('sheet-rename-button'));
    const renameDialog = within(screen.getByTestId('sheet-rename-dialog'));
    await fireEvent.changeText(screen.getByTestId('sheet-rename-input'), '   ');
    await fireEvent.press(renameDialog.getByText(en.commonSave));
    expect(renameDialog.getByText(en.commonRequired)).toBeTruthy();
    expect(onRename).not.toHaveBeenCalled();

    await fireEvent.changeText(
      screen.getByTestId('sheet-rename-input'),
      'Budget 2028'
    );
    await fireEvent.press(renameDialog.getByText(en.commonSave));
    expect(onRename).toHaveBeenCalledWith('Budget 2028');
    expect(screen.getByText('Budget 2028')).toBeTruthy();
  });
});
