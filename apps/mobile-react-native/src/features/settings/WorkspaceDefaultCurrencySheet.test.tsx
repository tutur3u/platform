import React from 'react';
import { BackHandler } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { WorkspaceDefaultCurrencySheet } from './WorkspaceDefaultCurrencySheet';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('WorkspaceDefaultCurrencySheet', () => {
  test('searches supported currencies, preserves touched selection across refresh and transient null reload, and sends only server-accepted fields', async () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    const onClose = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WorkspaceDefaultCurrencySheet
          visible
          scopeKey="acct-1:ws-1"
          canManageWorkspaceSettings
          workspaceId="ws-1"
          initialCurrency="USD"
          onSave={onSave}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      screen.getByTestId('workspace-currency-search'),
      'dong'
    );
    expect(
      screen.getByTestId('workspace-currency-option-VND')
    ).toBeOnTheScreen();
    expect(screen.queryByTestId('workspace-currency-option-USD')).toBeNull();

    await fireEvent.press(screen.getByTestId('workspace-currency-option-VND'));

    // Transient reload passing null workspace/currency keeps sheet open with touched selection.
    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspaceDefaultCurrencySheet
          visible
          scopeKey="acct-1:ws-1"
          status="loading"
          canManageWorkspaceSettings
          workspaceId={null}
          initialCurrency={null}
          onSave={onSave}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(
      screen.getByTestId('workspace-currency-option-VND')
    ).toBeOnTheScreen();

    // Fresh server value does not overwrite user's touched selection.
    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspaceDefaultCurrencySheet
          visible
          scopeKey="acct-1:ws-1"
          canManageWorkspaceSettings
          workspaceId="ws-1"
          initialCurrency="EUR"
          onSave={onSave}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('workspace-currency-save'));

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith({
      workspaceId: 'ws-1',
      currency: 'VND',
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('stays open when retry loads the currency directly from error state without an intermediate loading render', async () => {
    const onClose = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WorkspaceDefaultCurrencySheet
          visible
          scopeKey="acct-1:ws-1"
          status="error"
          canManageWorkspaceSettings
          workspaceId={null}
          initialCurrency={null}
          onSave={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspaceDefaultCurrencySheet
          visible
          scopeKey="acct-1:ws-1"
          status="ready"
          canManageWorkspaceSettings
          workspaceId="ws-1"
          initialCurrency="USD"
          onSave={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(onClose).not.toHaveBeenCalled();
    expect(
      screen.getByTestId('workspace-currency-option-USD')
    ).toBeOnTheScreen();
  });

  test('prevents duplicate saves on double tap and keeps selection open on error', async () => {
    const deferred = createDeferred<void>();
    const onSave = jest.fn(() => deferred.promise);
    const onClose = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <WorkspaceDefaultCurrencySheet
          visible
          scopeKey="acct-1:ws-1"
          canManageWorkspaceSettings
          workspaceId="ws-1"
          initialCurrency="USD"
          onSave={onSave}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('workspace-currency-option-EUR'));
    await fireEvent.press(screen.getByTestId('workspace-currency-save'));
    await fireEvent.press(screen.getByTestId('workspace-currency-save'));
    expect(onSave).toHaveBeenCalledTimes(1);

    await act(async () => {
      deferred.reject(new Error('Currency change refused'));
      await Promise.resolve();
    });

    expect(
      await screen.findByText('Currency change refused')
    ).toBeOnTheScreen();
    expect(onClose).not.toHaveBeenCalled();
  });

  test('asks discard on Cancel and Android back, and resets on scopeKey change', async () => {
    const addListenerSpy = jest.spyOn(BackHandler, 'addEventListener');
    const onClose = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WorkspaceDefaultCurrencySheet
          visible
          scopeKey="acct-1:ws-1"
          canManageWorkspaceSettings
          workspaceId="ws-1"
          initialCurrency="USD"
          onSave={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('workspace-currency-option-JPY'));
    await fireEvent.press(screen.getByTestId('workspace-currency-cancel'));
    expect(screen.getByText('Discard unsaved changes?')).toBeOnTheScreen();

    await fireEvent.press(
      within(screen.getByTestId('workspace-currency-discard-dialog')).getByText(
        'Cancel'
      )
    );
    const backHandler = addListenerSpy.mock.calls.at(-1)?.[1];
    await act(async () => {
      backHandler?.({ type: 'hardwareBackPress', timeStamp: 1 });
    });
    expect(
      await screen.findByText('Discard unsaved changes?')
    ).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspaceDefaultCurrencySheet
          visible
          scopeKey="acct-2:ws-1"
          canManageWorkspaceSettings
          workspaceId="ws-1"
          initialCurrency="USD"
          onSave={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(onClose).toHaveBeenCalledTimes(1);
    addListenerSpy.mockRestore();
  });

  test('renders no-permission without leaking currency, refuses saving unloaded currency, and handles loading/error/offline', async () => {
    const onRetry = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WorkspaceDefaultCurrencySheet
          visible
          scopeKey="acct-1:ws-1"
          canManageWorkspaceSettings={false}
          workspaceId="ws-1"
          initialCurrency="USD"
          onSave={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Default currency')).toBeOnTheScreen();
    expect(screen.getByText('No permission')).toBeOnTheScreen();
    expect(screen.queryByText('USD')).toBeNull();
    expect(screen.queryByTestId('workspace-currency-save')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspaceDefaultCurrencySheet
          visible
          scopeKey="acct-1:ws-1"
          status="ready"
          canManageWorkspaceSettings
          workspaceId="ws-1"
          initialCurrency={null}
          onSave={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No workspace selected')).toBeOnTheScreen();
    expect(screen.queryByTestId('workspace-currency-save')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspaceDefaultCurrencySheet
          visible
          scopeKey="acct-1:ws-1"
          status="loading"
          canManageWorkspaceSettings
          workspaceId="ws-1"
          initialCurrency={null}
          onSave={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('workspace-currency-loading')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspaceDefaultCurrencySheet
          visible
          scopeKey="acct-1:ws-1"
          status="error"
          canManageWorkspaceSettings
          workspaceId="ws-1"
          initialCurrency={null}
          onSave={jest.fn()}
          onRetry={onRetry}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspaceDefaultCurrencySheet
          visible
          scopeKey="acct-1:ws-1"
          status="ready"
          offline
          canManageWorkspaceSettings
          workspaceId="ws-1"
          initialCurrency="USD"
          onSave={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByTestId('workspace-currency-offline-banner')
    ).toBeOnTheScreen();
  });
});
