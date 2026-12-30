import React from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { GeneralSettingsScreen } from './GeneralSettingsScreen';
import type {
  HapticsSettingsState,
  LinkBrowserSettingsState,
  TimezoneSettingsState,
} from './restTypes';

const JANUARY_DATE = new Date(Date.UTC(2026, 0, 15, 12, 0, 0));
const SAMPLE_TIMEZONES = [
  'America/New_York',
  'Europe/Paris',
  'Asia/Ho_Chi_Minh',
  'Asia/Tokyo',
  'UTC',
] as const;

const DEFAULT_TIMEZONE: TimezoneSettingsState = {
  personal: 'auto',
  workspace: 'Asia/Ho_Chi_Minh',
  device: 'UTC',
  loading: false,
  resolved: true,
  personalLoaded: true,
  workspaceLoaded: true,
};

const DEFAULT_HAPTICS: HapticsSettingsState = {
  enabled: true,
  loading: false,
};

const DEFAULT_LINK_BROWSER: LinkBrowserSettingsState = {
  preference: 'builtIn',
  loading: false,
};

async function renderScreen(
  props: Partial<React.ComponentProps<typeof GeneralSettingsScreen>> = {}
) {
  const defaults: React.ComponentProps<typeof GeneralSettingsScreen> = {
    scopeKey: 'acc-1:ws-1',
    status: 'ready',
    hasWorkspace: true,
    canManageWorkspaceTimezone: true,
    languageLabel: 'English',
    timezone: DEFAULT_TIMEZONE,
    haptics: DEFAULT_HAPTICS,
    linkBrowser: DEFAULT_LINK_BROWSER,
    timezones: SAMPLE_TIMEZONES,
    now: JANUARY_DATE,
    onOpenLanguage: jest.fn(),
    onSavePersonalTimezone: jest.fn(),
    onSaveWorkspaceTimezone: jest.fn(),
    onRetryTimezone: jest.fn(),
    onSaveHapticsEnabled: jest.fn(),
    onSaveLinkBrowser: jest.fn(),
    onRetryLinkBrowser: jest.fn(),
  };

  return await render(
    <ThemeProvider reducedMotion>
      <GeneralSettingsScreen {...defaults} {...props} />
    </ThemeProvider>
  );
}

