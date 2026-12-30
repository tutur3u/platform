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
import { CreateWorkspaceSheet } from './CreateWorkspaceSheet';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('CreateWorkspaceSheet', () => {
  test('validates non-empty trimmed name, sends only server-accepted fields and avatar, and notifies avatar warning', async () => {
    const onCreate = jest.fn().mockResolvedValue({ avatarUploadFailed: true });
    const onCreated = jest.fn();
    const onClose = jest.fn();
    const onPickAvatar = jest.fn().mockResolvedValue({
      uri: 'file:///picked-logo.png',
      name: 'logo.png',
      mimeType: 'image/png',
    });

    await render(
      <ThemeProvider reducedMotion>
        <CreateWorkspaceSheet
          visible
          scopeKey="acct-1:ws-1"
          canCreate
          limits={{ currentCount: 2, limit: 5, canCreate: true }}
          onPickAvatar={onPickAvatar}
          onCreate={onCreate}
          onCreated={onCreated}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('2 of 5 workspaces used')).toBeOnTheScreen();

    await fireEvent.changeText(
      screen.getByTestId('create-workspace-name'),
      '   '
    );
    await fireEvent.press(screen.getByTestId('create-workspace-submit'));
    expect(screen.getByText('Workspace name is required')).toBeOnTheScreen();
    expect(onCreate).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('create-workspace-upload-avatar'));
    await fireEvent.press(
      screen.getByTestId('create-workspace-avatar-source-gallery')
    );
    expect(onPickAvatar).toHaveBeenCalledWith('gallery');
    expect(
      screen.getByTestId('create-workspace-remove-avatar')
    ).toBeOnTheScreen();

    await fireEvent.changeText(
      screen.getByTestId('create-workspace-name'),
      '  Acme Studio  '
    );
    await fireEvent.press(screen.getByTestId('create-workspace-submit'));

    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(onCreate).toHaveBeenCalledWith({
      name: 'Acme Studio',
      avatar: {
        uri: 'file:///picked-logo.png',
        name: 'logo.png',
        mimeType: 'image/png',
      },
    });
    expect(onCreated).toHaveBeenCalledWith(
      { avatarUploadFailed: true },
      'Workspace created, but profile picture failed to upload.'
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('catches synchronous throws from onPickAvatar and displays an inline error banner', async () => {
    const onPickAvatar = jest.fn(() => {
      throw new Error('Camera module unavailable');
    });

    await render(
      <ThemeProvider reducedMotion>
        <CreateWorkspaceSheet
          visible
          scopeKey="acct-1:ws-1"
          canCreate
          onPickAvatar={onPickAvatar}
          onCreate={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('create-workspace-upload-avatar'));
    await fireEvent.press(
      screen.getByTestId('create-workspace-avatar-source-camera')
    );

    expect(
      await screen.findByText('Camera module unavailable')
    ).toBeOnTheScreen();
  });

  test('prevents duplicate creation on double tap and keeps typed name on server refusal', async () => {
    const deferred = createDeferred<void>();
    const onCreate = jest.fn(() => deferred.promise);
    const onClose = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <CreateWorkspaceSheet
          visible
          scopeKey="acct-1:ws-1"
          canCreate
          onCreate={onCreate}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      screen.getByTestId('create-workspace-name'),
      'Northwind Labs'
    );
    await fireEvent.press(screen.getByTestId('create-workspace-submit'));
    await fireEvent.press(screen.getByTestId('create-workspace-submit'));

    expect(onCreate).toHaveBeenCalledTimes(1);

    await act(async () => {
      deferred.reject(new Error('Workspace quota exceeded on server'));
      await Promise.resolve();
    });

    expect(
      await screen.findByText('Workspace quota exceeded on server')
    ).toBeOnTheScreen();
    expect(screen.getByTestId('create-workspace-name').props.value).toBe(
      'Northwind Labs'
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  test('disables input and submit when quota limit is reached', async () => {
    const onCreate = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <CreateWorkspaceSheet
          visible
          scopeKey="acct-1:ws-1"
          canCreate
          limits={{ currentCount: 5, limit: 5, canCreate: false }}
          onCreate={onCreate}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(
      screen.getByText('You have reached the workspace limit')
    ).toBeOnTheScreen();
    expect(screen.getByTestId('create-workspace-name').props.editable).toBe(
      false
    );
    await fireEvent.press(screen.getByTestId('create-workspace-submit'));
    expect(onCreate).not.toHaveBeenCalled();
  });

  test('asks before discarding unsaved text on cancel and Android back, and resets on scopeKey change', async () => {
    const addListenerSpy = jest.spyOn(BackHandler, 'addEventListener');
    const deferred = createDeferred<void>();
    const onCreate = jest.fn(() => deferred.promise);
    const onCreated = jest.fn();
    const onClose = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <CreateWorkspaceSheet
          visible
          scopeKey="acct-1:ws-1"
          canCreate
          onCreate={onCreate}
          onCreated={onCreated}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      screen.getByTestId('create-workspace-name'),
      'Draft Space'
    );
    await fireEvent.press(screen.getByTestId('create-workspace-cancel'));
    expect(screen.getByText('Discard unsaved changes?')).toBeOnTheScreen();
    expect(onClose).not.toHaveBeenCalled();

    await fireEvent.press(
      within(screen.getByTestId('create-workspace-discard-dialog')).getByText(
        'Cancel'
      )
    );
    const backHandler = addListenerSpy.mock.calls.at(-1)?.[1];
    expect(backHandler).toBeDefined();
    await act(async () => {
      backHandler?.({ type: 'hardwareBackPress', timeStamp: 1 });
    });
    expect(
      await screen.findByText('Discard unsaved changes?')
    ).toBeOnTheScreen();

    await fireEvent.press(
      within(screen.getByTestId('create-workspace-discard-dialog')).getByText(
        'Cancel'
      )
    );
    await fireEvent.press(screen.getByTestId('create-workspace-submit'));

    await rerender(
      <ThemeProvider reducedMotion>
        <CreateWorkspaceSheet
          visible
          scopeKey="acct-2:ws-2"
          canCreate
          onCreate={onCreate}
          onCreated={onCreated}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('create-workspace-name').props.value).toBe('');

    await act(async () => {
      deferred.resolve(undefined);
      await Promise.resolve();
    });
    expect(onCreated).not.toHaveBeenCalled();
    addListenerSpy.mockRestore();
  });

  test('renders no-permission, loading, error with retry, offline banner, and Vietnamese texts', async () => {
    const onRetry = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <CreateWorkspaceSheet
          visible
          scopeKey="acct-1:ws-1"
          canCreate={false}
          limits={{ currentCount: 2, limit: 5, canCreate: true }}
          onCreate={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Create workspace')).toBeOnTheScreen();
    expect(screen.getByText('No permission')).toBeOnTheScreen();
    expect(screen.queryByTestId('create-workspace-name')).toBeNull();
    expect(screen.queryByTestId('create-workspace-submit')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <CreateWorkspaceSheet
          visible
          scopeKey="acct-1:ws-1"
          status="loading"
          canCreate
          onCreate={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('create-workspace-loading')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <CreateWorkspaceSheet
          visible
          scopeKey="acct-1:ws-1"
          status="error"
          canCreate
          onCreate={jest.fn()}
          onRetry={onRetry}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <CreateWorkspaceSheet
          visible
          scopeKey="acct-1:ws-1"
          status="ready"
          offline
          locale="vi"
          canCreate
          onCreate={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByTestId('create-workspace-offline-banner')
    ).toBeOnTheScreen();
    expect(
      screen.getByPlaceholderText('Tên không gian làm việc')
    ).toBeOnTheScreen();
  });
});
