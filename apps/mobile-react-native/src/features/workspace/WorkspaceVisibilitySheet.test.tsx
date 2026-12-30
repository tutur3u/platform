import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import type { WorkspaceVisibilityItem } from './partsTypes';
import { WorkspaceVisibilitySheet } from './WorkspaceVisibilitySheet';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const sampleWorkspaces: WorkspaceVisibilityItem[] = [
  { id: 'ws-active', name: 'Active Space', kind: 'team' },
  { id: 'ws-hidden', name: 'Hidden Team', kind: 'team' },
  { id: 'ws-archived', name: 'Archived Space', kind: 'team', deleted: true },
];

describe('WorkspaceVisibilitySheet', () => {
  test('renders visible and hidden sections, excludes archived workspaces, and toggles visibility', async () => {
    const onToggle = jest.fn().mockResolvedValue(undefined);

    await render(
      <ThemeProvider reducedMotion>
        <WorkspaceVisibilitySheet
          visible
          scopeKey="acct-1:ws-active"
          canManageVisibility
          workspaces={sampleWorkspaces}
          hiddenWorkspaceIds={['ws-hidden']}
          currentWorkspaceId="ws-active"
          onToggleWorkspaceHidden={onToggle}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Visible workspaces')).toBeOnTheScreen();
    expect(screen.getByText('Hidden workspaces')).toBeOnTheScreen();
    expect(screen.getByText('Active Space')).toBeOnTheScreen();
    expect(screen.getByText('Hidden Team')).toBeOnTheScreen();
    expect(screen.queryByText('Archived Space')).toBeNull();

    const activeSwitch = screen.getByTestId('workspace-visible-ws-active');
    const hiddenSwitch = screen.getByTestId('workspace-visible-ws-hidden');
    expect(activeSwitch.props.value).toBe(true);
    expect(hiddenSwitch.props.value).toBe(false);

    await fireEvent(activeSwitch, 'valueChange', false);
    expect(onToggle).toHaveBeenCalledWith('ws-active', true);

    await fireEvent(hiddenSwitch, 'valueChange', true);
    expect(onToggle).toHaveBeenCalledWith('ws-hidden', false);
  });

  test('rolls switch back to server state after refusal and prevents duplicate in-flight writes', async () => {
    const deferred = createDeferred<void>();
    const onToggle = jest.fn(() => deferred.promise);
    const onRetry = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <WorkspaceVisibilitySheet
          visible
          scopeKey="acct-1:ws-active"
          canManageVisibility
          workspaces={sampleWorkspaces}
          hiddenWorkspaceIds={['ws-hidden']}
          currentWorkspaceId="ws-active"
          onToggleWorkspaceHidden={onToggle}
          onRetry={onRetry}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    const activeSwitch = screen.getByTestId('workspace-visible-ws-active');
    await fireEvent(activeSwitch, 'valueChange', false);
    await fireEvent(
      screen.getByTestId('workspace-visible-ws-active'),
      'valueChange',
      false
    );
    expect(onToggle).toHaveBeenCalledTimes(1);

    await act(async () => {
      deferred.reject(new Error('Server refused visibility change'));
      await Promise.resolve();
    });

    expect(
      await screen.findByText('Server refused visibility change')
    ).toBeOnTheScreen();
    expect(screen.getByTestId('workspace-visible-ws-active').props.value).toBe(
      true
    );

    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  test('refuses toggle while offline and keeps server state', async () => {
    const onToggle = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <WorkspaceVisibilitySheet
          visible
          scopeKey="acct-1:ws-active"
          offline
          canManageVisibility
          workspaces={sampleWorkspaces}
          hiddenWorkspaceIds={['ws-hidden']}
          currentWorkspaceId="ws-active"
          onToggleWorkspaceHidden={onToggle}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent(
      screen.getByTestId('workspace-visible-ws-active'),
      'valueChange',
      false
    );
    expect(onToggle).not.toHaveBeenCalled();
    expect(
      screen.getByText('Unable to save this change. Try again when connected.')
    ).toBeOnTheScreen();
    expect(screen.getByTestId('workspace-visible-ws-active').props.value).toBe(
      true
    );
  });

  test('notifies when hiding last current workspace and auto-selects when restoring from null', async () => {
    const onlyOne: WorkspaceVisibilityItem[] = [
      { id: 'ws-solo', name: 'Solo Space', kind: 'personal' },
    ];
    const onToggle = jest.fn().mockResolvedValue(undefined);
    const onNotice = jest.fn();
    const onSelectRestoredWorkspace = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WorkspaceVisibilitySheet
          visible
          scopeKey="acct-1:ws-solo"
          canManageVisibility
          workspaces={onlyOne}
          hiddenWorkspaceIds={[]}
          currentWorkspaceId="ws-solo"
          onToggleWorkspaceHidden={onToggle}
          onNotice={onNotice}
          onSelectRestoredWorkspace={onSelectRestoredWorkspace}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('No Hidden workspaces')).toBeOnTheScreen();
    expect(screen.queryByText('Hidden workspaces')).toBeNull();

    await fireEvent(
      screen.getByTestId('workspace-visible-ws-solo'),
      'valueChange',
      false
    );
    await Promise.resolve();

    expect(onNotice).toHaveBeenCalledWith(
      'All workspaces are hidden. Show a workspace to continue.'
    );

    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspaceVisibilitySheet
          visible
          scopeKey="acct-1:ws-solo"
          canManageVisibility
          workspaces={onlyOne}
          hiddenWorkspaceIds={['ws-solo']}
          currentWorkspaceId={null}
          onToggleWorkspaceHidden={onToggle}
          onNotice={onNotice}
          onSelectRestoredWorkspace={onSelectRestoredWorkspace}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent(
      screen.getByTestId('workspace-visible-ws-solo'),
      'valueChange',
      true
    );
    await Promise.resolve();
    expect(onSelectRestoredWorkspace).toHaveBeenCalledWith(onlyOne[0]);
  });

  test('clears optimistic switch on non-throwing rollback, reads live currentWorkspaceId, and catches restore selection errors', async () => {
    // 1. Non-throwing parent rollback (hiddenWorkspaceIds stays unchanged when toggle resolves).
    const rollbackDeferred = createDeferred<void>();
    const onToggleRollback = jest.fn(() => rollbackDeferred.promise);

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WorkspaceVisibilitySheet
          visible
          scopeKey="acct-1:ws-active"
          canManageVisibility
          workspaces={sampleWorkspaces}
          hiddenWorkspaceIds={['ws-hidden']}
          currentWorkspaceId="ws-active"
          onToggleWorkspaceHidden={onToggleRollback}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent(
      screen.getByTestId('workspace-visible-ws-active'),
      'valueChange',
      false
    );
    expect(screen.getByTestId('workspace-visible-ws-active').props.value).toBe(
      false
    );

    // Parent keeps ws-active visible and resolves without throwing.
    await act(async () => {
      rollbackDeferred.resolve(undefined);
      await Promise.resolve();
    });

    expect(screen.getByTestId('workspace-visible-ws-active').props.value).toBe(
      true
    );

    // 2. Restoring while currentWorkspaceId becomes non-null skips onSelectRestoredWorkspace,
    //    and a rejection in onSelectRestoredWorkspace displays an inline error instead of escaping.
    const restoreDeferred = createDeferred<void>();
    const onToggleRestore = jest.fn(() => restoreDeferred.promise);
    const onSelectRestored = jest
      .fn()
      .mockRejectedValue(new Error('Could not switch workspace'));

    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspaceVisibilitySheet
          visible
          scopeKey="acct-1:ws-active"
          canManageVisibility
          workspaces={sampleWorkspaces}
          hiddenWorkspaceIds={['ws-hidden']}
          currentWorkspaceId={null}
          onToggleWorkspaceHidden={onToggleRestore}
          onSelectRestoredWorkspace={onSelectRestored}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent(
      screen.getByTestId('workspace-visible-ws-hidden'),
      'valueChange',
      true
    );

    await act(async () => {
      restoreDeferred.resolve(undefined);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(onSelectRestored).toHaveBeenCalledWith(sampleWorkspaces[1]);
    expect(
      await screen.findByText('Could not switch workspace')
    ).toBeOnTheScreen();

    // If currentWorkspaceId changes from null to a workspace while toggle is in flight, skip auto-select.
    const lateDeferred = createDeferred<void>();
    const onSelectSkipped = jest.fn();
    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspaceVisibilitySheet
          visible
          scopeKey="acct-1:ws-active"
          canManageVisibility
          workspaces={sampleWorkspaces}
          hiddenWorkspaceIds={['ws-hidden']}
          currentWorkspaceId={null}
          onToggleWorkspaceHidden={() => lateDeferred.promise}
          onSelectRestoredWorkspace={onSelectSkipped}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent(
      screen.getByTestId('workspace-visible-ws-hidden'),
      'valueChange',
      true
    );

    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspaceVisibilitySheet
          visible
          scopeKey="acct-1:ws-active"
          canManageVisibility
          workspaces={sampleWorkspaces}
          hiddenWorkspaceIds={['ws-hidden']}
          currentWorkspaceId="ws-active"
          onToggleWorkspaceHidden={() => lateDeferred.promise}
          onSelectRestoredWorkspace={onSelectSkipped}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    await act(async () => {
      lateDeferred.resolve(undefined);
      await Promise.resolve();
    });
    expect(onSelectSkipped).not.toHaveBeenCalled();
  });

  test('disables switches when visibility is unresolved, supports search, and resets on scopeKey change', async () => {
    const onClose = jest.fn();
    const onToggle = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WorkspaceVisibilitySheet
          visible
          scopeKey="acct-1:ws-active"
          canManageVisibility
          visibilityResolved={false}
          visibilityError="unavailable"
          workspaces={sampleWorkspaces}
          hiddenWorkspaceIds={['ws-hidden']}
          onToggleWorkspaceHidden={onToggle}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(
      screen.getByText(
        'Workspace visibility preferences are unavailable. Saved hidden choices are kept.'
      )
    ).toBeOnTheScreen();
    expect(
      screen.getByTestId('workspace-visible-ws-active').props.disabled
    ).toBe(true);

    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspaceVisibilitySheet
          visible
          scopeKey="acct-1:ws-active"
          canManageVisibility
          visibilityResolved
          workspaces={sampleWorkspaces}
          hiddenWorkspaceIds={['ws-hidden']}
          onToggleWorkspaceHidden={onToggle}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      screen.getByTestId('workspace-visibility-search'),
      'hidden team'
    );
    expect(screen.queryByText('Active Space')).toBeNull();
    expect(screen.getByText('Hidden Team')).toBeOnTheScreen();

    await fireEvent.changeText(
      screen.getByTestId('workspace-visibility-search'),
      'does-not-exist'
    );
    expect(screen.getByText('No matching results')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspaceVisibilitySheet
          visible
          scopeKey="acct-2:ws-other"
          canManageVisibility
          visibilityResolved
          workspaces={sampleWorkspaces}
          hiddenWorkspaceIds={['ws-hidden']}
          onToggleWorkspaceHidden={onToggle}
          onClose={onClose}
        />
      </ThemeProvider>
    );

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('workspace-visibility-search').props.value).toBe(
      ''
    );
  });

  test('renders no-permission without leaking workspace names, plus loading and error states', async () => {
    const onRetry = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WorkspaceVisibilitySheet
          visible
          scopeKey="acct-1:ws-active"
          canManageVisibility={false}
          workspaces={sampleWorkspaces}
          hiddenWorkspaceIds={['ws-hidden']}
          onToggleWorkspaceHidden={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Manage workspaces')).toBeOnTheScreen();
    expect(screen.getByText('No permission')).toBeOnTheScreen();
    expect(screen.queryByText('Active Space')).toBeNull();
    expect(screen.queryByText('Hidden Team')).toBeNull();
    expect(screen.queryByTestId('workspace-visibility-search')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspaceVisibilitySheet
          visible
          scopeKey="acct-1:ws-active"
          status="loading"
          visibilityResolved={false}
          canManageVisibility
          workspaces={sampleWorkspaces}
          hiddenWorkspaceIds={[]}
          onToggleWorkspaceHidden={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByTestId('workspace-visibility-loading')
    ).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspaceVisibilitySheet
          visible
          scopeKey="acct-1:ws-active"
          status="error"
          canManageVisibility
          workspaces={[]}
          hiddenWorkspaceIds={[]}
          onToggleWorkspaceHidden={jest.fn()}
          onRetry={onRetry}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
