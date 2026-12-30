import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { LanguageScreen } from './LanguageScreen';

describe('LanguageScreen', () => {
  test('renders options and emits exact language selection', async () => {
    const onSelect = jest.fn();
    await render(
      <ThemeProvider reducedMotion>
        <LanguageScreen status="ready" selected="system" onSelect={onSelect} />
      </ThemeProvider>
    );

    expect(screen.getByText('Language')).toBeOnTheScreen();
    expect(screen.getByText('System default')).toBeOnTheScreen();

    await fireEvent.press(screen.getByText('Vietnamese'));
    expect(onSelect).toHaveBeenCalledWith('vi');

    await fireEvent.press(screen.getByText('English'));
    expect(onSelect).toHaveBeenCalledWith('en');
  });

  test('renders Vietnamese strings when locale is vi', async () => {
    await render(
      <ThemeProvider reducedMotion>
        <LanguageScreen
          status="ready"
          locale="vi"
          selected="vi"
          onSelect={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Ngôn ngữ')).toBeOnTheScreen();
    expect(screen.getByText('Mặc định hệ thống')).toBeOnTheScreen();
    expect(screen.getByText('Tiếng Việt')).toBeOnTheScreen();
  });

  test('keeps language choices visible while offline and renders error state with retry', async () => {
    const onRetry = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <LanguageScreen
          status="ready"
          offline
          selected="en"
          onSelect={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(screen.getByText('English')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <LanguageScreen
          status="error"
          selected="en"
          onSelect={jest.fn()}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
