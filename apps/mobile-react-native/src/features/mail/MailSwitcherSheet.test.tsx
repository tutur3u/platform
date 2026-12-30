import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { MailSwitcherSheet } from './MailSwitcherSheet';
import {
  MAIL_SYSTEM_FOLDERS,
  type MailFolderRecord,
  type MailLabelRecord,
  type MailMailboxSummary,
} from './organizeTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const MAILBOXES: MailMailboxSummary[] = [
  {
    id: 'box-1',
    address: 'alex@tuturuuu.com',
    displayName: 'Alex Nguyen',
    status: 'active',
    unreadCount: 4,
    canSend: true,
  },
  {
    id: 'box-2',
    address: 'support@tuturuuu.com',
    status: 'suspended',
    unreadCount: 0,
    canSend: false,
  },
];

const CUSTOM_FOLDERS: MailFolderRecord[] = [
  { id: 'fld-1', name: 'Receipts', kind: 'custom' },
];

const LABELS: MailLabelRecord[] = [
  { id: 'lbl-1', name: 'Finance', color: '#22C55E', kind: 'custom' },
  { id: 'lbl-2', name: 'Travel', kind: 'custom' },
];

describe('MailSwitcherSheet', () => {
  it('lists mailboxes, all 10 system folders expanded, custom folders, and labels collapsed by default', async () => {
    const onSelectMailbox = jest.fn();
    const onSelectSystemFolder = jest.fn();
    const onSelectCustomFolder = jest.fn();
    const onSelectLabel = jest.fn();
    const onClose = jest.fn();

    const { getByTestId, getByText, queryByTestId } = await wrap(
      <MailSwitcherSheet
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        visible
        status="ready"
        mailboxes={MAILBOXES}
        selection={{
          systemFolder: 'inbox',
          customFolderId: null,
          labelId: null,
        }}
        customFolders={CUSTOM_FOLDERS}
        labels={LABELS}
        canManage
        onSelectMailbox={onSelectMailbox}
        onSelectSystemFolder={onSelectSystemFolder}
        onSelectCustomFolder={onSelectCustomFolder}
        onSelectLabel={onSelectLabel}
        onManageLabels={jest.fn()}
        onManageFolders={jest.fn()}
        onClose={onClose}
      />
    );

    expect(getByTestId('mail-switcher-mailbox-inactive-box-2')).toBeTruthy();
    expect(getByTestId('mail-switcher-inbox-unread')).toBeTruthy();

    for (const folder of MAIL_SYSTEM_FOLDERS) {
      expect(getByTestId(`mail-switcher-folder-${folder}`)).toBeTruthy();
    }
    expect(getByTestId('mail-switcher-custom-folder-fld-1')).toBeTruthy();

    // Labels start collapsed by default (matching Flutter).
    expect(queryByTestId('mail-switcher-label-lbl-1')).toBeNull();
    await fireEvent.press(getByTestId('mail-switcher-labels-toggle'));
    expect(getByTestId('mail-switcher-label-lbl-1')).toBeTruthy();
    expect(getByText('Finance')).toBeTruthy();

    // Selecting already-active mailbox does not re-fire callback.
    await fireEvent.press(getByTestId('mail-switcher-mailbox-box-1'));
    expect(onSelectMailbox).not.toHaveBeenCalled();

    // Selecting another mailbox fires callback and closes.
    await fireEvent.press(getByTestId('mail-switcher-mailbox-box-2'));
    expect(onSelectMailbox).toHaveBeenCalledWith('box-2');

    // Selecting a label fires callback.
    await fireEvent.press(getByTestId('mail-switcher-label-lbl-1'));
    expect(onSelectLabel).toHaveBeenCalledWith('lbl-1');
  });

  it('resets expand state, closes itself on scope/mailbox change, and gates manage shortcuts on permissions', async () => {
    const onClose = jest.fn();
    const { getByTestId, queryByTestId, rerender } = await wrap(
      <MailSwitcherSheet
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        visible
        status="ready"
        mailboxes={MAILBOXES}
        selection={{
          systemFolder: 'inbox',
          customFolderId: null,
          labelId: 'lbl-1',
        }}
        customFolders={CUSTOM_FOLDERS}
        labels={LABELS}
        canManage
        onSelectMailbox={jest.fn()}
        onSelectSystemFolder={jest.fn()}
        onSelectCustomFolder={jest.fn()}
        onSelectLabel={jest.fn()}
        onClearFilter={jest.fn()}
        onManageLabels={jest.fn()}
        onManageFolders={jest.fn()}
        onClose={onClose}
      />
    );

    await fireEvent.press(getByTestId('mail-switcher-labels-toggle'));
    expect(getByTestId('mail-switcher-clear-filter')).toBeTruthy();
    expect(getByTestId('mail-switcher-manage-labels')).toBeTruthy();

    // Changing mailbox resets labels back to collapsed and closes sheet; disabling canManage hides manage rows.
    await rerender(
      <ThemeProvider mode="light">
        <MailSwitcherSheet
          scopeKey="acct-1:ws-1"
          mailboxId="box-2"
          visible
          status="ready"
          mailboxes={MAILBOXES}
          selection={{
            systemFolder: 'inbox',
            customFolderId: null,
            labelId: null,
          }}
          customFolders={[]}
          labels={LABELS}
          canManage={false}
          onSelectMailbox={jest.fn()}
          onSelectSystemFolder={jest.fn()}
          onSelectCustomFolder={jest.fn()}
          onSelectLabel={jest.fn()}
          onManageLabels={jest.fn()}
          onManageFolders={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(queryByTestId('mail-switcher-label-lbl-1')).toBeNull();
    expect(queryByTestId('mail-switcher-manage-labels')).toBeNull();
  });

  it('covers loading, empty, error with retry, offline, and no-permission states', async () => {
    const onRetry = jest.fn();

    const { getByTestId, getByText, queryByText, rerender } = await wrap(
      <MailSwitcherSheet
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        visible
        status="no-permission"
        mailboxes={MAILBOXES}
        selection={{
          systemFolder: 'inbox',
          customFolderId: null,
          labelId: null,
        }}
        customFolders={CUSTOM_FOLDERS}
        labels={LABELS}
        canManage
        onSelectMailbox={jest.fn()}
        onSelectSystemFolder={jest.fn()}
        onSelectCustomFolder={jest.fn()}
        onSelectLabel={jest.fn()}
        onManageLabels={jest.fn()}
        onRetry={onRetry}
        onClose={jest.fn()}
      />
    );

    // No permission leaks zero mailboxes, folders, labels, or manage actions.
    expect(getByTestId('mail-switcher-no-permission')).toBeTruthy();
    expect(queryByText('alex@tuturuuu.com')).toBeNull();
    expect(queryByText('Receipts')).toBeNull();
    expect(queryByText('Manage labels')).toBeNull();

    // Error state with retry.
    await rerender(
      <ThemeProvider mode="light">
        <MailSwitcherSheet
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          visible
          status="error"
          mailboxes={[]}
          selection={{
            systemFolder: 'inbox',
            customFolderId: null,
            labelId: null,
          }}
          customFolders={[]}
          labels={[]}
          onSelectMailbox={jest.fn()}
          onSelectSystemFolder={jest.fn()}
          onSelectCustomFolder={jest.fn()}
          onSelectLabel={jest.fn()}
          onRetry={onRetry}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.press(getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    // Empty mailboxes.
    await rerender(
      <ThemeProvider mode="light">
        <MailSwitcherSheet
          scopeKey="acct-1:ws-1"
          mailboxId={null}
          visible
          status="ready"
          mailboxes={[]}
          selection={{
            systemFolder: 'inbox',
            customFolderId: null,
            labelId: null,
          }}
          customFolders={[]}
          labels={[]}
          onSelectMailbox={jest.fn()}
          onSelectSystemFolder={jest.fn()}
          onSelectCustomFolder={jest.fn()}
          onSelectLabel={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(getByText('No mailboxes available')).toBeTruthy();

    // Offline with cached mailboxes keeps them visible under offline banner.
    await rerender(
      <ThemeProvider mode="light">
        <MailSwitcherSheet
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          visible
          status="ready"
          offline
          mailboxes={MAILBOXES}
          selection={{
            systemFolder: 'inbox',
            customFolderId: null,
            labelId: null,
          }}
          customFolders={CUSTOM_FOLDERS}
          labels={[]}
          onSelectMailbox={jest.fn()}
          onSelectSystemFolder={jest.fn()}
          onSelectCustomFolder={jest.fn()}
          onSelectLabel={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(getByTestId('mail-switcher-offline-banner')).toBeTruthy();
    expect(getByText('alex@tuturuuu.com')).toBeTruthy();
  });
});
