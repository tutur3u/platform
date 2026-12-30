import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { SettingsScreen } from './SettingsScreen';

async function renderScreen(
  props: Partial<React.ComponentProps<typeof SettingsScreen>> = {}
) {
  const defaults: React.ComponentProps<typeof SettingsScreen> = {
    status: 'ready',
    searchQuery: '',
    onSearchQueryChange: jest.fn(),
    onSelectDestination: jest.fn(),
    workspaceName: 'Tuturuuu',
    languageLabel: 'English',
  };
  return await render(
    <ThemeProvider reducedMotion>
      <SettingsScreen {...defaults} {...props} />
    </ThemeProvider>
  );
}

describe('SettingsScreen', () => {
  test('renders grouped sections and calls onSelectDestination with exact id', async () => {
    const onSelectDestination = jest.fn();
    await renderScreen({ onSelectDestination, appearanceIsNew: true });

    expect(screen.getByText('Settings')).toBeOnTheScreen();
    expect(screen.getByText('Appearance & Theme')).toBeOnTheScreen();
    expect(screen.getByText('New')).toBeOnTheScreen();

    await fireEvent.press(screen.getByText('Appearance & Theme'));
    expect(onSelectDestination).toHaveBeenCalledWith('appearance');

    await fireEvent.press(screen.getByText('Language'));
    expect(onSelectDestination).toHaveBeenCalledWith('language');
  });

  test('finds the active workspace by name and opens its settings', async () => {
    const onSelectDestination = jest.fn();
    await renderScreen({ searchQuery: 'Tuturuuu', onSelectDestination });
    await fireEvent.press(screen.getByText('Tuturuuu'));
    expect(onSelectDestination).toHaveBeenCalledWith('workspace');
  });

  test('filters rows by search query and clears search when empty', async () => {
    const onSearchQueryChange = jest.fn();
    await renderScreen({ searchQuery: 'zzzz-unknown', onSearchQueryChange });

    expect(screen.getByText('No matching results')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Clear search'));
    expect(onSearchQueryChange).toHaveBeenCalledWith('');
  });

  test('renders Vietnamese labels and emits search input changes', async () => {
    const onSearchQueryChange = jest.fn();
    await renderScreen({ locale: 'vi', onSearchQueryChange });

    expect(screen.getByText('Cài đặt')).toBeOnTheScreen();
    const input = screen.getByPlaceholderText('Tìm trong cài đặt');
    await fireEvent.changeText(input, 'Ngôn ngữ');
    expect(onSearchQueryChange).toHaveBeenCalledWith('Ngôn ngữ');
  });

  test('keeps saved settings visible with offline banner and error banner', async () => {
    const { rerender } = await renderScreen({ status: 'ready', offline: true });
    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(screen.getByText('Appearance & Theme')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <SettingsScreen
          status="ready"
          errorBanner="Refresh failed"
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          onSelectDestination={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Refresh failed')).toBeOnTheScreen();
    expect(screen.getByText('Appearance & Theme')).toBeOnTheScreen();
  });

  test('renders loading, error, full offline, and no-permission states', async () => {
    const onRetry = jest.fn();
    const { rerender } = await renderScreen({ status: 'loading' });
    expect(screen.getByLabelText('Loading')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <SettingsScreen
          status="error"
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          onSelectDestination={jest.fn()}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Something went wrong')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <SettingsScreen
          status="empty"
          offline
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          onSelectDestination={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('You are offline')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <SettingsScreen
          status="no-permission"
          searchQuery=""
          onSearchQueryChange={jest.fn()}
          onSelectDestination={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No permission')).toBeOnTheScreen();
  });
});
