import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { AudienceModeSettingsSection } from './AudienceModeSettingsSection';
import { resolveInheritedMode } from './types';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider>{ui}</ThemeProvider>);
}

describe('AudienceModeSettingsSection', () => {
  it('resolves inheritance precedence workspaceDefault > account > fallback', () => {
    expect(
      resolveInheritedMode({
        personal: null,
        workspaceDefault: 'education',
        account: 'general',
      })
    ).toEqual({ mode: 'education', source: 'workspaceDefault' });

    expect(
      resolveInheritedMode({
        personal: null,
        workspaceDefault: null,
        account: 'education',
      })
    ).toEqual({ mode: 'education', source: 'account' });

    expect(
      resolveInheritedMode({
        personal: null,
        workspaceDefault: null,
        account: null,
      })
    ).toEqual({ mode: 'general', source: 'fallback' });
  });

  it('hides the entire section when workspaceBound is false', async () => {
    const screen = await renderWithTheme(
      <AudienceModeSettingsSection
        scopeKey="u1:unbound"
        workspaceBound={false}
        layers={{ personal: null, workspaceDefault: null, account: null }}
        onSavePersonalOverride={jest.fn()}
      />
    );

    expect(screen.queryByTestId('audience-mode-section')).toBeNull();
  });

  it('renders pending sync badge without crashing when personalSyncPending is true', async () => {
    const en = getMessages('en');
    const screen = await renderWithTheme(
      <AudienceModeSettingsSection
        scopeKey="u1:ws1"
        personalSyncPending
        layers={{
          personal: 'education',
          workspaceDefault: null,
          account: null,
        }}
        onSavePersonalOverride={jest.fn()}
      />
    );

    expect(screen.getByTestId('audience-mode-pending-badge')).toBeTruthy();
    expect(screen.getByText(en.offlineEditQueued)).toBeTruthy();
  });

  it('hides workspace default on personal workspaces or when canManage is false, and preserves extraFields', async () => {
    const en = getMessages('en');
    const onSavePersonalOverride = jest.fn();
    const screen = await renderWithTheme(
      <AudienceModeSettingsSection
        scopeKey="u1:ws1"
        isPersonalWorkspace
        canManage
        layers={{
          personal: null,
          workspaceDefault: null,
          account: 'general',
          extraFields: { rolloutCohort: 'alpha' },
        }}
        onSavePersonalOverride={onSavePersonalOverride}
        onSaveWorkspaceDefault={jest.fn()}
      />
    );

    expect(screen.queryByTestId('audience-mode-workspace-select')).toBeNull();

    await fireEvent.press(screen.getByTestId('audience-mode-personal-select'));
    await fireEvent.press(screen.getByText(en.audienceModeEducation));

    expect(onSavePersonalOverride).toHaveBeenCalledWith({
      value: 'education',
      extraFields: { rolloutCohort: 'alpha' },
    });
  });

  it('rolls back only the failing layer on save error and ignores stale rejections after scopeKey changes', async () => {
    const en = getMessages('en');
    let rejectPersonal!: (reason: Error) => void;
    let rejectWorkspace!: (reason: Error) => void;
    const onSavePersonalOverride = jest.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectPersonal = reject;
        })
    );
    const onSaveWorkspaceDefault = jest.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectWorkspace = reject;
        })
    );

    const screen = await renderWithTheme(
      <AudienceModeSettingsSection
        scopeKey="u1:ws1"
        canManage
        layers={{
          personal: 'general',
          workspaceDefault: null,
          account: null,
        }}
        onSavePersonalOverride={onSavePersonalOverride}
        onSaveWorkspaceDefault={onSaveWorkspaceDefault}
      />
    );

    // Reject workspace default save -> rolls back only workspace default, keeps personal intact
    await fireEvent.press(screen.getByTestId('audience-mode-workspace-select'));
    await fireEvent.press(screen.getByText(en.audienceModeEducation));
    await act(async () => {
      rejectWorkspace(new Error('server error'));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId('audience-mode-error')).toBeTruthy();
    expect(
      screen.getByTestId('audience-mode-workspace-select').props
        .accessibilityValue?.text
    ).toBe(en.settingsModeNotSet);
    expect(
      screen.getByTestId('audience-mode-personal-select').props
        .accessibilityValue?.text
    ).toBe(en.audienceModeGeneral);

    // Start personal save in ws1, switch scopeKey to ws2 before it rejects
    await fireEvent.press(screen.getByTestId('audience-mode-personal-select'));
    await fireEvent.press(screen.getByText(en.audienceModeEducation));

    await screen.rerender(
      <ThemeProvider>
        <AudienceModeSettingsSection
          scopeKey="u1:ws2"
          canManage
          layers={{
            personal: 'education',
            workspaceDefault: null,
            account: null,
          }}
          onSavePersonalOverride={jest.fn()}
          onSaveWorkspaceDefault={jest.fn()}
        />
      </ThemeProvider>
    );

    // Late rejection from ws1 must NOT roll back ws2 or show an error banner in ws2
    await act(async () => {
      rejectPersonal(new Error('late ws1 failure'));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.queryByTestId('audience-mode-error')).toBeNull();
    expect(
      screen.getByTestId('audience-mode-personal-select').props
        .accessibilityValue?.text
    ).toBe(en.audienceModeEducation);
  });

  it('closes an open Select sheet on scopeKey change and accepts fresh server updates after a completed save', async () => {
    const en = getMessages('en');
    const onSavePersonalOverride = jest.fn(async () => undefined);
    const screen = await renderWithTheme(
      <AudienceModeSettingsSection
        scopeKey="u1:ws1"
        canManage
        layers={{ personal: null, workspaceDefault: null, account: null }}
        onSavePersonalOverride={onSavePersonalOverride}
        onSaveWorkspaceDefault={jest.fn()}
      />
    );

    // Save personal choice -> server confirms education -> another device later changes it to general
    await fireEvent.press(screen.getByTestId('audience-mode-personal-select'));
    await fireEvent.press(screen.getByText(en.audienceModeEducation));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    await screen.rerender(
      <ThemeProvider>
        <AudienceModeSettingsSection
          scopeKey="u1:ws1"
          canManage
          layers={{
            personal: 'education',
            workspaceDefault: null,
            account: null,
          }}
          onSavePersonalOverride={onSavePersonalOverride}
          onSaveWorkspaceDefault={jest.fn()}
        />
      </ThemeProvider>
    );

    await screen.rerender(
      <ThemeProvider>
        <AudienceModeSettingsSection
          scopeKey="u1:ws1"
          canManage
          layers={{
            personal: 'general',
            workspaceDefault: null,
            account: null,
          }}
          onSavePersonalOverride={onSavePersonalOverride}
          onSaveWorkspaceDefault={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(
      screen.getByTestId('audience-mode-personal-select').props
        .accessibilityValue?.text
    ).toBe(en.audienceModeGeneral);

    // Open Select sheet, then change scopeKey -> sheet must close
    await fireEvent.press(screen.getByTestId('audience-mode-personal-select'));
    expect(
      screen.getByTestId('audience-mode-personal-select').props
        .accessibilityState?.expanded
    ).toBe(true);

    await screen.rerender(
      <ThemeProvider>
        <AudienceModeSettingsSection
          scopeKey="u2:ws2"
          canManage
          layers={{ personal: null, workspaceDefault: null, account: null }}
          onSavePersonalOverride={onSavePersonalOverride}
          onSaveWorkspaceDefault={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(
      screen.getByTestId('audience-mode-personal-select').props
        .accessibilityState?.expanded
    ).toBe(false);
  });

  it('keeps chosen mode when unchanged layers rerender, fails workspace default offline, and resets on scopeKey change', async () => {
    const en = getMessages('en');
    const onSaveWorkspaceDefault = jest.fn();
    const screen = await renderWithTheme(
      <AudienceModeSettingsSection
        scopeKey="u1:ws1"
        canManage
        offline
        layers={{ personal: null, workspaceDefault: null, account: null }}
        onSavePersonalOverride={jest.fn()}
        onSaveWorkspaceDefault={onSaveWorkspaceDefault}
      />
    );

    // Offline workspace default fails cleanly without calling server
    await fireEvent.press(screen.getByTestId('audience-mode-workspace-select'));
    await fireEvent.press(screen.getByText(en.audienceModeEducation));
    expect(onSaveWorkspaceDefault).not.toHaveBeenCalled();
    expect(screen.getByTestId('audience-mode-error')).toBeTruthy();

    // Choose personal mode, then unchanged layers rerender must not clear it
    await fireEvent.press(screen.getByTestId('audience-mode-personal-select'));
    await fireEvent.press(screen.getByText(en.audienceModeEducation));
    await screen.rerender(
      <ThemeProvider>
        <AudienceModeSettingsSection
          scopeKey="u1:ws1"
          canManage
          offline={false}
          layers={{ personal: null, workspaceDefault: null, account: null }}
          onSavePersonalOverride={jest.fn()}
          onSaveWorkspaceDefault={onSaveWorkspaceDefault}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByTestId('audience-mode-personal-select').props
        .accessibilityValue?.text
    ).toBe(en.audienceModeEducation);

    // Changing scopeKey clears choice and error banner
    await screen.rerender(
      <ThemeProvider>
        <AudienceModeSettingsSection
          scopeKey="u2:ws2"
          canManage
          offline={false}
          layers={{
            personal: 'general',
            workspaceDefault: null,
            account: null,
          }}
          onSavePersonalOverride={jest.fn()}
          onSaveWorkspaceDefault={onSaveWorkspaceDefault}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('audience-mode-error')).toBeNull();
    expect(
      screen.getByTestId('audience-mode-personal-select').props
        .accessibilityValue?.text
    ).toBe(en.audienceModeGeneral);
  });
});
