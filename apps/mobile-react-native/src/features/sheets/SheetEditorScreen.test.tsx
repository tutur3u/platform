import React from 'react';
import { fireEvent } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import {
  SHEET_LIMITS,
  type SheetSavePayload,
  type SheetSaveResult,
} from './editTypes';
import { SheetEditorScreen } from './SheetEditorScreen';
import {
  FULL_ACCESS,
  makeItem,
  makeRichWorkbookContent,
  tapCellTwice,
  wrap,
} from './sheetEditorTestFixtures';

describe('SheetEditorScreen', () => {
  it('round-trips open -> edit one cell in cell editor sheet -> save and keeps every unknown field, format, merge, width, chart, literal, and other tab unchanged', async () => {
    const en = getMessages('en');
    const initialContent = makeRichWorkbookContent();
    const onSave = jest.fn<Promise<SheetSaveResult>, [SheetSavePayload]>(
      async () => ({ status: 'saved', revision: 3 })
    );

    const screen = await wrap(
      <SheetEditorScreen
        scopeKey="u1:ws1"
        status="ready"
        item={makeItem({ content: initialContent })}
        access={FULL_ACCESS}
        onSave={onSave}
      />
    );

    expect(screen.getByText('2000')).toBeTruthy();
    expect(screen.getByTestId('sheet-editor-save-status').props.children).toBe(
      en.officeSaved
    );

    // Double-tap B2 to open the phone cell editor sheet.
    await tapCellTwice(screen, 'B2');

    expect(screen.getByTestId('sheet-cell-editor-sheet')).toBeTruthy();
    expect(screen.getByText(en.sheetsCellEditor)).toBeTruthy();
    expect(
      screen.getByTestId('sheet-cell-editor-input').props.placeholder
    ).toBe(en.sheetsFormulaPlaceholder);

    // Cancelling leaves B2 untouched and dirty false.
    await fireEvent.changeText(
      screen.getByTestId('sheet-cell-editor-input'),
      '9999'
    );
    await fireEvent.press(screen.getByTestId('sheet-cell-editor-cancel'));
    expect(screen.getByText('1200')).toBeTruthy();
    expect(screen.getByTestId('sheet-editor-save-status').props.children).toBe(
      en.officeSaved
    );

    // Double-tap B2 again, update to 1500, and confirm.
    await tapCellTwice(screen, 'B2');
    await fireEvent.changeText(
      screen.getByTestId('sheet-cell-editor-input'),
      '1500'
    );
    await fireEvent.press(screen.getByTestId('sheet-cell-editor-save'));

    expect(screen.getByText('2300')).toBeTruthy();
    expect(screen.getByTestId('sheet-editor-save-status').props.children).toBe(
      en.officeUnsaved
    );

    await fireEvent.press(screen.getByTestId('sheet-save-button'));
    expect(onSave).toHaveBeenCalledTimes(1);

    const sent = onSave.mock.calls[0]![0];
    const expectedContent = JSON.parse(
      JSON.stringify(initialContent)
    ) as Record<string, unknown>;
    const expectedSheets = expectedContent['sheets'] as Array<
      Record<string, unknown>
    >;
    (expectedSheets[0]!['cells'] as Record<string, string>)['B2'] = '1500';

    expect(sent).toEqual({
      content: expectedContent,
      content_schema_version: 1,
      base_revision: 2,
      checkpoint: true,
    });
    expect(screen.getByTestId('sheet-editor-save-status').props.children).toBe(
      en.officeSaved
    );
  });

  it.each([
    [300, true],
    [301, false],
  ])(
    'opens the cell editor on two taps %i ms apart: %s',
    async (gapMs, opens) => {
      const screen = await wrap(
        <SheetEditorScreen
          scopeKey="u1:ws1"
          status="ready"
          item={makeItem()}
          access={FULL_ACCESS}
          onSave={jest.fn()}
        />
      );

      await tapCellTwice(screen, 'B2', gapMs);

      expect(screen.queryByTestId('sheet-cell-editor-sheet') !== null).toBe(
        opens
      );
    }
  );

  it('keeps typed formulas, long numbers, leading zeros, and comma/dot verbatim, and ignores non-changes and tab switches for dirty state', async () => {
    const en = getMessages('en');
    const onSave = jest.fn<Promise<SheetSaveResult>, [SheetSavePayload]>(
      async () => ({ status: 'saved', revision: 3 })
    );

    const screen = await wrap(
      <SheetEditorScreen
        scopeKey="u1:ws1"
        status="ready"
        item={makeItem()}
        access={FULL_ACCESS}
        onSave={onSave}
      />
    );

    // Switching tabs does not mark the workbook dirty.
    await fireEvent.press(screen.getByTestId('sheet-editor-tabs-s2'));
    expect(screen.getByText('Second tab')).toBeTruthy();
    expect(screen.getByTestId('sheet-editor-save-status').props.children).toBe(
      en.officeSaved
    );

    await fireEvent.press(screen.getByTestId('sheet-editor-tabs-s1'));

    // Opening B2 and saving the exact same value keeps dirty false.
    await tapCellTwice(screen, 'B2');
    await fireEvent.press(screen.getByTestId('sheet-cell-editor-save'));
    expect(screen.getByTestId('sheet-editor-save-status').props.children).toBe(
      en.officeSaved
    );

    // Type leading zeros, comma number, long number, and formula via formula bar.
    await fireEvent.press(screen.getByTestId('sheet-cell-A3'));
    await fireEvent.changeText(
      screen.getByTestId('sheet-formula-bar-input'),
      '007'
    );
    await fireEvent(
      screen.getByTestId('sheet-formula-bar-input'),
      'submitEditing'
    );

    await fireEvent.changeText(
      screen.getByTestId('sheet-formula-bar-input'),
      '100,50'
    );
    await fireEvent(
      screen.getByTestId('sheet-formula-bar-input'),
      'submitEditing'
    );

    await fireEvent.changeText(
      screen.getByTestId('sheet-formula-bar-input'),
      '12345678901234567890'
    );
    await fireEvent(
      screen.getByTestId('sheet-formula-bar-input'),
      'submitEditing'
    );

    // Leave formula pending in formula bar and press Save directly (flushes draft).
    await fireEvent.changeText(
      screen.getByTestId('sheet-formula-bar-input'),
      '=SUM(B2:B3)'
    );
    await fireEvent.press(screen.getByTestId('sheet-save-button'));

    expect(onSave).toHaveBeenCalledTimes(1);
    const cells = onSave.mock.calls[0]![0].content.sheets[0]!.cells;
    expect(cells['A3']).toBe('007');
    expect(cells['A4']).toBe('100,50');
    expect(cells['A5']).toBe('12345678901234567890');
    expect(cells['A6']).toBe('=SUM(B2:B3)');
  });

  it('explains server text-length limit at the cell and blocks saving oversized input', async () => {
    const onSave = jest.fn<Promise<SheetSaveResult>, [SheetSavePayload]>(
      async () => ({ status: 'saved', revision: 3 })
    );

    const screen = await wrap(
      <SheetEditorScreen
        scopeKey="u1:ws1"
        status="ready"
        item={makeItem()}
        access={FULL_ACCESS}
        onSave={onSave}
      />
    );

    await tapCellTwice(screen, 'A1');

    const oversized = 'x'.repeat(SHEET_LIMITS.maxCellChars + 1);
    await fireEvent.changeText(
      screen.getByTestId('sheet-cell-editor-input'),
      oversized
    );

    expect(
      screen.getByText(
        `Cell text can be at most ${SHEET_LIMITS.maxCellChars} characters.`
      )
    ).toBeTruthy();
    expect(
      screen.getByTestId('sheet-cell-editor-save').props.accessibilityState
        .disabled
    ).toBe(true);
    await fireEvent.press(screen.getByTestId('sheet-cell-editor-save'));
    expect(onSave).not.toHaveBeenCalled();
  });

  it('handles 409 conflict without overwriting silently, keeps draft on Cancel, and reloads on Open latest version', async () => {
    const en = getMessages('en');
    const onSave = jest.fn<Promise<SheetSaveResult>, [SheetSavePayload]>(
      async () => ({ status: 'conflict', currentRevision: 3 })
    );
    const onReload = jest.fn(async () => undefined);

    const screen = await wrap(
      <SheetEditorScreen
        scopeKey="u1:ws1"
        status="ready"
        item={makeItem()}
        access={FULL_ACCESS}
        onSave={onSave}
        onReload={onReload}
      />
    );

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
    expect(screen.getByTestId('sheet-conflict-dialog')).toBeTruthy();
    expect(screen.getByText(en.officeConflictTitle)).toBeTruthy();

    // Cancel keeps user edits and leaves status at error until next edit.
    await fireEvent.press(screen.getByText(en.commonCancel));
    expect(screen.getByText('2300')).toBeTruthy();
    expect(screen.getByTestId('sheet-editor-save-status').props.children).toBe(
      en.officeSaveFailed
    );

    // Next edit clears error state back to dirty.
    await fireEvent.press(screen.getByTestId('sheet-cell-B2'));
    await fireEvent.changeText(
      screen.getByTestId('sheet-formula-bar-input'),
      '1600'
    );
    await fireEvent(
      screen.getByTestId('sheet-formula-bar-input'),
      'submitEditing'
    );
    expect(screen.getByTestId('sheet-editor-save-status').props.children).toBe(
      en.officeUnsaved
    );

    // Save again -> conflict -> Open latest version triggers reload and drops stale draft.
    await fireEvent.press(screen.getByTestId('sheet-save-button'));
    await fireEvent.press(screen.getByText(en.officeConflictOpenLatest));
    expect(onReload).toHaveBeenCalledTimes(1);

    const serverLatest = makeItem({
      revision: 3,
      content: {
        ...makeRichWorkbookContent(),
        sheets: [
          {
            ...makeRichWorkbookContent().sheets[0]!,
            cells: {
              ...makeRichWorkbookContent().sheets[0]!.cells,
              B2: '1900',
            },
          },
          makeRichWorkbookContent().sheets[1]!,
        ],
      },
    });
    await screen.rerender(
      <ThemeProvider mode="light">
        <SheetEditorScreen
          scopeKey="u1:ws1"
          status="ready"
          item={serverLatest}
          access={FULL_ACCESS}
          onSave={onSave}
          onReload={onReload}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('2700')).toBeTruthy();
    expect(screen.getByTestId('sheet-editor-save-status').props.children).toBe(
      en.officeSaved
    );
  });
});
