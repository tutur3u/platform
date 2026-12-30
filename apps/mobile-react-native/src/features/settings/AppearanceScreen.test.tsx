import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { AppearanceScreen } from './AppearanceScreen';
import type { AppearancePreferences } from './types';

const basePreferences: AppearancePreferences = {
  themeMode: 'system',
  sorbetEnabled: true,
  preset: 'sorbet',
  radius: 'soft',
  density: 'comfortable',
};

async function renderScreen(
  props: Partial<React.ComponentProps<typeof AppearanceScreen>> = {}
) {
  return await render(
    <ThemeProvider reducedMotion>
      <AppearanceScreen
        status="ready"
        preferences={basePreferences}
        onChangeThemeMode={jest.fn()}
        onToggleSorbet={jest.fn()}
        onChangePreset={jest.fn()}
        onChangeRadius={jest.fn()}
        onChangeDensity={jest.fn()}
        onReset={jest.fn()}
        {...props}
      />
    </ThemeProvider>
  );
}

describe('AppearanceScreen', () => {
  test('emits exact mode, preset, radius, density, sorbet toggle, and reset callbacks', async () => {
    const onChangeThemeMode = jest.fn();
    const onToggleSorbet = jest.fn();
    const onChangePreset = jest.fn();
    const onChangeRadius = jest.fn();
    const onChangeDensity = jest.fn();
    const onReset = jest.fn();

    await renderScreen({
      onChangeThemeMode,
      onToggleSorbet,
      onChangePreset,
      onChangeRadius,
      onChangeDensity,
      onReset,
    });

    await fireEvent.press(screen.getByText('Dark'));
    expect(onChangeThemeMode).toHaveBeenCalledWith('dark');

    await fireEvent.press(screen.getByText('Matcha'));
    expect(onChangePreset).toHaveBeenCalledWith('matcha');

    await fireEvent.press(screen.getByText('Sharp'));
    expect(onChangeRadius).toHaveBeenCalledWith('sharp');

    await fireEvent.press(screen.getByText('Compact'));
    expect(onChangeDensity).toHaveBeenCalledWith('compact');

    await fireEvent.press(screen.getByTestId('appearance-sorbet-switch'));
    expect(onToggleSorbet).toHaveBeenCalledWith(false);

    await fireEvent.press(screen.getByText('Reset to default'));
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  test('hides Sorbet palette and corner controls when Sorbet is off', async () => {
    await renderScreen({
      preferences: { ...basePreferences, sorbetEnabled: false },
      isDefault: true,
    });

    expect(screen.queryByText('Matcha')).toBeNull();
    expect(screen.queryByText('Sharp')).toBeNull();
    expect(screen.getByTestId('appearance-reset')).toBeDisabled();
  });

  test('keeps saved preferences visible while offline and renders no-permission state', async () => {
    const { rerender } = await renderScreen({ status: 'ready', offline: true });
    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(screen.getByText('Matcha')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <AppearanceScreen
          status="no-permission"
          preferences={basePreferences}
          onChangeThemeMode={jest.fn()}
          onToggleSorbet={jest.fn()}
          onChangePreset={jest.fn()}
          onChangeRadius={jest.fn()}
          onChangeDensity={jest.fn()}
          onReset={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No permission')).toBeOnTheScreen();
  });
});
