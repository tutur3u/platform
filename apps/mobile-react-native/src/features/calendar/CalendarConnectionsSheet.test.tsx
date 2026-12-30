import React from 'react';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { CalendarConnectionsSheet } from './CalendarConnectionsSheet';
import type {
  CalendarAccountConnection,
  CalendarConnectedAccount,
} from './partsTypes';

const accounts: CalendarConnectedAccount[] = [
  {
    id: 'acc-1',
    provider: 'google',
    displayName: 'Alice Work',
    accountEmail: 'alice@example.com',
  },
];

const connections: CalendarAccountConnection[] = [
  {
    id: 'conn-1',
    accountId: 'acc-1',
    calendarName: 'Primary',
    isEnabled: true,
    tone: 'blue',
  },
  {
    id: 'conn-2',
    accountId: 'acc-1',
    calendarName: 'Team Releases',
    isEnabled: false,
    tone: 'green',
  },
];

describe('CalendarConnectionsSheet', () => {
  test('expands accounts initially, toggles calendars, confirms disconnect with account email, and exposes provider callbacks', async () => {
    const onToggleConnection = jest.fn();
    const onDisconnectAccount = jest.fn();
    const onRequestConnectProvider = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <CalendarConnectionsSheet
          scopeKey="acct-1:ws-1"
          visible
          status="ready"
          accounts={accounts}
          connections={connections}
          integrationsEnabled
          onToggleConnection={onToggleConnection}
          onDisconnectAccount={onDisconnectAccount}
          onRequestConnectProvider={onRequestConnectProvider}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('calendar-account-body-acc-1')).toBeOnTheScreen();
    expect(screen.getByText('Primary')).toBeOnTheScreen();

    // Toggling calendar switch calls onToggleConnection.
    await fireEvent(
      screen.getByTestId('calendar-connection-switch-conn-1'),
      'valueChange',
      false
    );
    expect(onToggleConnection).toHaveBeenCalledWith(connections[0], false);

    // Disconnect asks confirmation naming alice@example.com before invoking callback.
    await fireEvent.press(
      screen.getByTestId('calendar-account-disconnect-acc-1')
    );
    expect(onDisconnectAccount).not.toHaveBeenCalled();
    expect(
      screen.getByText(
        'Disconnect alice@example.com? Associated calendars will be disabled.'
      )
    ).toBeOnTheScreen();

    await fireEvent.press(
      within(screen.getByTestId('calendar-disconnect-dialog')).getByRole(
        'button',
        { name: 'Disconnect' }
      )
    );
    expect(onDisconnectAccount).toHaveBeenCalledWith(accounts[0]);

    // Add account buttons invoke callbacks without performing sign-in.
    await fireEvent.press(
      screen.getByTestId('calendar-connections-add-google')
    );
    expect(onRequestConnectProvider).toHaveBeenCalledWith('google');
    await fireEvent.press(
      screen.getByTestId('calendar-connections-add-microsoft')
    );
    expect(onRequestConnectProvider).toHaveBeenCalledWith('microsoft');
  });

  test('keeps pending-disconnect accounts visible offline, resets dialogs on scopeKey change, and follows canManage', async () => {
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <CalendarConnectionsSheet
          scopeKey="acct-1:ws-1"
          visible
          status="ready"
          offline
          accounts={[{ ...accounts[0]!, disconnectPending: true }]}
          connections={[
            { ...connections[0]!, isEnabled: false, syncPending: true },
          ]}
          onDisconnectAccount={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(
      screen.getByTestId('calendar-account-pending-acc-1')
    ).toBeOnTheScreen();
    expect(
      screen.getByTestId('calendar-account-disconnect-acc-1')
    ).toBeDisabled();
    expect(
      screen.getByTestId('calendar-connection-switch-conn-1')
    ).toBeDisabled();

    // Open disconnect dialog in normal state, then switch scopeKey -> dialog closes and onClose fires.
    const onClose = jest.fn();
    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarConnectionsSheet
          scopeKey="acct-1:ws-1"
          visible
          status="ready"
          accounts={accounts}
          connections={connections}
          onDisconnectAccount={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    await fireEvent.press(
      screen.getByTestId('calendar-account-disconnect-acc-1')
    );
    expect(screen.getByTestId('calendar-disconnect-dialog')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarConnectionsSheet
          scopeKey="acct-2:ws-2"
          visible
          status="ready"
          canManage={false}
          accounts={accounts}
          connections={connections}
          integrationsEnabled
          onDisconnectAccount={jest.fn()}
          onRequestConnectProvider={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('calendar-disconnect-dialog')).toBeNull();
    expect(
      screen.queryByTestId('calendar-account-disconnect-acc-1')
    ).toBeNull();
    expect(screen.queryByTestId('calendar-connections-add-google')).toBeNull();
  });

  test('shows Add account buttons on empty status, disables switches/disconnect offline, shows disconnect error inside dialog, and ignores late rejections on scopeKey change', async () => {
    let rejectDisconnect!: (err: Error) => void;
    const onDisconnectAccount = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectDisconnect = reject;
        })
    );

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <CalendarConnectionsSheet
          scopeKey="acct-1:ws-1"
          visible
          status="empty"
          accounts={[]}
          connections={[]}
          integrationsEnabled
          onRequestConnectProvider={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('calendar-connections-empty')).toBeOnTheScreen();
    expect(
      screen.getByTestId('calendar-connections-add-google')
    ).toBeOnTheScreen();
    expect(
      screen.getByTestId('calendar-connections-add-microsoft')
    ).toBeOnTheScreen();

    // Offline disables calendar switches and disconnect button even for normal accounts.
    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarConnectionsSheet
          scopeKey="acct-1:ws-1"
          visible
          status="ready"
          offline
          accounts={accounts}
          connections={connections}
          onToggleConnection={jest.fn()}
          onDisconnectAccount={onDisconnectAccount}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByTestId('calendar-connection-switch-conn-1')
    ).toBeDisabled();
    expect(
      screen.getByTestId('calendar-account-disconnect-acc-1')
    ).toBeDisabled();

    // Failed disconnect shows error inside the confirmation dialog.
    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarConnectionsSheet
          scopeKey="acct-1:ws-1"
          visible
          status="ready"
          accounts={accounts}
          connections={connections}
          onDisconnectAccount={onDisconnectAccount}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    await fireEvent.press(
      screen.getByTestId('calendar-account-disconnect-acc-1')
    );
    await fireEvent.press(
      within(screen.getByTestId('calendar-disconnect-dialog')).getByRole(
        'button',
        { name: 'Disconnect' }
      )
    );
    rejectDisconnect(new Error('fail'));
    expect(
      await screen.findByTestId('calendar-disconnect-dialog-error')
    ).toBeOnTheScreen();

    // Late rejection after scopeKey changes does not leak error onto the new workspace.
    await fireEvent.press(
      within(screen.getByTestId('calendar-disconnect-dialog')).getByRole(
        'button',
        { name: 'Disconnect' }
      )
    );
    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarConnectionsSheet
          scopeKey="acct-2:ws-2"
          visible
          status="ready"
          accounts={accounts}
          connections={connections}
          onDisconnectAccount={onDisconnectAccount}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    rejectDisconnect(new Error('late-fail'));
    await Promise.resolve();
    expect(
      screen.queryByText('Could not disconnect this account. Try again.')
    ).toBeNull();
  });

  test('renders loading, empty, error with retry, and no-permission without leaking accounts', async () => {
    const onRetry = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <CalendarConnectionsSheet
          scopeKey="acct-1:ws-1"
          visible
          status="loading"
          accounts={[]}
          connections={[]}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByLabelText('Loading')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarConnectionsSheet
          scopeKey="acct-1:ws-1"
          visible
          status="empty"
          accounts={[]}
          connections={[]}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No accounts connected')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarConnectionsSheet
          scopeKey="acct-1:ws-1"
          visible
          status="error"
          accounts={[]}
          connections={[]}
          onRetry={onRetry}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <CalendarConnectionsSheet
          scopeKey="acct-1:ws-1"
          visible
          status="no-permission"
          accounts={accounts}
          connections={connections}
          integrationsEnabled
          onRequestConnectProvider={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No permission')).toBeOnTheScreen();
    expect(screen.queryByText('alice@example.com')).toBeNull();
    expect(screen.queryByText('Primary')).toBeNull();
    expect(screen.queryByTestId('calendar-connections-add-google')).toBeNull();
  });
});