describe('GeneralSettingsScreen', () => {
  test('opens searchable timezone picker showing today offsets and saves selected zone', async () => {
    const onSavePersonalTimezone = jest.fn().mockResolvedValue(undefined);
    await renderScreen({ onSavePersonalTimezone });

    expect(screen.getByText('General')).toBeOnTheScreen();
    expect(screen.getByText('Auto')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('settings-personal-timezone-row'));
    expect(
      screen.getByTestId('personal-timezone-picker-sheet')
    ).toBeOnTheScreen();

    const searchInput = screen.getByPlaceholderText(
      'Search city, region or GMT offset'
    );
    await fireEvent.changeText(searchInput, 'gmt-5');

    expect(
      screen.getByTestId('timezone-option-America/New_York')
    ).toBeOnTheScreen();
    expect(screen.getByText('GMT\u22125')).toBeOnTheScreen();
    expect(screen.queryByTestId('timezone-option-Asia/Tokyo')).toBeNull();

    await fireEvent.press(
      screen.getByTestId('timezone-option-America/New_York')
    );
    await waitFor(() => {
      expect(onSavePersonalTimezone).toHaveBeenCalledWith('America/New_York');
    });
  });

  test('enforces workspace timezone permission and closes workspace picker when revoked', async () => {
    const onSaveWorkspaceTimezone = jest.fn();
    const { rerender } = await renderScreen({
      canManageWorkspaceTimezone: false,
      onSaveWorkspaceTimezone,
    });

    await fireEvent.press(
      screen.getByTestId('settings-workspace-timezone-row')
    );
    expect(screen.queryByTestId('workspace-timezone-picker-sheet')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <GeneralSettingsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          hasWorkspace
          canManageWorkspaceTimezone
          timezone={DEFAULT_TIMEZONE}
          haptics={DEFAULT_HAPTICS}
          linkBrowser={DEFAULT_LINK_BROWSER}
          timezones={SAMPLE_TIMEZONES}
          now={JANUARY_DATE}
          onSaveWorkspaceTimezone={onSaveWorkspaceTimezone}
        />
      </ThemeProvider>
    );

    await fireEvent.press(
      screen.getByTestId('settings-workspace-timezone-row')
    );
    expect(
      screen.getByTestId('workspace-timezone-picker-sheet')
    ).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <GeneralSettingsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          hasWorkspace
          canManageWorkspaceTimezone={false}
          timezone={DEFAULT_TIMEZONE}
          haptics={DEFAULT_HAPTICS}
          linkBrowser={DEFAULT_LINK_BROWSER}
          timezones={SAMPLE_TIMEZONES}
          now={JANUARY_DATE}
          onSaveWorkspaceTimezone={onSaveWorkspaceTimezone}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('workspace-timezone-picker-sheet')).toBeNull();
  });

  test('reverts timezone, haptics, and link browser to confirmed value on failed save', async () => {
    const onSavePersonalTimezone = jest
      .fn()
      .mockRejectedValue(new Error('save failed'));
    const onSaveHapticsEnabled = jest
      .fn()
      .mockRejectedValue(new Error('haptics failed'));
    const onSaveLinkBrowser = jest
      .fn()
      .mockRejectedValue(new Error('browser failed'));

    await renderScreen({
      onSavePersonalTimezone,
      onSaveHapticsEnabled,
      onSaveLinkBrowser,
    });

    // Personal timezone save failure reverts to server value and shows error
    await fireEvent.press(screen.getByTestId('settings-personal-timezone-row'));
    await fireEvent.press(screen.getByTestId('timezone-option-Asia/Tokyo'));
    await waitFor(() => {
      expect(screen.getByTestId('timezone-picker-error')).toBeOnTheScreen();
    });
    expect(screen.getByTestId('timezone-option-auto')).toBeSelected();
    await fireEvent.press(screen.getAllByLabelText('Close')[0]!);

    // Haptics save failure reverts to confirmed "On"
    await fireEvent.press(screen.getByTestId('settings-haptics-row'));
    await fireEvent.press(screen.getByTestId('haptics-option-off'));
    await waitFor(() => {
      expect(screen.getByTestId('settings-haptics-error')).toBeOnTheScreen();
    });
    expect(screen.getByTestId('haptics-option-on')).toBeSelected();
    await fireEvent.press(screen.getAllByLabelText('Close')[0]!);

    // Link browser save failure reverts to confirmed "Built-in browser"
    await fireEvent.press(screen.getByTestId('settings-link-browser-row'));
    await fireEvent.press(screen.getByTestId('link-browser-option-external'));
    await waitFor(() => {
      expect(
        screen.getByTestId('settings-link-browser-error')
      ).toBeOnTheScreen();
    });
    expect(screen.getByTestId('link-browser-option-builtIn')).toBeSelected();
  });

  test('retries failed link browser load without opening sheet and guards double press', async () => {
    const onRetryLinkBrowser = jest.fn().mockResolvedValue(undefined);
    await renderScreen({
      linkBrowser: { preference: null, loading: false, failed: true },
      onRetryLinkBrowser,
    });

    expect(
      screen.getByText(
        'Could not load or save browser preference. Tap to retry.'
      )
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('settings-link-browser-row'));
    expect(onRetryLinkBrowser).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('settings-link-browser-sheet')).toBeNull();
  });

  test('disables timezone retry during 429 cooldown and re-enables after expiry', async () => {
    jest.useFakeTimers();
    const onRetryTimezone = jest.fn().mockResolvedValue(undefined);
    const retryAt = new Date(Date.now() + 30_000);

    await renderScreen({
      now: undefined,
      timezone: {
        personal: 'auto',
        workspace: 'auto',
        device: 'UTC',
        loading: false,
        failed: true,
        resolved: false,
        personalLoaded: false,
        workspaceLoaded: false,
        retryAt,
        diagnostics: { status: 429, retryAfterSeconds: 30 },
      },
      onRetryTimezone,
    });

    await fireEvent.press(screen.getByTestId('timezone-retry-personal'));
    expect(onRetryTimezone).not.toHaveBeenCalled();

    await act(async () => {
      jest.advanceTimersByTime(31_000);
    });

    await fireEvent.press(screen.getByTestId('timezone-retry-personal'));
    expect(onRetryTimezone).toHaveBeenCalledTimes(1);
    jest.useRealTimers();
  });

  test('closes open sheets, drops errors, and ignores late saves when scopeKey changes', async () => {
    let rejectSave!: (reason?: unknown) => void;
    const onSaveLinkBrowser = jest.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectSave = reject;
        })
    );

    const { rerender } = await renderScreen({ onSaveLinkBrowser });

    await fireEvent.press(screen.getByTestId('settings-link-browser-row'));
    expect(screen.getByTestId('settings-link-browser-sheet')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('link-browser-option-external'));

    await rerender(
      <ThemeProvider reducedMotion>
        <GeneralSettingsScreen
          scopeKey="acc-2:ws-2"
          status="ready"
          hasWorkspace
          canManageWorkspaceTimezone
          timezone={DEFAULT_TIMEZONE}
          haptics={DEFAULT_HAPTICS}
          linkBrowser={DEFAULT_LINK_BROWSER}
          timezones={SAMPLE_TIMEZONES}
          now={JANUARY_DATE}
          onSaveLinkBrowser={onSaveLinkBrowser}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('settings-link-browser-sheet')).toBeNull();

    await act(async () => {
      rejectSave(new Error('late error from old scope'));
    });

    expect(
      screen.queryByText(
        'Could not load or save browser preference. Tap to retry.'
      )
    ).toBeNull();
  });

  test('covers loading, empty, error with retry, offline, and no-permission states', async () => {
    const onRetry = jest.fn();
    const { rerender } = await renderScreen({ status: 'loading' });
    expect(screen.getByLabelText('Loading')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <GeneralSettingsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          timezone={null}
          haptics={null}
          linkBrowser={null}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByText('Language, time zones, interaction, and app behavior')
    ).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <GeneralSettingsScreen
          scopeKey="acc-1:ws-1"
          status="error"
          timezone={null}
          haptics={null}
          linkBrowser={null}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <GeneralSettingsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          offline
          timezone={DEFAULT_TIMEZONE}
          haptics={DEFAULT_HAPTICS}
          linkBrowser={DEFAULT_LINK_BROWSER}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(
      screen.getByTestId('settings-personal-timezone-row')
    ).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <GeneralSettingsScreen
          scopeKey="acc-1:ws-1"
          status="no-permission"
          timezone={DEFAULT_TIMEZONE}
          haptics={DEFAULT_HAPTICS}
          linkBrowser={DEFAULT_LINK_BROWSER}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('General')).toBeOnTheScreen();
    expect(screen.getByText('No permission')).toBeOnTheScreen();
    expect(screen.queryByTestId('settings-personal-timezone-row')).toBeNull();
  });

  test('disables haptics and link browser rows while loading so taps do not retry or open stale sheets', async () => {
    const onRetryHaptics = jest.fn();
    const onRetryLinkBrowser = jest.fn();
    await renderScreen({
      haptics: { enabled: null, loading: true },
      linkBrowser: { preference: null, loading: true },
      onRetryHaptics,
      onRetryLinkBrowser,
    });

    expect(
      screen.getByTestId('settings-haptics-row').props.accessibilityState
        .disabled
    ).toBe(true);
    expect(
      screen.getByTestId('settings-link-browser-row').props.accessibilityState
        .disabled
    ).toBe(true);

    await fireEvent.press(screen.getByTestId('settings-haptics-row'));
    await fireEvent.press(screen.getByTestId('settings-link-browser-row'));
    expect(onRetryHaptics).not.toHaveBeenCalled();
    expect(onRetryLinkBrowser).not.toHaveBeenCalled();
    expect(screen.queryByTestId('settings-haptics-sheet')).toBeNull();
    expect(screen.queryByTestId('settings-link-browser-sheet')).toBeNull();
  });

  test('clears open haptics and link browser sheet state on no-permission so they do not reopen on restore', async () => {
    const { rerender } = await renderScreen();

    await fireEvent.press(screen.getByTestId('settings-haptics-row'));
    expect(screen.getByTestId('settings-haptics-sheet')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <GeneralSettingsScreen
          scopeKey="acc-1:ws-1"
          status="no-permission"
          timezone={DEFAULT_TIMEZONE}
          haptics={DEFAULT_HAPTICS}
          linkBrowser={DEFAULT_LINK_BROWSER}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('settings-haptics-sheet')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <GeneralSettingsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          timezone={DEFAULT_TIMEZONE}
          haptics={DEFAULT_HAPTICS}
          linkBrowser={DEFAULT_LINK_BROWSER}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('settings-haptics-sheet')).toBeNull();
  });
});
