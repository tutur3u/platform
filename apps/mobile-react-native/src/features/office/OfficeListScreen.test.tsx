import React from 'react';
import { fireEvent, render, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { OfficeListScreen } from './OfficeListScreen';
import type { OfficeItemSummary } from './types';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider>{ui}</ThemeProvider>);
}

const SHEETS: readonly OfficeItemSummary[] = [
  {
    id: 'sh-1',
    kind: 'sheet',
    title: 'Q4 Budget',
    updatedAtLabel: 'Today',
    dateGroup: 'today',
    extraFields: { revision: 7, schemaVersion: 1 },
  },
  {
    id: 'sh-2',
    kind: 'sheet',
    title: 'Alpha Forecast',
    updatedAtLabel: 'Yesterday',
    dateGroup: 'yesterday',
  },
];

describe('OfficeListScreen', () => {
  it('renders sheet list, validates blank rename, shows rename error inside dialog, preserves extraFields on rename, and hides manage actions when canManage is false', async () => {
    const en = getMessages('en');
    const onRenameItem = jest
      .fn()
      .mockRejectedValueOnce(new Error('Rename failed'))
      .mockResolvedValueOnce(undefined);

    const screen = await renderWithTheme(
      <OfficeListScreen
        scopeKey="u1:ws1"
        kind="sheet"
        status="ready"
        canManage
        items={SHEETS}
        onOpenItem={jest.fn()}
        onRenameItem={onRenameItem}
        onArchiveItem={jest.fn()}
      />
    );

    await fireEvent.press(screen.getByTestId('office-rename-sh-1'));

    // Blank title must keep dialog open with validation error instead of silently closing
    await fireEvent.changeText(
      screen.getByTestId('office-rename-input'),
      '   '
    );
    await fireEvent.press(
      within(screen.getByTestId('office-rename-dialog')).getByText(
        en.commonSave
      )
    );
    expect(screen.getByTestId('office-rename-dialog')).toBeTruthy();
    expect(
      within(screen.getByTestId('office-rename-dialog')).getByText(
        en.commonRequired
      )
    ).toBeTruthy();
    expect(onRenameItem).not.toHaveBeenCalled();

    // Failed rename renders error inside the open dialog and preserves typed title
    await fireEvent.changeText(
      screen.getByTestId('office-rename-input'),
      'Q4 Budget Final'
    );
    await fireEvent.press(
      within(screen.getByTestId('office-rename-dialog')).getByText(
        en.commonSave
      )
    );
    expect(
      within(screen.getByTestId('office-rename-dialog')).getByTestId(
        'office-rename-error'
      )
    ).toBeTruthy();
    expect(screen.getByTestId('office-rename-input').props.value).toBe(
      'Q4 Budget Final'
    );

    // Retry succeeds and preserves extraFields
    await fireEvent.press(
      within(screen.getByTestId('office-rename-dialog')).getByText(
        en.commonSave
      )
    );
    expect(onRenameItem).toHaveBeenLastCalledWith({
      id: 'sh-1',
      title: 'Q4 Budget Final',
      extraFields: { revision: 7, schemaVersion: 1 },
    });

    await screen.rerender(
      <ThemeProvider>
        <OfficeListScreen
          scopeKey="u1:ws1"
          kind="sheet"
          status="error"
          offline
          locale="vi"
          canManage={false}
          items={SHEETS}
          onOpenItem={jest.fn()}
          onRenameItem={onRenameItem}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeTruthy();
    expect(screen.getByTestId('office-item-sh-1')).toBeTruthy();
    expect(screen.queryByTestId('office-rename-sh-1')).toBeNull();
  });

  it('supports creating items, shows archive errors inside open archive dialog, sorts by title, and loads more', async () => {
    const en = getMessages('en');
    const onCreateItem = jest
      .fn()
      .mockRejectedValueOnce(new Error('Create failed'))
      .mockResolvedValueOnce(undefined);
    const onArchiveItem = jest
      .fn()
      .mockRejectedValueOnce(new Error('Archive failed'))
      .mockResolvedValueOnce(undefined);
    const onLoadMore = jest.fn();

    const screen = await renderWithTheme(
      <OfficeListScreen
        scopeKey="u1:ws1"
        kind="sheet"
        status="ready"
        canCreate
        canManage
        hasMore
        items={SHEETS}
        onOpenItem={jest.fn()}
        onCreateItem={onCreateItem}
        onArchiveItem={onArchiveItem}
        onLoadMore={onLoadMore}
      />
    );

    // Create flow: blank validation, error inside dialog, then success
    await fireEvent.press(screen.getByTestId('office-list-create'));
    await fireEvent.press(
      within(screen.getByTestId('office-create-dialog')).getByText(
        en.officeCreate
      )
    );
    expect(
      within(screen.getByTestId('office-create-dialog')).getByText(
        en.commonRequired
      )
    ).toBeTruthy();

    await fireEvent.changeText(
      screen.getByTestId('office-create-input'),
      'Hiring Plan'
    );
    await fireEvent.press(
      within(screen.getByTestId('office-create-dialog')).getByText(
        en.officeCreate
      )
    );
    expect(
      within(screen.getByTestId('office-create-dialog')).getByTestId(
        'office-create-error'
      )
    ).toBeTruthy();

    await fireEvent.press(
      within(screen.getByTestId('office-create-dialog')).getByText(
        en.officeCreate
      )
    );
    expect(onCreateItem).toHaveBeenLastCalledWith({
      kind: 'sheet',
      title: 'Hiring Plan',
    });

    // Archive flow: error inside open dialog, then success
    await fireEvent.press(screen.getByTestId('office-archive-sh-1'));
    const archiveDialog = screen.getByTestId('office-archive-dialog');
    await fireEvent.press(within(archiveDialog).getByText(en.officeArchive));
    expect(
      within(screen.getByTestId('office-archive-dialog')).getByTestId(
        'office-archive-error'
      )
    ).toBeTruthy();

    await fireEvent.press(
      within(screen.getByTestId('office-archive-dialog')).getByText(
        en.officeArchive
      )
    );
    expect(onArchiveItem).toHaveBeenLastCalledWith('sh-1');

    // Alphabetical sort flattens date group headers and sorts Alpha before Q4
    expect(
      within(screen.getByTestId('office-group-today')).getByText(
        en.officeGroupToday
      )
    ).toBeTruthy();
    await fireEvent.press(screen.getByTestId('office-list-sort'));
    await fireEvent.press(
      screen.getByRole('radio', { name: en.officeSortTitle })
    );
    expect(screen.queryByTestId('office-group-today')).toBeNull();
    expect(screen.queryByTestId('office-group-yesterday')).toBeNull();
    const rows = screen.getAllByTestId(/^office-item-/);
    expect(rows[0]!.props.testID).toBe('office-item-sh-2');
    expect(rows[1]!.props.testID).toBe('office-item-sh-1');

    await fireEvent.press(screen.getByTestId('office-list-load-more'));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it('hides create actions and cached items on no-permission', async () => {
    const en = getMessages('en');
    const screen = await renderWithTheme(
      <OfficeListScreen
        scopeKey="u1:ws1"
        kind="slides"
        status="no-permission"
        offline
        canCreate
        canManage
        items={SHEETS}
        onOpenItem={jest.fn()}
        onCreateItem={jest.fn()}
        onRenameItem={jest.fn()}
      />
    );

    expect(screen.getByText(en.officeSlidesTitle)).toBeTruthy();
    expect(screen.getByText(en.screenNoPermissionTitle)).toBeTruthy();
    expect(screen.getByText(en.screenNoPermissionDescription)).toBeTruthy();
    expect(screen.queryByTestId('office-list-create')).toBeNull();
    expect(screen.queryByTestId('office-item-sh-1')).toBeNull();
  });

  it('clears search query and open rename dialog when scopeKey changes and shows unavailable state', async () => {
    const en = getMessages('en');
    const screen = await renderWithTheme(
      <OfficeListScreen
        scopeKey="u1:ws1"
        kind="slides"
        status="ready"
        canManage
        items={SHEETS}
        onOpenItem={jest.fn()}
        onRenameItem={jest.fn()}
      />
    );

    await fireEvent.changeText(screen.getByTestId('office-list-search'), 'Q4');
    await fireEvent.press(screen.getByTestId('office-rename-sh-1'));
    expect(screen.getByTestId('office-rename-dialog')).toBeTruthy();

    await screen.rerender(
      <ThemeProvider>
        <OfficeListScreen
          scopeKey="u2:ws2"
          kind="slides"
          status="ready"
          canManage
          items={SHEETS}
          onOpenItem={jest.fn()}
          onRenameItem={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('office-list-search').props.value).toBe('');
    expect(screen.queryByTestId('office-rename-dialog')).toBeNull();

    await screen.rerender(
      <ThemeProvider>
        <OfficeListScreen
          scopeKey="u2:ws2"
          kind="slides"
          status="ready"
          available={false}
          items={[]}
          onOpenItem={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText(en.officeUnavailableTitle)).toBeTruthy();
  });
});
