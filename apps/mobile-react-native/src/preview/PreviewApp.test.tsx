import React from 'react';
import { Text } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { PREVIEW_STEP_MS, PreviewApp } from './PreviewApp';
import type { ScreenEntry } from './screenEntry';

function Broken(): React.ReactElement {
  throw new Error('no data');
}

const buildScreens = (): readonly ScreenEntry[] => [
  { name: 'AlphaScreen', element: <Text>alpha content</Text> },
  { name: 'BrokenScreen', element: <Broken /> },
  { name: 'OmegaScreen', element: <Text>omega content</Text> },
];

describe('PreviewApp', () => {
  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test('opens one screen and returns to the list', async () => {
    await render(<PreviewApp buildScreens={buildScreens} />);
    await fireEvent.press(screen.getByTestId('preview-row-AlphaScreen'));
    expect(screen.getByText('alpha content')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('preview-close'));
    expect(
      screen.getByText('1 opened, 0 failed, 3 in total')
    ).toBeOnTheScreen();
  });

  test('the automatic run counts a broken screen and goes on', async () => {
    jest.useFakeTimers();
    await render(<PreviewApp buildScreens={buildScreens} />);
    await fireEvent.press(screen.getByTestId('preview-open-all'));
    expect(screen.getByText('alpha content')).toBeOnTheScreen();
    await act(async () => jest.advanceTimersByTime(PREVIEW_STEP_MS));
    expect(screen.getByText('no data')).toBeOnTheScreen();
    await act(async () => jest.advanceTimersByTime(PREVIEW_STEP_MS));
    expect(screen.getByText('omega content')).toBeOnTheScreen();
    await act(async () => jest.advanceTimersByTime(PREVIEW_STEP_MS));
    expect(
      screen.getByText('2 opened, 1 failed, 3 in total')
    ).toBeOnTheScreen();
  });
});
