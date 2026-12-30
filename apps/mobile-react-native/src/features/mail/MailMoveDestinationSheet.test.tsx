import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { MailMoveDestinationSheet } from './MailMoveDestinationSheet';
import type { MailFolderRecord } from './organizeTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const FOLDERS: MailFolderRecord[] = [
  { id: 'f-1', name: 'Receipts', kind: 'custom' },
  { id: 'f-2', name: 'Clients', kind: 'custom' },
  { id: 'sys-1', name: 'System', kind: 'system' },
];

describe('MailMoveDestinationSheet', () => {
  it('excludes current folder, locks double-tap move, and shows inline error on failed move', async () => {
    let rejectMove!: (error: Error) => void;
    const onMove = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectMove = reject;
        })
    );
    const onClose = jest.fn();

    const { getByTestId, getByText, queryByTestId } = await wrap(
      <MailMoveDestinationSheet
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        visible
        status="ready"
        canMove
        sourceFolder="inbox"
        folders={FOLDERS}
        onMove={onMove}
        onClose={onClose}
      />
    );

    expect(queryByTestId('mail-move-option-system-inbox')).toBeNull();
    expect(getByTestId('mail-move-option-system-archive')).toBeTruthy();
    expect(getByTestId('mail-move-option-system-trash')).toBeTruthy();
    expect(getByTestId('mail-move-option-folder-f-1')).toBeTruthy();
    expect(queryByTestId('mail-move-option-folder-sys-1')).toBeNull();

    await fireEvent.press(getByTestId('mail-move-option-folder-f-1'));
    await fireEvent.press(getByTestId('mail-move-option-folder-f-1'));
    expect(onMove).toHaveBeenCalledTimes(1);
    expect(onMove).toHaveBeenCalledWith({
      action: 'move_to_folder',
      folderId: 'f-1',
      name: 'Receipts',
      systemKey: null,
    });

    await act(async () => {
      rejectMove(new Error('Move rejected'));
      await Promise.resolve();
    });

    expect(getByTestId('mail-move-error-banner')).toBeTruthy();
    expect(getByText('Move rejected')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes on scope change, ignores late move completion, and defaults canMove to false', async () => {
    let resolveMove!: () => void;
    const onMove = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveMove = resolve;
        })
    );
    const onClose = jest.fn();

    const { getByTestId, queryByText, rerender } = await wrap(
      <MailMoveDestinationSheet
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        visible
        status="ready"
        canMove
        sourceFolder="inbox"
        folders={FOLDERS}
        onMove={onMove}
        onClose={onClose}
      />
    );

    await fireEvent.press(getByTestId('mail-move-option-system-archive'));

    await rerender(
      <ThemeProvider mode="light">
        <MailMoveDestinationSheet
          scopeKey="acct-2:ws-2"
          mailboxId="box-9"
          visible
          status="ready"
          sourceFolder="inbox"
          folders={FOLDERS}
          onMove={onMove}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    // Sheet closes itself once on scope change; omitted canMove defaults to false (no-permission).
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(getByTestId('mail-move-no-permission')).toBeTruthy();
    expect(queryByText('Receipts')).toBeNull();

    await act(async () => {
      resolveMove();
      await Promise.resolve();
    });

    // Late move settlement does not trigger a second close.
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
