import React from 'react';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { AssistantThemeSheet } from './AssistantThemeSheet';
import {
  DEFAULT_ASSISTANT_THEME_PREFERENCES,
  presetAssistantThemePreferences,
  type AssistantThemePreferences,
} from './partsTypes';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider reducedMotion>{ui}</ThemeProvider>);
}

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('AssistantThemeSheet', () => {
  it('starts with Advanced collapsed, updates whole preference on preset, supports advanced edits and reset', async () => {
    const en = getMessages('en');
    const onChangePreferences = jest.fn();
    const onChangeEnd = jest.fn();

    const screen = await renderWithTheme(
      <AssistantThemeSheet
        scopeKey="u1:ws1"
        conversationId="c-1"
        visible
        canManage
        onClose={jest.fn()}
        value={DEFAULT_ASSISTANT_THEME_PREFERENCES}
        onChangePreferences={onChangePreferences}
        onChangeEnd={onChangeEnd}
      />
    );

    // Advanced controls start collapsed.
    expect(screen.getByTestId('assistant-theme-preview')).toBeTruthy();
    expect(screen.queryByTestId('assistant-theme-messages')).toBeNull();
    expect(screen.queryByTestId('assistant-theme-text')).toBeNull();

    // Selecting Ocean preset emits full Ocean preset object.
    await fireEvent.press(screen.getByTestId('assistant-theme-preset'));
    await fireEvent.press(screen.getByText(en.appearanceThemeOcean));
    expect(onChangePreferences).toHaveBeenLastCalledWith(
      presetAssistantThemePreferences('ocean')
    );

    // Expanding Advanced reveals message/text/background/style and intensity (since Ocean uses gradient).
    await fireEvent.press(screen.getByTestId('assistant-theme-advanced'));
    expect(screen.getByTestId('assistant-theme-messages')).toBeTruthy();
    expect(screen.getByTestId('assistant-theme-text')).toBeTruthy();
    expect(screen.getByTestId('assistant-theme-background')).toBeTruthy();
    expect(screen.getByTestId('assistant-theme-background-style')).toBeTruthy();
    expect(screen.getByTestId('assistant-theme-intensity')).toBeTruthy();

    // Stepping intensity up calls onChangePreferences and onChangeEnd with 0.7.
    await fireEvent.press(
      screen.getByTestId('assistant-theme-intensity-increase')
    );
    expect(onChangePreferences).toHaveBeenLastCalledWith({
      ...presetAssistantThemePreferences('ocean'),
      intensity: 0.7,
    });
    expect(onChangeEnd).toHaveBeenLastCalledWith({
      ...presetAssistantThemePreferences('ocean'),
      intensity: 0.7,
    });

    // Switching background style to Solid hides intensity controls.
    await fireEvent.press(
      screen.getByTestId('assistant-theme-background-style')
    );
    await fireEvent.press(screen.getByText(en.appearanceBackgroundSolid));
    expect(screen.queryByTestId('assistant-theme-intensity')).toBeNull();

    // Reset restores default preferences.
    await fireEvent.press(screen.getByTestId('assistant-theme-reset'));
    expect(onChangePreferences).toHaveBeenLastCalledWith(
      DEFAULT_ASSISTANT_THEME_PREFERENCES
    );
  });

  it('keeps edited appearance on save failure and retries saving the retained choice', async () => {
    const en = getMessages('en');
    let shouldFail = true;
    const onChangePreferences = jest.fn(
      async (_next: AssistantThemePreferences) => {
        if (shouldFail) throw new Error('disk-full');
        return true;
      }
    );

    const screen = await renderWithTheme(
      <AssistantThemeSheet
        scopeKey="u1:ws1"
        visible
        canManage
        onClose={jest.fn()}
        value={DEFAULT_ASSISTANT_THEME_PREFERENCES}
        onChangePreferences={onChangePreferences}
      />
    );

    await fireEvent.press(screen.getByTestId('assistant-theme-preset'));
    await fireEvent.press(screen.getByText(en.appearanceThemeAurora));

    // Error banner appears, preview retains Aurora (ombre band visible).
    expect(screen.getByTestId('assistant-theme-storage-error')).toBeTruthy();
    expect(
      screen.getByTestId('assistant-theme-preview-ombre-band')
    ).toBeTruthy();

    // Retrying saves the retained Aurora preference.
    shouldFail = false;
    await fireEvent.press(
      within(screen.getByTestId('assistant-theme-storage-error')).getByText(
        en.assistantThemeRetry
      )
    );
    expect(onChangePreferences).toHaveBeenLastCalledWith(
      presetAssistantThemePreferences('aurora')
    );
    expect(screen.queryByTestId('assistant-theme-storage-error')).toBeNull();
  });

  it('resets disclosure and ignores stale write errors when scopeKey or conversationId changes', async () => {
    const en = getMessages('en');
    const deferred = createDeferred<boolean>();
    const onChangePreferences = jest.fn(() => deferred.promise);

    const screen = await renderWithTheme(
      <AssistantThemeSheet
        scopeKey="u1:ws1"
        conversationId="c-1"
        visible
        canManage
        onClose={jest.fn()}
        value={DEFAULT_ASSISTANT_THEME_PREFERENCES}
        onChangePreferences={onChangePreferences}
      />
    );

    await fireEvent.press(screen.getByTestId('assistant-theme-advanced'));
    expect(screen.getByTestId('assistant-theme-messages')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('assistant-theme-preset'));
    await fireEvent.press(screen.getByText(en.appearanceThemeOcean));

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AssistantThemeSheet
          scopeKey="u2:ws2"
          conversationId="c-1"
          visible
          canManage
          onClose={jest.fn()}
          value={DEFAULT_ASSISTANT_THEME_PREFERENCES}
          onChangePreferences={onChangePreferences}
        />
      </ThemeProvider>
    );

    // Advanced collapsed again and late rejection from previous scope is ignored.
    expect(screen.queryByTestId('assistant-theme-messages')).toBeNull();
    await act(async () => {
      deferred.reject(new Error('stale'));
      await Promise.resolve();
    });
    expect(screen.queryByTestId('assistant-theme-storage-error')).toBeNull();
  });

  it('handles unknown preference values safely and enforces read-only, loading, error, offline, and no-permission states', async () => {
    const en = getMessages('en');

    const screen = await renderWithTheme(
      <AssistantThemeSheet
        scopeKey="u1:ws1"
        visible
        onClose={jest.fn()}
        status="ready"
        canManage={false}
        value={{
          messageTheme: 'future-theme',
          textAccent: 'future-accent',
          backgroundTheme: 'future-bg',
          backgroundStyle: 'future-style',
          intensity: Number.NaN,
        }}
      />
    );

    // Normalized without crashing; read-only hides Reset and disables preset trigger.
    expect(screen.getByTestId('assistant-theme-preview')).toBeTruthy();
    expect(screen.queryByTestId('assistant-theme-reset')).toBeNull();
    expect(screen.getByTestId('assistant-theme-preset')).toBeDisabled();

    // No-permission hides preview, preset, and reset even when offline.
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AssistantThemeSheet
          scopeKey="u1:ws1"
          visible
          onClose={jest.fn()}
          status="no-permission"
          offline
          value={DEFAULT_ASSISTANT_THEME_PREFERENCES}
          onChangePreferences={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText(en.assistantThemeTitle)).toBeTruthy();
    expect(screen.getByText(en.screenNoPermissionTitle)).toBeTruthy();
    expect(screen.queryByTestId('assistant-theme-preview')).toBeNull();
    expect(screen.queryByTestId('assistant-theme-reset')).toBeNull();

    // Loading state.
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AssistantThemeSheet
          scopeKey="u1:ws1"
          visible
          onClose={jest.fn()}
          status="loading"
          value={DEFAULT_ASSISTANT_THEME_PREFERENCES}
          onChangePreferences={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByLabelText(en.assistantThemeLoading)).toBeTruthy();

    // Error state shows local storage error with retry even when offline, and retry lock resets on scopeKey change.
    const hangingRetry = createDeferred<void>();
    const onRetry = jest.fn(() => hangingRetry.promise);
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AssistantThemeSheet
          scopeKey="u1:ws1"
          visible
          canManage
          onClose={jest.fn()}
          status="error"
          offline
          value={DEFAULT_ASSISTANT_THEME_PREFERENCES}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(screen.getByText(en.assistantThemeStorageError)).toBeTruthy();
    expect(screen.queryByText(en.screenOfflineTitle)).toBeNull();
    await fireEvent.press(screen.getByText(en.assistantThemeRetry));
    expect(onRetry).toHaveBeenCalledTimes(1);

    // Switching scopeKey releases a hanging retry lock immediately.
    const onRetryNextScope = jest.fn();
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <AssistantThemeSheet
          scopeKey="u2:ws2"
          visible
          canManage
          onClose={jest.fn()}
          status="error"
          offline
          value={DEFAULT_ASSISTANT_THEME_PREFERENCES}
          onRetry={onRetryNextScope}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText(en.assistantThemeRetry));
    expect(onRetryNextScope).toHaveBeenCalledTimes(1);
  });

  it('defaults canManage to false when omitted', async () => {
    const screen = await renderWithTheme(
      <AssistantThemeSheet
        scopeKey="u1:ws1"
        visible
        onClose={jest.fn()}
        value={DEFAULT_ASSISTANT_THEME_PREFERENCES}
        onChangePreferences={jest.fn()}
      />
    );

    expect(screen.queryByTestId('assistant-theme-reset')).toBeNull();
    expect(screen.getByTestId('assistant-theme-preset')).toBeDisabled();
  });
});
