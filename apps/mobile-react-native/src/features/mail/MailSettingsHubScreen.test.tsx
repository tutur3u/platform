import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { MailSettingsHubScreen } from './MailSettingsHubScreen';
import type { MailSettingsMailboxAccount } from './mailSettingsTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const MAILBOXES: readonly MailSettingsMailboxAccount[] = [
  { id: 'box-owner', address: 'owner@tuturuuu.com', role: 'owner' },
  { id: 'box-admin', address: 'admin@tuturuuu.com', role: 'admin' },
  { id: 'box-viewer', address: 'viewer@tuturuuu.com', role: 'viewer' },
  { id: 'box-cached', address: 'cached@tuturuuu.com', role: null },
];

describe('MailSettingsHubScreen', () => {
  it('resolves management rights dynamically and treats cached accounts without role as read-only', async () => {
    const onSelectMailbox = jest.fn();
    const { getByTestId } = await wrap(
      <MailSettingsHubScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        mailboxes={MAILBOXES}
        onSelectMailbox={onSelectMailbox}
      />
    );

    await fireEvent.press(getByTestId('mail-settings-mailbox-box-owner'));
    expect(onSelectMailbox).toHaveBeenLastCalledWith(MAILBOXES[0], {
      canManage: true,
      readOnlySnapshot: false,
    });

    await fireEvent.press(getByTestId('mail-settings-mailbox-box-admin'));
    expect(onSelectMailbox).toHaveBeenLastCalledWith(MAILBOXES[1], {
      canManage: true,
      readOnlySnapshot: false,
    });

    await fireEvent.press(getByTestId('mail-settings-mailbox-box-viewer'));
    expect(onSelectMailbox).toHaveBeenLastCalledWith(MAILBOXES[2], {
      canManage: false,
      readOnlySnapshot: false,
    });

    await fireEvent.press(getByTestId('mail-settings-mailbox-box-cached'));
    expect(onSelectMailbox).toHaveBeenLastCalledWith(MAILBOXES[3], {
      canManage: false,
      readOnlySnapshot: true,
    });
  });

  it('renders loading, empty, error with retry, and offline states', async () => {
    const onRetry = jest.fn();
    const { getByText, getByLabelText, rerender } = await wrap(
      <MailSettingsHubScreen
        scopeKey="acct-1:ws-1"
        status="loading"
        mailboxes={[]}
        onSelectMailbox={jest.fn()}
        onRetry={onRetry}
      />
    );
    expect(getByLabelText('Loading')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <MailSettingsHubScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          mailboxes={[]}
          onSelectMailbox={jest.fn()}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(getByText('No mailboxes available')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <MailSettingsHubScreen
          scopeKey="acct-1:ws-1"
          status="error"
          mailboxes={[]}
          onSelectMailbox={jest.fn()}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider mode="light">
        <MailSettingsHubScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          offline
          mailboxes={[{ id: 'box-cached', address: 'saved@tuturuuu.com' }]}
          onSelectMailbox={jest.fn()}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(getByText('You are offline')).toBeTruthy();
    expect(getByText('saved@tuturuuu.com')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <MailSettingsHubScreen
          scopeKey="acct-1:ws-1"
          status="empty"
          offline
          mailboxes={[]}
          onSelectMailbox={jest.fn()}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(getByText('You are offline')).toBeTruthy();
  });

  it('shows only generic no-permission state without leaking cached mailbox addresses', async () => {
    const { getByText, queryByText } = await wrap(
      <MailSettingsHubScreen
        scopeKey="acct-1:ws-1"
        status="no-permission"
        offline
        mailboxes={MAILBOXES}
        onSelectMailbox={jest.fn()}
      />
    );

    expect(getByText('Mail settings')).toBeTruthy();
    expect(getByText('Mail requires a @tuturuuu.com account.')).toBeTruthy();
    expect(queryByText('owner@tuturuuu.com')).toBeNull();
    expect(queryByText('cached@tuturuuu.com')).toBeNull();
  });

  it('uses fallback label for missing address, supports long addresses, and resets on scopeKey change', async () => {
    const longAddress =
      'very.long.department.and.account.name@subdomain.example.test';
    const { getByText, queryByText, rerender } = await wrap(
      <MailSettingsHubScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        mailboxes={[
          { id: 'box-1', address: longAddress, role: 'owner' },
          { id: 'box-2', address: '', role: 'owner' },
        ]}
        onSelectMailbox={jest.fn()}
      />
    );

    expect(getByText(longAddress)).toBeTruthy();
    expect(getByText('Mailbox')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <MailSettingsHubScreen
          scopeKey="acct-2:ws-2"
          status="ready"
          locale="vi"
          mailboxes={[]}
          onSelectMailbox={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(queryByText(longAddress)).toBeNull();
    expect(getByText('Không có hộp thư khả dụng')).toBeTruthy();
  });
});
