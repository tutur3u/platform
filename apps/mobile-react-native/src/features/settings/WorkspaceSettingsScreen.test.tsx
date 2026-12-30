import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text, ThemeProvider } from '../../ui';
import type { WorkspacePropertiesRecord } from '../workspace/partsTypes';
import { WorkspaceSettingsScreen } from './WorkspaceSettingsScreen';

const sampleWorkspace: WorkspacePropertiesRecord = {
  id: 'ws-team',
  name: 'Acme Studio',
  avatarUrl: null,
  personal: false,
};

describe('WorkspaceSettingsScreen', () => {
  test('renders granted workspace controls without excluded admin/billing sections', async () => {
    const onSelectDefaultWorkspace = jest.fn();
    const onOpenHiddenWorkspaces = jest.fn();
    const onSaveWorkspaceProperties = jest.fn().mockResolvedValue(undefined);
    const onSaveDefaultCurrency = jest.fn().mockResolvedValue(undefined);

    await render(
      <ThemeProvider reducedMotion>
        <WorkspaceSettingsScreen
          scopeKey="acct-1:ws-team"
          status="ready"
          currentWorkspace={sampleWorkspace}
          defaultWorkspaceName="Personal Space"
          defaultCurrency="USD"
          canManageWorkspaceSettings
          canSelectDefaultWorkspace
          canManageVisibility
          audienceModeSection={<Text>Audience mode slot</Text>}
          onSelectDefaultWorkspace={onSelectDefaultWorkspace}
          onOpenHiddenWorkspaces={onOpenHiddenWorkspaces}
          onSaveWorkspaceProperties={onSaveWorkspaceProperties}
          onSaveDefaultCurrency={onSaveDefaultCurrency}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Workspace')).toBeOnTheScreen();
    expect(screen.getByText('Current workspace')).toBeOnTheScreen();
    expect(screen.getByText('Default workspace')).toBeOnTheScreen();
    expect(screen.getByText('Default currency')).toBeOnTheScreen();
    expect(screen.getByText('Workspace information')).toBeOnTheScreen();
    expect(screen.getByText('Hidden workspaces')).toBeOnTheScreen();
    expect(screen.getByText('Audience mode slot')).toBeOnTheScreen();

    // Excluded areas must never appear.
    expect(screen.queryByText('Danger zone')).toBeNull();
    expect(screen.queryByText('Delete workspace')).toBeNull();
    expect(screen.queryByText('Members')).toBeNull();
    expect(screen.queryByText('Roles')).toBeNull();
    expect(screen.queryByText('Secrets')).toBeNull();

    await fireEvent.press(screen.getByTestId('workspace-settings-default'));
    expect(onSelectDefaultWorkspace).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('workspace-settings-hidden'));
    expect(onOpenHiddenWorkspaces).toHaveBeenCalledTimes(1);
  });

  test('gates every change strictly on its right prop and loading flag', async () => {
    const onSelectDefaultWorkspace = jest.fn();
    const onOpenHiddenWorkspaces = jest.fn();
    const onEditWorkspaceProperties = jest.fn();
    const onEditDefaultCurrency = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WorkspaceSettingsScreen
          scopeKey="acct-1:ws-team"
          status="ready"
          currentWorkspace={sampleWorkspace}
          defaultWorkspaceName="Personal Space"
          defaultCurrency="USD"
          canManageWorkspaceSettings={false}
          canSelectDefaultWorkspace={false}
          canManageVisibility={false}
          onSelectDefaultWorkspace={onSelectDefaultWorkspace}
          onOpenHiddenWorkspaces={onOpenHiddenWorkspaces}
          onEditWorkspaceProperties={onEditWorkspaceProperties}
          onEditDefaultCurrency={onEditDefaultCurrency}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('workspace-settings-properties')).toBeNull();
    expect(screen.queryByTestId('workspace-settings-hidden')).toBeNull();
    expect(
      screen.getByTestId('workspace-settings-currency').props.accessibilityRole
    ).toBeUndefined();
    expect(
      screen.getByTestId('workspace-settings-default').props.accessibilityRole
    ).toBeUndefined();

    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspaceSettingsScreen
          scopeKey="acct-1:ws-team"
          status="ready"
          currentWorkspace={sampleWorkspace}
          defaultWorkspaceName="Personal Space"
          defaultCurrency="USD"
          permissionsLoading
          canManageWorkspaceSettings
          canSelectDefaultWorkspace
          canManageVisibility
          onSelectDefaultWorkspace={onSelectDefaultWorkspace}
          onOpenHiddenWorkspaces={onOpenHiddenWorkspaces}
          onEditWorkspaceProperties={onEditWorkspaceProperties}
          onEditDefaultCurrency={onEditDefaultCurrency}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('workspace-settings-properties')).toBeNull();
  });

  test('opens properties and currency sheets, preserves typed text across transient reload, saves, and closes on scopeKey change', async () => {
    const onSaveWorkspaceProperties = jest.fn().mockResolvedValue(undefined);
    const onSaveDefaultCurrency = jest.fn().mockResolvedValue(undefined);

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WorkspaceSettingsScreen
          scopeKey="acct-1:ws-team"
          status="ready"
          currentWorkspace={sampleWorkspace}
          defaultWorkspaceName="Personal Space"
          defaultCurrency="USD"
          canManageWorkspaceSettings
          onSaveWorkspaceProperties={onSaveWorkspaceProperties}
          onSaveDefaultCurrency={onSaveDefaultCurrency}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('workspace-settings-properties'));
    await fireEvent.changeText(
      screen.getByTestId('workspace-properties-name'),
      'Acme Labs'
    );

    // Transient reload flipping status/loading and briefly passing null workspace keeps the sheet open with typed text.
    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspaceSettingsScreen
          scopeKey="acct-1:ws-team"
          status="loading"
          currentWorkspace={null}
          defaultWorkspaceName="Personal Space"
          defaultCurrency={null}
          permissionsLoading
          isCurrencyLoading
          canManageWorkspaceSettings
          onSaveWorkspaceProperties={onSaveWorkspaceProperties}
          onSaveDefaultCurrency={onSaveDefaultCurrency}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('workspace-properties-sheet')).toBeOnTheScreen();
    expect(screen.getByTestId('workspace-properties-name').props.value).toBe(
      'Acme Labs'
    );

    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspaceSettingsScreen
          scopeKey="acct-1:ws-team"
          status="ready"
          currentWorkspace={sampleWorkspace}
          defaultWorkspaceName="Personal Space"
          defaultCurrency="USD"
          canManageWorkspaceSettings
          onSaveWorkspaceProperties={onSaveWorkspaceProperties}
          onSaveDefaultCurrency={onSaveDefaultCurrency}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('workspace-properties-save'));

    expect(onSaveWorkspaceProperties).toHaveBeenCalledWith({
      workspaceId: 'ws-team',
      name: 'Acme Labs',
      nameChanged: true,
      avatar: null,
      removeAvatar: false,
    });
    expect(
      await screen.findByText('Workspace information updated.')
    ).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('workspace-settings-currency'));
    expect(screen.getByTestId('workspace-currency-sheet')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('workspace-currency-option-VND'));

    // Transient reload while currency sheet is open keeps the sheet open and selection intact.
    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspaceSettingsScreen
          scopeKey="acct-1:ws-team"
          status="loading"
          currentWorkspace={null}
          defaultWorkspaceName="Personal Space"
          defaultCurrency={null}
          isCurrencyLoading
          canManageWorkspaceSettings
          onSaveWorkspaceProperties={onSaveWorkspaceProperties}
          onSaveDefaultCurrency={onSaveDefaultCurrency}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('workspace-currency-sheet')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspaceSettingsScreen
          scopeKey="acct-2:ws-other"
          status="ready"
          currentWorkspace={{ id: 'ws-other', name: 'Beta' }}
          defaultWorkspaceName="Beta"
          defaultCurrency="VND"
          canManageWorkspaceSettings
          onSaveWorkspaceProperties={onSaveWorkspaceProperties}
          onSaveDefaultCurrency={onSaveDefaultCurrency}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('workspace-currency-sheet')).toBeNull();
    expect(screen.queryByTestId('workspace-settings-notice')).toBeNull();
  });

  test('renders loading, empty, error with retry, offline, and no-permission without leaking workspace details', async () => {
    const onRetry = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <WorkspaceSettingsScreen
          scopeKey="acct-1:ws-team"
          status="no-permission"
          currentWorkspace={sampleWorkspace}
          defaultWorkspaceName="Personal Space"
          defaultCurrency="USD"
          canManageWorkspaceSettings
          onSaveWorkspaceProperties={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Workspace')).toBeOnTheScreen();
    expect(screen.getByText('No permission')).toBeOnTheScreen();
    expect(screen.queryByText('Acme Studio')).toBeNull();
    expect(screen.queryByText('USD')).toBeNull();
    expect(screen.queryByTestId('workspace-settings-properties')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspaceSettingsScreen
          scopeKey="acct-1:ws-team"
          status="ready"
          offline
          currentWorkspace={sampleWorkspace}
          defaultWorkspaceName="Personal Space"
          defaultCurrency="USD"
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(screen.getByText('Acme Studio')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspaceSettingsScreen
          scopeKey="acct-1:ws-team"
          status="empty"
          offline
          currentWorkspace={null}
          defaultWorkspaceName={null}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('You are offline')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspaceSettingsScreen
          scopeKey="acct-1:ws-team"
          status="error"
          currentWorkspace={null}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <WorkspaceSettingsScreen
          scopeKey="acct-1:ws-team"
          status="loading"
          currentWorkspace={null}
        />
      </ThemeProvider>
    );
    expect(screen.getByLabelText('Loading')).toBeOnTheScreen();
  });
});
