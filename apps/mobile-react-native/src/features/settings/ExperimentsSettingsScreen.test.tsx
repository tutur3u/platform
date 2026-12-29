import React from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { ExperimentsSettingsScreen } from './ExperimentsSettingsScreen';
import type { SettingsExperimentItem } from './restTypes';

const SAMPLE_EXPERIMENTS: readonly SettingsExperimentItem[] = [
  {
    id: 'compact-inbox',
    title: 'Compact inbox',
    description: 'Try a denser inbox layout.',
    enabled: true,
    canEnable: false,
  },
  {
    id: 'quick-filters',
    title: 'Quick filters',
    description: 'Try fast filter chips in lists.',
    enabled: false,
    canEnable: false,
  },
  {
    id: 'hidden-flag',
    title: 'Hidden flag',
    description: 'Should not appear when visible is false.',
    enabled: false,
    visible: false,
  },
];

async function renderScreen(
  props: Partial<React.ComponentProps<typeof ExperimentsSettingsScreen>> = {}
) {
  const defaults: React.ComponentProps<typeof ExperimentsSettingsScreen> = {
    scopeKey: 'acc-1:ws-1',
    status: 'ready',
    entries: SAMPLE_EXPERIMENTS,
    onToggleExperiment: jest.fn(),
  };

  return await render(
    <ThemeProvider reducedMotion>
      <ExperimentsSettingsScreen {...defaults} {...props} />
    </ThemeProvider>
  );
}

describe('ExperimentsSettingsScreen', () => {
  test('states experiments may change, hides invisible entries, and always allows turning an experiment off', async () => {
    const onToggleExperiment = jest.fn().mockResolvedValue(undefined);
    await renderScreen({
      offline: true,
      onToggleExperiment,
    });

    expect(
      screen.getByTestId('experiments-may-change-banner')
    ).toBeOnTheScreen();
    expect(
      screen.getByText('Experimental features may change')
    ).toBeOnTheScreen();
    expect(screen.queryByText('Hidden flag')).toBeNull();

    // Enabled experiment can STILL be turned off while offline and canEnable=false
    const enabledSwitch = screen.getByTestId(
      'settings-experiment-switch-compact-inbox'
    );
    expect(enabledSwitch.props.value).toBe(true);
    expect(enabledSwitch.props.disabled).toBe(false);

    // Disabled experiment cannot be turned on while offline / canEnable=false
    const disabledSwitch = screen.getByTestId(
      'settings-experiment-switch-quick-filters'
    );
    expect(disabledSwitch.props.value).toBe(false);
    expect(disabledSwitch.props.disabled).toBe(true);

    await fireEvent(enabledSwitch, 'valueChange', false);
    await waitFor(() => {
      expect(onToggleExperiment).toHaveBeenCalledWith('compact-inbox', false);
    });
  });

  test('reverts switch back to confirmed value and shows inline error when save fails', async () => {
    const onToggleExperiment = jest
      .fn()
      .mockRejectedValue(new Error('save failed'));
    await renderScreen({ onToggleExperiment });

    const enabledSwitch = screen.getByTestId(
      'settings-experiment-switch-compact-inbox'
    );
    await fireEvent(enabledSwitch, 'valueChange', false);

    await waitFor(() => {
      expect(
        screen.getByText(/Could not update this experiment\. Try again\./)
      ).toBeOnTheScreen();
    });
    expect(
      screen.getByTestId('settings-experiment-switch-compact-inbox').props.value
    ).toBe(true);
  });

  test('resets pending toggles and errors on scopeKey change and ignores late settlements', async () => {
    let rejectToggle!: (reason?: unknown) => void;
    const onToggleExperiment = jest.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectToggle = reject;
        })
    );

    const { rerender } = await renderScreen({ onToggleExperiment });

    await fireEvent(
      screen.getByTestId('settings-experiment-switch-compact-inbox'),
      'valueChange',
      false
    );

    await rerender(
      <ThemeProvider reducedMotion>
        <ExperimentsSettingsScreen
          scopeKey="acc-2:ws-2"
          status="ready"
          entries={SAMPLE_EXPERIMENTS}
          onToggleExperiment={onToggleExperiment}
        />
      </ThemeProvider>
    );

    expect(
      screen.getByTestId('settings-experiment-switch-compact-inbox').props.value
    ).toBe(true);

    await act(async () => {
      rejectToggle(new Error('stale scope'));
    });

    expect(
      screen.queryByText(/Could not update this experiment\. Try again\./)
    ).toBeNull();
  });

  test('covers loading, empty, error with retry, offline, and no-permission states', async () => {
    const onRetry = jest.fn();
    const { rerender } = await renderScreen({ status: 'loading' });
    expect(screen.getByLabelText('Loading')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <ExperimentsSettingsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          entries={[]}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No experiments yet')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <ExperimentsSettingsScreen
          scopeKey="acc-1:ws-1"
          status="error"
          entries={[]}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <ExperimentsSettingsScreen
          scopeKey="acc-1:ws-1"
          status="no-permission"
          entries={SAMPLE_EXPERIMENTS}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Experiments')).toBeOnTheScreen();
    expect(screen.getByText('No permission')).toBeOnTheScreen();
    expect(screen.queryByText('Compact inbox')).toBeNull();
  });
});
