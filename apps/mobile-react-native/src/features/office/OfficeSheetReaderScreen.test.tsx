import React from 'react';
import { fireEvent, render, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { OfficeSheetReaderScreen } from './OfficeSheetReaderScreen';
import type { OfficeSheetWorkbook } from './types';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider>{ui}</ThemeProvider>);
}

const WORKBOOK: OfficeSheetWorkbook = {
  id: 'wb-1',
  title: 'Revenue Plan',
  supported: true,
  activeSheetId: 's-1',
  sheets: [
    {
      id: 's-1',
      name: 'Summary',
      columns: ['A', 'B'],
      rowNumbers: [1, 2],
      cells: {
        A1: {
          address: 'A1',
          displayText: 'Total',
          kind: 'text',
          rawSource: 'Total',
        },
        B1: {
          address: 'B1',
          displayText: '=IF(A1,1,0)',
          kind: 'unsupported',
          rawSource: '=IF(A1,1,0)',
        },
        B2: {
          address: 'B2',
          displayText: '#DIV/0!',
          kind: 'error',
          rawSource: '=1/0',
        },
      },
    },
    {
      id: 's-2',
      name: 'Details',
      columns: ['A'],
      rowNumbers: [1],
      cells: {
        A1: {
          address: 'A1',
          displayText: '42',
          kind: 'number',
          rawSource: '42',
        },
      },
    },
  ],
};

describe('OfficeSheetReaderScreen', () => {
  it('displays read-only badge, inspects unsupported formula cells safely, switches tabs, and resets on scopeKey change', async () => {
    const en = getMessages('en');
    const screen = await renderWithTheme(
      <OfficeSheetReaderScreen
        scopeKey="u1:ws1"
        status="ready"
        workbook={WORKBOOK}
      />
    );

    expect(screen.getByTestId('sheet-reader-readonly-badge')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('sheet-cell-B1'));
    expect(screen.getByTestId('sheet-reader-address').props.children).toBe(
      'B1'
    );
    expect(screen.getByTestId('sheet-reader-web-only')).toBeTruthy();
    expect(screen.getByText(en.sheetsFormulaWebOnly)).toBeTruthy();

    await fireEvent.press(screen.getByTestId('sheet-reader-tabs-s-2'));
    expect(
      within(screen.getByTestId('sheet-cell-A1')).getByText('42')
    ).toBeTruthy();

    await screen.rerender(
      <ThemeProvider>
        <OfficeSheetReaderScreen
          scopeKey="u2:ws2"
          status="ready"
          workbook={WORKBOOK}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('sheet-reader-address').props.children).toBe(
      'A1'
    );
    expect(
      within(screen.getByTestId('sheet-cell-A1')).getByText('Total')
    ).toBeTruthy();
  });

  it('hides workbook title and cached grid on no-permission and shows permission copy instead of unsupported', async () => {
    const en = getMessages('en');
    const screen = await renderWithTheme(
      <OfficeSheetReaderScreen
        scopeKey="u1:ws1"
        status="no-permission"
        offline
        workbook={WORKBOOK}
      />
    );

    expect(screen.getByText(en.officeSheetsTitle)).toBeTruthy();
    expect(screen.queryByText('Revenue Plan')).toBeNull();
    expect(screen.getByText(en.screenNoPermissionTitle)).toBeTruthy();
    expect(screen.getByText(en.screenNoPermissionDescription)).toBeTruthy();
    expect(screen.queryByText(en.officeUnsupportedTitle)).toBeNull();
    expect(screen.queryByTestId('sheet-cell-A1')).toBeNull();
  });

  it('shows unsupported fallback when workbook is null or unsupported, and keeps cached workbook visible offline', async () => {
    const en = getMessages('en');
    const screen = await renderWithTheme(
      <OfficeSheetReaderScreen
        scopeKey="u1:ws1"
        status="ready"
        workbook={null}
      />
    );
    expect(screen.getByTestId('sheet-reader-unsupported')).toBeTruthy();
    expect(screen.getByText(en.officeUnsupportedTitle)).toBeTruthy();

    await screen.rerender(
      <ThemeProvider>
        <OfficeSheetReaderScreen
          scopeKey="u1:ws1"
          status="ready"
          workbook={{ ...WORKBOOK, supported: false }}
        />
      </ThemeProvider>
    );
    expect(screen.getByText(en.officeUnsupportedTitle)).toBeTruthy();
    expect(screen.getByText(en.officeUnsupportedDescription)).toBeTruthy();

    await screen.rerender(
      <ThemeProvider>
        <OfficeSheetReaderScreen
          scopeKey="u1:ws1"
          status="error"
          offline
          locale="vi"
          workbook={WORKBOOK}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeTruthy();
    expect(
      within(screen.getByTestId('sheet-cell-A1')).getByText('Total')
    ).toBeTruthy();
  });
});
