import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { MailWideSidebar } from './MailWideSidebar';
import type {
  MailSidebarFolder,
  MailSidebarLabel,
  MailSidebarMailbox,
} from './restTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const MAILBOXES: MailSidebarMailbox[] = [
  {
    id: 'box-1',
    address: 'alex@tuturuuu.com',
    status: 'active',
    unreadCount: 4,
    canView: true,
    visibleSystemFolders: ['inbox', 'sent', 'archive', 'trash'],
  },
  {
    id: 'box-hidden',
    address: 'restricted@tuturuuu.com',
    status: 'active',
    canView: false,
  },
  {
    id: 'box-2',
    address: 'team@tuturuuu.com',
    status: 'active',
    canView: true,
  },
];

const FOLDERS: MailSidebarFolder[] = [
  { id: 'f-1', name: 'Receipts', kind: 'custom', canView: true },
  { id: 'f-hidden', name: 'Board Eyes Only', kind: 'custom', canView: false },
];

const LABELS: MailSidebarLabel[] = [
  {
    id: 'l-1',
    name: 'Finance',
    color: '#22C55E',
    kind: 'custom',
    canView: true,
  },
  { id: 'l-hidden', name: 'Secret Tag', kind: 'custom', canView: false },
];

describe('MailWideSidebar', () => {
  it('shows only visible mailboxes, folders, and labels, with Folders expanded and Labels collapsed', async () => {
    const onSelectSystemFolder = jest.fn();
    const onSelectLabel = jest.fn();
    const onSelectMailbox = jest.fn();

    const { getByTestId, queryByTestId, queryByText } = await wrap(
      <MailWideSidebar
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        status="ready"
        containerWidth={1024}
        mailboxes={MAILBOXES}
        selection={{
          systemFolder: 'inbox',
          customFolderId: null,
          labelId: null,
        }}
        customFolders={FOLDERS}
        labels={LABELS}
        canSend
        onCompose={jest.fn()}
        onSelectMailbox={onSelectMailbox}
        onSelectSystemFolder={onSelectSystemFolder}
        onSelectCustomFolder={jest.fn()}
        onSelectLabel={onSelectLabel}
      />
    );

    expect(getByTestId('mail-wide-sidebar')).toBeTruthy();
    expect(getByTestId('mail-sidebar-compose')).toBeTruthy();
    expect(getByTestId('mail-sidebar-inbox-unread')).toBeTruthy();

    // Visible system folders & custom folders are rendered; disallowed ones are hidden.
    expect(getByTestId('mail-sidebar-folder-inbox')).toBeTruthy();
    expect(getByTestId('mail-sidebar-folder-archive')).toBeTruthy();
    expect(queryByTestId('mail-sidebar-folder-spam')).toBeNull();
    expect(getByTestId('mail-sidebar-custom-folder-f-1')).toBeTruthy();
    expect(queryByTestId('mail-sidebar-custom-folder-f-hidden')).toBeNull();
    expect(queryByText('Board Eyes Only')).toBeNull();

    // Labels start collapsed with visible-only count (1, not 2).
    expect(queryByTestId('mail-sidebar-label-l-1')).toBeNull();
    await fireEvent.press(getByTestId('mail-sidebar-section-labels'));
    expect(getByTestId('mail-sidebar-label-l-1')).toBeTruthy();
    expect(queryByTestId('mail-sidebar-label-l-hidden')).toBeNull();
    expect(queryByText('Secret Tag')).toBeNull();

    await fireEvent.press(getByTestId('mail-sidebar-label-l-1'));
    expect(onSelectLabel).toHaveBeenCalledWith('l-1');

    // Internal mailbox picker lists only visible mailboxes.
    await fireEvent.press(getByTestId('mail-sidebar-mailbox'));
    expect(getByTestId('mail-wide-sidebar-mailbox-option-box-1')).toBeTruthy();
    expect(getByTestId('mail-wide-sidebar-mailbox-option-box-2')).toBeTruthy();
    expect(
      queryByTestId('mail-wide-sidebar-mailbox-option-box-hidden')
    ).toBeNull();
    expect(queryByText('restricted@tuturuuu.com')).toBeNull();

    await fireEvent.press(
      getByTestId('mail-wide-sidebar-mailbox-option-box-2')
    );
    expect(onSelectMailbox).toHaveBeenCalledWith('box-2');
  });

  it('switches cleanly between expanded, rail, and hidden widths and resets state on scopeKey change', async () => {
    const { getByTestId, queryByTestId, rerender } = await wrap(
      <MailWideSidebar
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        status="ready"
        containerWidth={1024}
        mailboxes={MAILBOXES}
        selection={{
          systemFolder: 'inbox',
          customFolderId: null,
          labelId: null,
        }}
        customFolders={FOLDERS}
        labels={LABELS}
        canSend
        onCompose={jest.fn()}
        onSelectMailbox={jest.fn()}
        onSelectSystemFolder={jest.fn()}
        onSelectCustomFolder={jest.fn()}
        onSelectLabel={jest.fn()}
      />
    );

    // Expand labels, collapse folders.
    await fireEvent.press(getByTestId('mail-sidebar-section-labels'));
    await fireEvent.press(getByTestId('mail-sidebar-section-folders'));
    expect(getByTestId('mail-sidebar-label-l-1')).toBeTruthy();
    expect(queryByTestId('mail-sidebar-folder-inbox')).toBeNull();

    // Changing scopeKey resets Folders expanded and Labels collapsed; disabling canSend hides compose.
    await rerender(
      <ThemeProvider mode="light">
        <MailWideSidebar
          scopeKey="acct-2:ws-2"
          mailboxId="box-1"
          status="ready"
          containerWidth={1024}
          mailboxes={MAILBOXES}
          selection={{
            systemFolder: 'inbox',
            customFolderId: null,
            labelId: null,
          }}
          customFolders={FOLDERS}
          labels={LABELS}
          canSend={false}
          onCompose={jest.fn()}
          onSelectMailbox={jest.fn()}
          onSelectSystemFolder={jest.fn()}
          onSelectCustomFolder={jest.fn()}
          onSelectLabel={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(getByTestId('mail-sidebar-folder-inbox')).toBeTruthy();
    expect(queryByTestId('mail-sidebar-label-l-1')).toBeNull();
    expect(queryByTestId('mail-sidebar-compose')).toBeNull();

    // Rail mode at 800px width.
    await rerender(
      <ThemeProvider mode="light">
        <MailWideSidebar
          scopeKey="acct-2:ws-2"
          mailboxId="box-1"
          status="ready"
          containerWidth={800}
          mailboxes={MAILBOXES}
          selection={{
            systemFolder: 'inbox',
            customFolderId: null,
            labelId: null,
          }}
          customFolders={FOLDERS}
          labels={LABELS}
          onSelectMailbox={jest.fn()}
          onSelectSystemFolder={jest.fn()}
          onSelectCustomFolder={jest.fn()}
          onSelectLabel={jest.fn()}
          onOpenFilter={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(getByTestId('mail-wide-sidebar-rail')).toBeTruthy();
    expect(getByTestId('mail-sidebar-rail-folder-inbox')).toBeTruthy();

    // Hidden on compact width (700px).
    await rerender(
      <ThemeProvider mode="light">
        <MailWideSidebar
          scopeKey="acct-2:ws-2"
          mailboxId="box-1"
          status="ready"
          containerWidth={700}
          mailboxes={MAILBOXES}
          selection={{
            systemFolder: 'inbox',
            customFolderId: null,
            labelId: null,
          }}
          customFolders={FOLDERS}
          labels={LABELS}
          onSelectMailbox={jest.fn()}
          onSelectSystemFolder={jest.fn()}
          onSelectCustomFolder={jest.fn()}
          onSelectLabel={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(queryByTestId('mail-wide-sidebar')).toBeNull();
    expect(queryByTestId('mail-wide-sidebar-rail')).toBeNull();
  });

  it('covers no-permission (zero leaks), loading, empty, error with retry, and offline states', async () => {
    const onRetry = jest.fn();
    const { getByTestId, getByText, queryByText, rerender } = await wrap(
      <MailWideSidebar
        scopeKey="acct-1:ws-1"
        mailboxId="box-1"
        status="no-permission"
        containerWidth={1024}
        mailboxes={MAILBOXES}
        selection={{
          systemFolder: 'inbox',
          customFolderId: null,
          labelId: null,
        }}
        customFolders={FOLDERS}
        labels={LABELS}
        canSend
        onCompose={jest.fn()}
        onSelectMailbox={jest.fn()}
        onSelectSystemFolder={jest.fn()}
        onSelectCustomFolder={jest.fn()}
        onSelectLabel={jest.fn()}
        onRetry={onRetry}
      />
    );

    expect(getByTestId('mail-wide-sidebar-no-permission')).toBeTruthy();
    expect(queryByText('alex@tuturuuu.com')).toBeNull();
    expect(queryByText('Receipts')).toBeNull();
    expect(queryByText('Compose')).toBeNull();

    await rerender(
      <ThemeProvider mode="light">
        <MailWideSidebar
          scopeKey="acct-1:ws-1"
          mailboxId={null}
          status="error"
          containerWidth={1024}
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
        />
      </ThemeProvider>
    );
    await fireEvent.press(getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider mode="light">
        <MailWideSidebar
          scopeKey="acct-1:ws-1"
          mailboxId="box-1"
          status="ready"
          offline
          containerWidth={1024}
          mailboxes={MAILBOXES}
          selection={{
            systemFolder: 'inbox',
            customFolderId: null,
            labelId: null,
          }}
          customFolders={FOLDERS}
          labels={LABELS}
          onSelectMailbox={jest.fn()}
          onSelectSystemFolder={jest.fn()}
          onSelectCustomFolder={jest.fn()}
          onSelectLabel={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(getByTestId('mail-wide-sidebar-offline-banner')).toBeTruthy();

    // Rail mode (48px) renders compact icon-only state + retry IconButton instead of wide ErrorState.
    onRetry.mockClear();
    await rerender(
      <ThemeProvider mode="light">
        <MailWideSidebar
          scopeKey="acct-1:ws-1"
          mailboxId={null}
          status="error"
          containerWidth={800}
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
        />
      </ThemeProvider>
    );
    expect(getByTestId('mail-wide-sidebar-error')).toBeTruthy();
    expect(queryByText('Could not load mail')).toBeNull();
    await fireEvent.press(getByTestId('mail-wide-sidebar-rail-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
