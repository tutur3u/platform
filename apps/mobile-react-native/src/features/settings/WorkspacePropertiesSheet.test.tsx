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
import type { WorkspacePropertiesRecord } from '../workspace/partsTypes';
import { WorkspacePropertiesSheet } from './WorkspacePropertiesSheet';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const baseWorkspace: WorkspacePropertiesRecord = {
  id: 'ws-1',
  name: 'Acme Studio',
  avatarUrl: 'https://example.com/acme.png',
  personal: false,
};

describe('WorkspacePropertiesSheet', () => {
  test('preserves typed name on live refresh and transient null reload, supports avatar removal, and sends only server-accepted fields', async () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    const onSaved = jest.fn();
    const onClose = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WorkspacePropertiesSheet
          visible
          scopeKey="acct-1:ws-1"
          canManageWorkspaceSettings
          workspace={baseWorkspace}
          onPickAvatar={jest.fn()}
          onSave={onSave}
          onSaved={onSaved}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      screen.getByTestId('workspace-properties-name'),
      'Acme Renewed'
    );

    // Transient reload passing null workspace keeps the sheet open with the typed text.
    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspacePropertiesSheet
          visible
          scopeKey="acct-1:ws-1"
          status="loading"
          canManageWorkspaceSettings
          workspace={null}
          onPickAvatar={jest.fn()}
          onSave={onSave}
          onSaved={onSaved}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('workspace-properties-name').props.value).toBe(
      'Acme Renewed'
    );

    // Background refresh updates server name while user is typing.
    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspacePropertiesSheet
          visible
          scopeKey="acct-1:ws-1"
          canManageWorkspaceSettings
          workspace={{ ...baseWorkspace, name: 'Acme Remote Rename' }}
          onPickAvatar={jest.fn()}
          onSave={onSave}
          onSaved={onSaved}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('workspace-properties-name').props.value).toBe(
      'Acme Renewed'
    );

    await fireEvent.press(
      screen.getByTestId('workspace-properties-remove-avatar')
    );
    expect(
      screen.getByText('The current avatar will be removed when you save.')
    ).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('workspace-properties-save'));

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith({
      workspaceId: 'ws-1',
      name: 'Acme Renewed',
      nameChanged: true,
      avatar: null,
      removeAvatar: true,
    });
    expect(onSaved).toHaveBeenCalledWith('Workspace information updated.');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('stays open when retry loads the workspace directly from error state and catches sync throws from onPickAvatar', async () => {
    const onClose = jest.fn();
    const onPickAvatar = jest.fn(() => {
      throw new Error('Gallery permission missing');
    });

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WorkspacePropertiesSheet
          visible
          scopeKey="acct-1:ws-1"
          status="error"
          canManageWorkspaceSettings
          workspace={null}
          onPickAvatar={onPickAvatar}
          onSave={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    // Retry resolves directly to ready without an intermediate loading render.
    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspacePropertiesSheet
          visible
          scopeKey="acct-1:ws-1"
          status="ready"
          canManageWorkspaceSettings
          workspace={baseWorkspace}
          onPickAvatar={onPickAvatar}
          onSave={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('workspace-properties-name').props.value).toBe(
      'Acme Studio'
    );

    await fireEvent.press(
      screen.getByTestId('workspace-properties-upload-avatar')
    );
    await fireEvent.press(
      screen.getByTestId('workspace-properties-avatar-source-gallery')
    );

    expect(
      await screen.findByText('Gallery permission missing')
    ).toBeOnTheScreen();
  });

  test('validates empty name, skips save when unchanged, locks double submit, and keeps typed text on failure', async () => {
    const deferred = createDeferred<void>();
    const onSave = jest.fn(() => deferred.promise);
    const onClose = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <WorkspacePropertiesSheet
          visible
          scopeKey="acct-1:ws-1"
          canManageWorkspaceSettings
          workspace={baseWorkspace}
          onSave={onSave}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    // Unchanged save closes immediately without calling onSave.
    await fireEvent.press(screen.getByTestId('workspace-properties-save'));
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);

    await fireEvent.changeText(
      screen.getByTestId('workspace-properties-name'),
      '   '
    );
    await fireEvent.press(screen.getByTestId('workspace-properties-save'));
    expect(
      screen.getByText('Workspace name cannot be empty')
    ).toBeOnTheScreen();
    expect(onSave).not.toHaveBeenCalled();

    await fireEvent.changeText(
      screen.getByTestId('workspace-properties-name'),
      'Acme Next'
    );
    await fireEvent.press(screen.getByTestId('workspace-properties-save'));
    await fireEvent.press(screen.getByTestId('workspace-properties-save'));
    expect(onSave).toHaveBeenCalledTimes(1);

    await act(async () => {
      deferred.reject(new Error('Workspace rename refused'));
      await Promise.resolve();
    });

    expect(
      await screen.findByText('Workspace rename refused')
    ).toBeOnTheScreen();
    expect(screen.getByTestId('workspace-properties-name').props.value).toBe(
      'Acme Next'
    );
  });

  test('prompts discard on Cancel and Android back, and resets + ignores late save on scopeKey change', async () => {
    const addListenerSpy = jest.spyOn(BackHandler, 'addEventListener');
    const deferred = createDeferred<void>();
    const onSave = jest.fn(() => deferred.promise);
    const onSaved = jest.fn();
    const onClose = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WorkspacePropertiesSheet
          visible
          scopeKey="acct-1:ws-1"
          canManageWorkspaceSettings
          workspace={baseWorkspace}
          onSave={onSave}
          onSaved={onSaved}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      screen.getByTestId('workspace-properties-name'),
      'Unsaved Name'
    );
    await fireEvent.press(screen.getByTestId('workspace-properties-cancel'));
    expect(screen.getByText('Discard unsaved changes?')).toBeOnTheScreen();

    await fireEvent.press(
      within(
        screen.getByTestId('workspace-properties-discard-dialog')
      ).getByText('Cancel')
    );
    const backHandler = addListenerSpy.mock.calls.at(-1)?.[1];
    await act(async () => {
      backHandler?.({ type: 'hardwareBackPress', timeStamp: 1 });
    });
    expect(
      await screen.findByText('Discard unsaved changes?')
    ).toBeOnTheScreen();

    await fireEvent.press(
      within(
        screen.getByTestId('workspace-properties-discard-dialog')
      ).getByText('Cancel')
    );
    await fireEvent.press(screen.getByTestId('workspace-properties-save'));

    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspacePropertiesSheet
          visible
          scopeKey="acct-2:ws-1"
          canManageWorkspaceSettings
          workspace={baseWorkspace}
          onSave={onSave}
          onSaved={onSaved}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Unsaved Name')).toBeNull();

    await act(async () => {
      deferred.resolve(undefined);
      await Promise.resolve();
    });
    expect(onSaved).not.toHaveBeenCalled();
    addListenerSpy.mockRestore();
  });

  test('renders no-permission without leaking workspace name, plus loading, empty, error, and offline', async () => {
    const onRetry = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WorkspacePropertiesSheet
          visible
          scopeKey="acct-1:ws-1"
          canManageWorkspaceSettings={false}
          workspace={baseWorkspace}
          onSave={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Workspace information')).toBeOnTheScreen();
    expect(screen.getByText('No permission')).toBeOnTheScreen();
    expect(screen.queryByText('Acme Studio')).toBeNull();
    expect(screen.queryByTestId('workspace-properties-name')).toBeNull();
    expect(screen.queryByTestId('workspace-properties-save')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspacePropertiesSheet
          visible
          scopeKey="acct-1:ws-1"
          status="ready"
          canManageWorkspaceSettings
          workspace={null}
          onSave={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No workspace selected')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspacePropertiesSheet
          visible
          scopeKey="acct-1:ws-1"
          status="loading"
          canManageWorkspaceSettings
          workspace={null}
          onSave={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByTestId('workspace-properties-loading')
    ).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspacePropertiesSheet
          visible
          scopeKey="acct-1:ws-1"
          status="error"
          canManageWorkspaceSettings
          workspace={null}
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
        <WorkspacePropertiesSheet
          visible
          scopeKey="acct-1:ws-1"
          status="ready"
          offline
          canManageWorkspaceSettings
          workspace={baseWorkspace}
          onSave={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByTestId('workspace-properties-offline-banner')
    ).toBeOnTheScreen();
  });
});
