import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { DriveScreen } from './DriveScreen';
import {
  DriveMovePickerSheet,
  DriveMoveSummarySheet,
  DriveUsageSheet,
} from './DriveSheets';
import { formatDriveBytes, type DriveEntry } from './types';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const ENTRIES: readonly DriveEntry[] = [
  { name: 'Docs', isFolder: true },
  { name: 'report.pdf', isFolder: false, size: 1536 },
];

describe('DriveScreen', () => {
  it('renders 2-column grid layout when viewMode is grid and exposes accessibility labels on rows and checkboxes', async () => {
    const { getByTestId } = await wrap(
      <DriveScreen
        status="ready"
        workspaceId="ws-1"
        currentPath=""
        entries={ENTRIES}
        searchQuery=""
        onSearchChange={jest.fn()}
        sortBy="nameAsc"
        onSortChange={jest.fn()}
        viewMode="grid"
        onViewModeChange={jest.fn()}
        canManageDrive
        onNavigatePath={jest.fn()}
        onOpenEntry={jest.fn()}
      />
    );

    const row = getByTestId('drive-entry-report.pdf');
    const gridRow = getByTestId('drive-entry-Docs').parent;
    expect(gridRow).toBeTruthy();
    expect(row.parent).toBe(gridRow);
    expect(gridRow).toHaveStyle({ flexDirection: 'row' });
    expect(gridRow?.children).toHaveLength(2);
    expect(row.props.accessibilityRole).toBe('button');
    expect(row.props.accessibilityLabel).toBe('report.pdf');

    await fireEvent(row, 'longPress');
    expect(
      getByTestId('drive-entry-checkbox-report.pdf').props.accessibilityLabel
    ).toBe('report.pdf');
  });

  it('clears selection when currentPath changes and awaits async delete with error display', async () => {
    const onDeleteEntries = jest
      .fn()
      .mockRejectedValue(new Error('Delete conflict'));
    const { getByTestId, queryByTestId, getAllByText, rerender } = await wrap(
      <DriveScreen
        status="ready"
        scopeKey="acct-1:ws-1"
        workspaceId="ws-1"
        currentPath="Docs"
        entries={ENTRIES}
        searchQuery=""
        onSearchChange={jest.fn()}
        sortBy="nameAsc"
        onSortChange={jest.fn()}
        viewMode="list"
        onViewModeChange={jest.fn()}
        canManageDrive
        onNavigatePath={jest.fn()}
        onOpenEntry={jest.fn()}
        onDeleteEntries={onDeleteEntries}
      />
    );

    await fireEvent(getByTestId('drive-entry-report.pdf'), 'longPress');
    expect(getByTestId('drive-done-selecting')).toBeTruthy();

    await fireEvent.press(getByTestId('drive-delete-selected'));
    const deleteBtns = getAllByText('Delete');
    await fireEvent.press(deleteBtns[deleteBtns.length - 1]!);
    expect(onDeleteEntries).toHaveBeenCalledTimes(1);
    expect(getByTestId('drive-delete-error')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <DriveScreen
          status="ready"
          scopeKey="acct-1:ws-1"
          workspaceId="ws-1"
          currentPath="Docs/Sub"
          entries={ENTRIES}
          searchQuery=""
          onSearchChange={jest.fn()}
          sortBy="nameAsc"
          onSortChange={jest.fn()}
          viewMode="list"
          onViewModeChange={jest.fn()}
          canManageDrive
          onNavigatePath={jest.fn()}
          onOpenEntry={jest.fn()}
          onDeleteEntries={onDeleteEntries}
        />
      </ThemeProvider>
    );
    expect(queryByTestId('drive-done-selecting')).toBeNull();
  });

  it('shows partial movedFiles/totalFiles counts on conflict in DriveMoveSummarySheet and displays path in DriveMovePickerSheet', async () => {
    const { getByText } = await wrap(
      <DriveMoveSummarySheet
        results={[
          {
            name: 'Photos',
            status: 'conflict',
            movedFiles: 2,
            totalFiles: 5,
          },
        ]}
        onClose={jest.fn()}
      />
    );

    expect(getByText(/2/)).toBeTruthy();
    expect(getByText(/5/)).toBeTruthy();

    const { getByTestId } = await wrap(
      <DriveMovePickerSheet
        visible
        sourcePath=""
        browsePath="Archive/2026"
        folders={[]}
        foldersBeingMoved={[]}
        error="Failed to load"
        onBrowsePathChange={jest.fn()}
        onConfirmMove={jest.fn()}
        onClose={jest.fn()}
      />
    );
    expect(getByTestId('drive-move-current-path').props.children).toBe(
      'Archive/2026'
    );
    expect(
      getByTestId('drive-move-here').props.accessibilityState.disabled
    ).toBe(true);
  });

  it('formats Vietnamese byte decimals and grouped file counts and renders fallback when analytics is null', async () => {
    expect(formatDriveBytes(1536, 'vi')).toBe('1,5 KB');
    expect(formatDriveBytes(1536, 'en')).toBe('1.5 KB');

    const { getByText } = await wrap(
      <DriveUsageSheet
        visible
        locale="vi"
        analytics={{
          totalSize: 1536,
          storageLimit: 10240,
          usagePercentage: 15,
          fileCount: 1234,
        }}
        onClose={jest.fn()}
      />
    );
    expect(getByText('1,5 KB')).toBeTruthy();
    expect(getByText('1.234')).toBeTruthy();

    const { getByText: getEmptyText } = await wrap(
      <DriveUsageSheet visible analytics={null} onClose={jest.fn()} />
    );
    expect(getEmptyText('This folder is empty.')).toBeTruthy();
  });

  it('shows only the general Drive title and hides header buttons, search, breadcrumbs, and entries on no-permission', async () => {
    const onBack = jest.fn();
    const onNavigatePath = jest.fn();
    const { getAllByText, getByLabelText, queryByText, queryByTestId } =
      await wrap(
        <DriveScreen
          status="no-permission"
          scopeKey="acct-1:ws-1"
          workspaceId="ws-1"
          currentPath="Projects/Confidential"
          entries={ENTRIES}
          searchQuery=""
          onSearchChange={jest.fn()}
          sortBy="nameAsc"
          onSortChange={jest.fn()}
          viewMode="list"
          onViewModeChange={jest.fn()}
          canManageDrive
          onCreateFolder={jest.fn()}
          onMoveEntries={jest.fn()}
          onDeleteEntries={jest.fn()}
          onNavigatePath={onNavigatePath}
          onOpenEntry={jest.fn()}
          onBack={onBack}
        />
      );

    expect(getAllByText('Drive').length).toBeGreaterThan(0);
    expect(queryByText('Confidential')).toBeNull();
    expect(queryByText('report.pdf')).toBeNull();
    expect(queryByTestId('drive-view-toggle')).toBeNull();
    expect(queryByTestId('drive-sort-button')).toBeNull();
    expect(queryByTestId('drive-usage-button')).toBeNull();
    expect(queryByTestId('drive-create-button')).toBeNull();
    expect(queryByTestId('drive-search')).toBeNull();
    expect(queryByTestId('drive-breadcrumbs-button')).toBeNull();

    await fireEvent.press(getByLabelText('Back'));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onNavigatePath).not.toHaveBeenCalled();
  });
});
