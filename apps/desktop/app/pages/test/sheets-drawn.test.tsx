import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nProvider } from '../src/ui/i18n';
import { newSheets } from '../src/ui/office/forms';
import { SheetsWorkbookEditor } from '../src/ui/office/sheets/sheets-workbook-editor';
import { pretendApp } from './pretend-app';

pretendApp('nothing');

test('an open sheet has nothing on it that says the page is not complete', () => {
  const page = renderToStaticMarkup(
    <I18nProvider>
      <SheetsWorkbookEditor
        value={newSheets('Sheet 1')}
        onChange={() => {}}
        labels={{
          grid: { selectAll: 'Select all' },
          formulaBar: {
            nameBox: 'Cell reference',
            nameBoxPlaceholder: 'A1',
            invalidReference: 'No such cell',
            formula: 'Formula',
            formulaPlaceholder: 'Type a value',
          },
          tabs: { tabList: 'Sheets', addSheet: 'Add a sheet' },
          cellEditor: 'Edit the cell',
          undo: 'Undo',
          redo: 'Redo',
          newSheetName: (position) => `Sheet ${position}`,
        }}
      />
    </I18nProvider>
  );
  // The field over the active cell is there, before anything is typed.
  expect(page).toContain('data-idle=""');
  // The app shows a page only once nothing on it has this mark.
  expect(page).not.toContain('data-waiting');
});
