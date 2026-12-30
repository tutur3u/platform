import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { DriveExportLinksSheet } from './DriveExportLinksSheet';
import type { DriveExportLinksData } from './partsTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const EXPORT_DATA: DriveExportLinksData = {
  scopeKey: 'acct-1:ws-1',
  folderPath: 'Exports/Campaign',
  folderName: 'Campaign',
  files: [
    {
      path: 'Exports/Campaign/brief.pdf',
      relativePath: 'brief.pdf',
      url: 'https://tuturuuu.com/api/v1/workspaces/ws-1/storage/export/tok123/brief.pdf',
      size: 2048,
      contentType: 'application/pdf',
    },
    {
      path: 'Exports/Campaign/unsafe.txt',
      relativePath: 'unsafe.txt',
      url: 'http://insecure.example.invalid/storage/export/tok123/unsafe.txt',
      size: 512,
      contentType: 'text/plain',
    },
  ],
};

describe('DriveExportLinksSheet', () => {
  it('explains who can open links without naming an unconfirmed time when ttlSeconds is null, and prevents double submit', async () => {
    let resolveCreate!: (data: DriveExportLinksData) => void;
    const onCreateExportLinks = jest.fn(
      () =>
        new Promise<DriveExportLinksData>((resolve) => {
          resolveCreate = resolve;
        })
    );

    const { getByTestId, getByText, queryByText } = await wrap(
      <DriveExportLinksSheet
        visible
        scopeKey="acct-1:ws-1"
        folderPath="Exports/Campaign"
        canManageDrive
        status="confirm"
        ttlSeconds={null}
        onCreateExportLinks={onCreateExportLinks}
        onCopyLink={jest.fn()}
        onClose={jest.fn()}
      />
    );

    expect(getByTestId('drive-export-confirm')).toBeTruthy();
    expect(getByTestId('drive-export-access-disclosure')).toBeTruthy();
    expect(getByTestId('drive-export-duration-disclosure')).toBeTruthy();
    expect(getByText(/Anyone with the link/i)).toBeTruthy();
    expect(queryByText(/7 days/i)).toBeNull();
    expect(queryByText(/15-minute/i)).toBeNull();

    const createBtn = getByTestId('drive-export-create-button');
    await fireEvent.press(createBtn);
    await fireEvent.press(createBtn);
    expect(onCreateExportLinks).toHaveBeenCalledTimes(1);
    expect(onCreateExportLinks).toHaveBeenCalledWith('Exports/Campaign');

    await act(async () => {
      resolveCreate(EXPORT_DATA);
    });

    expect(getByTestId('drive-export-list')).toBeTruthy();
    expect(getByText('brief.pdf')).toBeTruthy();
  });

  it('shows the host-confirmed ttlSeconds without naming an unconfirmed redirect duration', async () => {
    const { getByText, queryByText } = await wrap(
      <DriveExportLinksSheet
        visible
        scopeKey="acct-1:ws-1"
        folderPath="Exports/Campaign"
        canManageDrive
        status="confirm"
        ttlSeconds={3 * 24 * 60 * 60}
        onCreateExportLinks={jest.fn()}
        onClose={jest.fn()}
      />
    );

    expect(getByText(/3 days/i)).toBeTruthy();
    expect(queryByText(/15-minute/i)).toBeNull();
  });

  it('exposes only Copy, Share, and Open for checked HTTPS links and refuses non-HTTPS links', async () => {
    const onCopyLink = jest.fn();
    const onShareLink = jest.fn();
    const onOpenLink = jest.fn();

    const { getByTestId, queryByTestId, queryByText } = await wrap(
      <DriveExportLinksSheet
        visible
        scopeKey="acct-1:ws-1"
        folderPath="Exports/Campaign"
        canManageDrive
        status="ready"
        data={EXPORT_DATA}
        ttlSeconds={null}
        onCopyLink={onCopyLink}
        onShareLink={onShareLink}
        onOpenLink={onOpenLink}
        onClose={jest.fn()}
      />
    );

    // The secret token path is not printed in the list UI.
    expect(queryByText(/tok123/)).toBeNull();
    // Non-HTTPS link has no action menu button.
    expect(queryByTestId('drive-export-link-more-1')).toBeNull();

    // Open link actions for the checked HTTPS link.
    await fireEvent.press(getByTestId('drive-export-link-more-0'));
    expect(getByTestId('drive-export-link-actions-sheet')).toBeTruthy();

    await fireEvent.press(getByTestId('drive-export-action-copy'));
    expect(onCopyLink).toHaveBeenCalledWith(
      EXPORT_DATA.files[0]!.url,
      EXPORT_DATA.files[0]
    );
    expect(getByTestId('drive-export-feedback-banner')).toBeTruthy();

    await fireEvent.press(getByTestId('drive-export-link-more-0'));
    await fireEvent.press(getByTestId('drive-export-action-share'));
    expect(onShareLink).toHaveBeenCalledWith(
      EXPORT_DATA.files[0]!.url,
      EXPORT_DATA.files[0]
    );

    await fireEvent.press(getByTestId('drive-export-link-more-0'));
    await fireEvent.press(getByTestId('drive-export-action-open'));
    expect(onOpenLink).toHaveBeenCalledWith(
      EXPORT_DATA.files[0]!.url,
      EXPORT_DATA.files[0]
    );
  });

  it('never writes a link address to error text or logs when link actions fail', async () => {
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const onOpenLink = jest
      .fn()
      .mockRejectedValue(
        new Error(`Open failed for ${EXPORT_DATA.files[0]!.url}`)
      );

    try {
      const { getByTestId, queryByText } = await wrap(
        <DriveExportLinksSheet
          visible
          scopeKey="acct-1:ws-1"
          folderPath="Exports/Campaign"
          canManageDrive
          status="ready"
          data={EXPORT_DATA}
          ttlSeconds={null}
          onOpenLink={onOpenLink}
          onClose={jest.fn()}
        />
      );

      await fireEvent.press(getByTestId('drive-export-link-more-0'));
      await fireEvent.press(getByTestId('drive-export-action-open'));

      expect(getByTestId('drive-export-link-action-error')).toBeTruthy();
      expect(queryByText(/tok123/)).toBeNull();
      expect(queryByText(/https:\/\/tuturuuu\.com/)).toBeNull();
      expect(logSpy).not.toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled();
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      logSpy.mockRestore();
      warnSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it('ignores stale data, ignores late creation answers, and closes itself when scopeKey changes', async () => {
    let resolveLate!: (data: DriveExportLinksData) => void;
    const onCreateExportLinks = jest.fn(
      () =>
        new Promise<DriveExportLinksData>((resolve) => {
          resolveLate = resolve;
        })
    );
    const onClose = jest.fn();

    const { getByTestId, queryByTestId, rerender } = await wrap(
      <DriveExportLinksSheet
        visible
        scopeKey="acct-1:ws-1"
        folderPath="Exports/Campaign"
        canManageDrive
        status="confirm"
        ttlSeconds={null}
        onCreateExportLinks={onCreateExportLinks}
        onCopyLink={jest.fn()}
        onClose={onClose}
      />
    );

    await fireEvent.press(getByTestId('drive-export-create-button'));

    // Switch scopeKey before the previous request completes.
    await rerender(
      <ThemeProvider mode="light">
        <DriveExportLinksSheet
          visible
          scopeKey="acct-2:ws-2"
          folderPath="Exports/Campaign"
          canManageDrive
          status="confirm"
          data={EXPORT_DATA}
          ttlSeconds={null}
          onCreateExportLinks={onCreateExportLinks}
          onCopyLink={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(onClose).toHaveBeenCalledTimes(1);

    // Late resolution from acct-1:ws-1 must be ignored.
    await act(async () => {
      resolveLate(EXPORT_DATA);
    });

    expect(queryByTestId('drive-export-list')).toBeNull();
    expect(getByTestId('drive-export-confirm')).toBeTruthy();

    // Switching folderPath also ignores data for an earlier folder.
    await rerender(
      <ThemeProvider mode="light">
        <DriveExportLinksSheet
          visible
          scopeKey="acct-1:ws-1"
          folderPath="Exports/Other"
          canManageDrive
          status="ready"
          data={EXPORT_DATA}
          ttlSeconds={null}
          onCreateExportLinks={onCreateExportLinks}
          onCopyLink={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(queryByTestId('drive-export-list')).toBeNull();
    expect(getByTestId('drive-export-confirm')).toBeTruthy();
  });

  it('closes the sheet and nested link actions sheet when scopeKey changes', async () => {
    const onClose = jest.fn();
    const { getByTestId, queryByTestId, rerender } = await wrap(
      <DriveExportLinksSheet
        visible
        scopeKey="acct-1:ws-1"
        folderPath="Exports/Campaign"
        canManageDrive
        status="ready"
        data={EXPORT_DATA}
        ttlSeconds={null}
        onCopyLink={jest.fn()}
        onClose={onClose}
      />
    );

    await fireEvent.press(getByTestId('drive-export-link-more-0'));
    expect(getByTestId('drive-export-link-actions-sheet')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <DriveExportLinksSheet
          visible
          scopeKey="acct-2:ws-2"
          folderPath="Exports/Campaign"
          canManageDrive
          status="confirm"
          data={null}
          ttlSeconds={null}
          onCopyLink={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(queryByTestId('drive-export-link-actions-sheet')).toBeNull();
    expect(getByTestId('drive-export-confirm')).toBeTruthy();
  });

  it('blocks creating export links when folderPath normalizes to empty', async () => {
    const onCreateExportLinks = jest.fn();

    const { getByTestId } = await wrap(
      <DriveExportLinksSheet
        visible
        scopeKey="acct-1:ws-1"
        folderPath="/"
        canManageDrive
        status="confirm"
        ttlSeconds={null}
        onCreateExportLinks={onCreateExportLinks}
        onClose={jest.fn()}
      />
    );

    const createBtn = getByTestId('drive-export-create-button');
    expect(createBtn.props.accessibilityState?.disabled).toBe(true);
    await fireEvent.press(createBtn);
    expect(onCreateExportLinks).not.toHaveBeenCalled();
  });

  it('shows errors even when matchedData is present (empty snapshot shows ErrorState, non-empty shows inline banner)', async () => {
    const onRetry = jest.fn();
    const emptySnapshot: DriveExportLinksData = {
      scopeKey: 'acct-1:ws-1',
      folderPath: 'Exports/Campaign',
      files: [],
    };

    const { getByTestId, queryByTestId, getByText, rerender } = await wrap(
      <DriveExportLinksSheet
        visible
        scopeKey="acct-1:ws-1"
        folderPath="Exports/Campaign"
        canManageDrive
        status="error"
        data={emptySnapshot}
        ttlSeconds={null}
        errorMessage="Folder is too large."
        onRetry={onRetry}
        onClose={jest.fn()}
      />
    );

    expect(getByTestId('drive-export-error')).toBeTruthy();
    expect(queryByTestId('drive-export-empty')).toBeNull();

    await rerender(
      <ThemeProvider mode="light">
        <DriveExportLinksSheet
          visible
          scopeKey="acct-1:ws-1"
          folderPath="Exports/Campaign"
          canManageDrive
          status="error"
          data={EXPORT_DATA}
          ttlSeconds={null}
          errorMessage="Refresh failed."
          onRetry={onRetry}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(getByTestId('drive-export-list')).toBeTruthy();
    expect(getByTestId('drive-export-inline-error')).toBeTruthy();
    expect(getByText('Refresh failed.')).toBeTruthy();
    await fireEvent.press(getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('shows only general Drive title with no folder path, links, or buttons on no-permission', async () => {
    const { getAllByText, queryByText, queryByTestId } = await wrap(
      <DriveExportLinksSheet
        visible
        scopeKey="acct-1:ws-1"
        folderPath="Exports/Campaign"
        canManageDrive={false}
        status="ready"
        data={EXPORT_DATA}
        ttlSeconds={null}
        onCreateExportLinks={jest.fn()}
        onCopyLink={jest.fn()}
        onClose={jest.fn()}
      />
    );

    expect(getAllByText('Drive').length).toBeGreaterThanOrEqual(1);
    expect(
      getByTestIdOrNull(queryByTestId, 'drive-export-no-permission')
    ).toBeTruthy();
    expect(queryByText('Exports/Campaign')).toBeNull();
    expect(queryByText('brief.pdf')).toBeNull();
    expect(queryByTestId('drive-export-create-button')).toBeNull();
    expect(queryByTestId('drive-export-list')).toBeNull();
  });

  it('handles offline, empty, and error states with sanitized retry', async () => {
    const onRetry = jest.fn();

    const { getByTestId, getByText, queryByText, rerender } = await wrap(
      <DriveExportLinksSheet
        visible
        scopeKey="acct-1:ws-1"
        folderPath="Exports/Campaign"
        canManageDrive
        status="confirm"
        ttlSeconds={null}
        offline
        onRetry={onRetry}
        onClose={jest.fn()}
      />
    );

    expect(getByTestId('drive-export-offline')).toBeTruthy();
    expect(queryByText('Create export links')).toBeNull();

    await rerender(
      <ThemeProvider mode="light">
        <DriveExportLinksSheet
          visible
          scopeKey="acct-1:ws-1"
          folderPath="Exports/Campaign"
          canManageDrive
          status="error"
          ttlSeconds={null}
          errorMessage="Failed at https://tuturuuu.com/api/v1/workspaces/ws-1/storage/export/secret/a"
          onRetry={onRetry}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(getByTestId('drive-export-error')).toBeTruthy();
    expect(queryByText(/secret/)).toBeNull();
    await fireEvent.press(getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider mode="light">
        <DriveExportLinksSheet
          visible
          scopeKey="acct-1:ws-1"
          folderPath="Exports/Campaign"
          canManageDrive
          status="empty"
          ttlSeconds={null}
          locale="vi"
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(getByTestId('drive-export-empty')).toBeTruthy();
  });
});

function getByTestIdOrNull(queryByTestId: (id: string) => unknown, id: string) {
  return queryByTestId(id);
}
