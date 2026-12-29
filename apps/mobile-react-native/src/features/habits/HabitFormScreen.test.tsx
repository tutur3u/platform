import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { HabitFormScreen } from './HabitFormScreen';
import type { HabitFormInitialValues } from './types';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider reducedMotion>{ui}</ThemeProvider>);
}

const INITIAL_HABIT: HabitFormInitialValues = {
  id: 'h-1',
  name: 'Hydration',
  description: 'Drink water',
  color: 'CYAN',
  icon: 'Droplets',
  composerMode: 'quick_increment',
  trackingMode: 'daily_summary',
  aggregation: 'sum',
  targetPeriod: 'daily',
  targetOperator: 'gte',
  targetValue: '8',
  primaryMetricKey: 'glasses',
  inputSchema: [
    {
      key: 'glasses',
      label: 'Glasses',
      type: 'number',
      unit: 'glass',
      required: true,
      options: [],
    },
    {
      key: 'note',
      label: 'Note',
      type: 'text',
      unit: null,
      required: false,
      options: [],
    },
  ],
  composerConfig: {
    unit: 'glass',
    supportedUnits: ['glass', 'ml'],
    suggestedIncrements: [1, 2],
    progressVariant: 'ring',
    suggestedExercises: [],
    defaultSets: null,
    defaultReps: null,
    defaultWeightUnit: null,
  },
  useCase: 'counter',
  templateCategory: 'health',
  startDate: '2026-12-01',
  quickAddValues: '1, 2',
  freezeAllowance: '2',
  recoveryWindow: '1',
  isActive: true,
};

describe('HabitFormScreen', () => {
  it('hydrates once, preserves touched fields on refresh while syncing untouched fields, and preserves tracker metadata on save', async () => {
    const onSave = jest.fn();
    const screen = await renderWithTheme(
      <HabitFormScreen
        status="loading"
        scopeKey="acct-1:ws-1"
        initialValues={null}
        onSave={onSave}
      />
    );

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <HabitFormScreen
          status="ready"
          scopeKey="acct-1:ws-1"
          initialValues={INITIAL_HABIT}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('habit-form-name').props.value).toBe('Hydration');

    await fireEvent.changeText(
      screen.getByTestId('habit-form-name'),
      'Hydration Plus'
    );

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <HabitFormScreen
          status="ready"
          scopeKey="acct-1:ws-1"
          initialValues={{
            ...INITIAL_HABIT,
            name: 'Remote Refresh',
            description: 'Updated description',
          }}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('habit-form-name').props.value).toBe(
      'Hydration Plus'
    );
    expect(screen.getByTestId('habit-form-description').props.value).toBe(
      'Updated description'
    );

    await fireEvent.press(screen.getByTestId('habit-form-save'));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'h-1',
        name: 'Hydration Plus',
        color: 'CYAN',
        icon: 'Droplets',
        primaryMetricKey: 'glasses',
        inputSchema: INITIAL_HABIT.inputSchema,
        composerConfig: INITIAL_HABIT.composerConfig,
        useCase: 'counter',
        templateCategory: 'health',
      })
    );
  });

  it('uses distinct labels for composer mode and primary metric and defaults startDate to today for new trackers', async () => {
    const en = getMessages('en');
    const onSave = jest.fn();
    const screen = await renderWithTheme(
      <HabitFormScreen
        status="ready"
        scopeKey="acct-1:ws-1"
        defaultStartDate="2026-12-26"
        initialValues={{
          ...INITIAL_HABIT,
          id: undefined,
          name: 'Reading',
          startDate: null,
          color: undefined,
          icon: undefined,
          primaryMetricKey: undefined,
          inputSchema: undefined,
          composerConfig: undefined,
          useCase: undefined,
          templateCategory: undefined,
        }}
        onPickStartDate={jest.fn()}
        onSave={onSave}
      />
    );

    expect(
      screen.getByTestId('habit-form-composer').props.accessibilityLabel
    ).toContain(en.habitsLibraryComposerChip);
    expect(
      screen.getByTestId('habit-form-composer').props.accessibilityLabel
    ).not.toContain(en.habitsPrimaryMetricLabel);
    expect(
      screen.getByTestId('habit-form-primary-metric').props.accessibilityLabel
    ).toContain(en.habitsPrimaryMetricLabel);

    await fireEvent.press(screen.getByTestId('habit-form-save'));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        startDate: '2026-12-26',
        color: 'BLUE',
        icon: 'Repeat',
        primaryMetricKey: 'value',
        useCase: 'generic',
        templateCategory: 'custom',
      })
    );
  });

  it('parses Vietnamese decimal quick-add values and grouped thousands without corrupting decimals, and rejects invalid integers', async () => {
    const vi = getMessages('vi');
    const onSave = jest.fn();
    const screen = await renderWithTheme(
      <HabitFormScreen
        status="ready"
        scopeKey="acct-1:ws-1"
        locale="vi"
        initialValues={{
          ...INITIAL_HABIT,
          id: undefined,
          name: 'Chạy bộ',
          targetValue: '1.000,5',
          quickAddValues: '0,5; 1,5; 2',
          freezeAllowance: '-2',
          recoveryWindow: 'abc',
        }}
        onSave={onSave}
      />
    );

    await fireEvent.press(screen.getByTestId('habit-form-save'));
    expect(onSave).not.toHaveBeenCalled();
    expect(
      screen.getAllByText(vi.habitsFormInvalidNumber).length
    ).toBeGreaterThanOrEqual(2);

    await fireEvent.changeText(screen.getByTestId('habit-form-freeze'), '2');
    await fireEvent.changeText(screen.getByTestId('habit-form-recovery'), '1');
    await fireEvent.changeText(
      screen.getByTestId('habit-form-quick-add'),
      '0,5; bad'
    );
    await fireEvent.press(screen.getByTestId('habit-form-save'));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText(vi.habitsFormInvalidNumber)).toBeTruthy();

    await fireEvent.changeText(
      screen.getByTestId('habit-form-quick-add'),
      '0,5'
    );
    await fireEvent.press(screen.getByTestId('habit-form-save'));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        targetValue: 1000.5,
        quickAddValues: [0.5],
        freezeAllowance: 2,
        recoveryWindow: 1,
      })
    );
  });

  it('accepts English grouped thousands on target and quick-add values', async () => {
    const onSave = jest.fn();
    const screen = await renderWithTheme(
      <HabitFormScreen
        status="ready"
        scopeKey="acct-1:ws-1"
        locale="en"
        initialValues={{
          ...INITIAL_HABIT,
          id: undefined,
          name: 'Steps',
          targetValue: '10,000',
          quickAddValues: '1,000; 2,500.5',
        }}
        onSave={onSave}
      />
    );

    await fireEvent.press(screen.getByTestId('habit-form-save'));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        targetValue: 10000,
        quickAddValues: [1000, 2500.5],
      })
    );
  });

  it('preserves edits typed while an async save is running and resets draft/errors on scopeKey change', async () => {
    let resolveSave: (() => void) | undefined;
    const onSave = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );

    const screen = await renderWithTheme(
      <HabitFormScreen
        status="ready"
        scopeKey="acct-1:ws-1"
        initialValues={INITIAL_HABIT}
        onSave={onSave}
      />
    );

    await fireEvent.press(screen.getByTestId('habit-form-save'));
    expect(onSave).toHaveBeenCalledTimes(1);

    await fireEvent.changeText(
      screen.getByTestId('habit-form-name'),
      'Typed During Save'
    );

    // Switch workspace while the first save is still in flight.
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <HabitFormScreen
          status="ready"
          scopeKey="acct-2:ws-2"
          initialValues={null}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('habit-form-name').props.value).toBe('');

    // Late resolution from workspace 1 must not overwrite workspace 2's form.
    resolveSave?.();
    await Promise.resolve();
    expect(screen.getByTestId('habit-form-name').props.value).toBe('');
  });

  it('prompts before discarding dirty edits on header back and Android hardware back, and hides form on no-permission', async () => {
    const en = getMessages('en');
    const onBack = jest.fn();
    let hardwareBackCallback: (() => boolean) | undefined;
    const backSpy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_event, handler) => {
        hardwareBackCallback = handler as () => boolean;
        return { remove: jest.fn() };
      });

    try {
      const screen = await renderWithTheme(
        <HabitFormScreen
          status="ready"
          scopeKey="acct-1:ws-1"
          initialValues={INITIAL_HABIT}
          onSave={jest.fn()}
          onBack={onBack}
        />
      );

      await fireEvent.changeText(
        screen.getByTestId('habit-form-name'),
        'Edited'
      );
      await act(async () => {
        hardwareBackCallback?.();
      });
      expect(onBack).not.toHaveBeenCalled();
      expect(screen.getByTestId('habit-form-discard-dialog')).toBeTruthy();

      await fireEvent.press(
        within(screen.getByTestId('habit-form-discard-dialog')).getByText(
          en.guestDiscardAction
        )
      );
      expect(onBack).toHaveBeenCalledTimes(1);

      await screen.rerender(
        <ThemeProvider reducedMotion>
          <HabitFormScreen
            status="no-permission"
            scopeKey="acct-1:ws-1"
            initialValues={INITIAL_HABIT}
            onSave={jest.fn()}
          />
        </ThemeProvider>
      );
      expect(screen.getByText(en.habitsTitle)).toBeTruthy();
      expect(screen.queryByTestId('habit-form-save')).toBeNull();
      expect(screen.queryByTestId('habit-form-name')).toBeNull();
    } finally {
      backSpy.mockRestore();
    }
  });

  it('rejects empty inputSchema via validateHabitTrackerForm and keeps saved form visible offline in VI', async () => {
    const vi = getMessages('vi');
    const onSave = jest.fn();
    const screen = await renderWithTheme(
      <HabitFormScreen
        status="error"
        scopeKey="acct-1:ws-1"
        offline
        locale="vi"
        initialValues={{ ...INITIAL_HABIT, inputSchema: [] }}
        onPickStartDate={jest.fn()}
        onSave={onSave}
      />
    );

    expect(screen.getByTestId('screen-offline-banner')).toBeTruthy();
    expect(screen.getByTestId('habit-form-name').props.placeholder).toBe(
      vi.inputPlaceholderHabitName
    );
    expect(screen.getByTestId('habit-form-target').props.placeholder).toBe(
      vi.inputPlaceholderTargetValue
    );

    await fireEvent.press(screen.getByTestId('habit-form-save'));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText(vi.habitsFieldsRequired)).toBeTruthy();
  });

  it('opens stored decimal target with Vietnamese comma, saves unchanged, accepts EN/VI pasted targets, and refuses ambiguous values', async () => {
    const onSave = jest.fn();
    const screen = await renderWithTheme(
      <HabitFormScreen
        status="ready"
        scopeKey="acct-vi:ws-1"
        locale="vi"
        initialValues={{ ...INITIAL_HABIT, targetValue: '100.50' }}
        onSave={onSave}
      />
    );

    expect(screen.getByTestId('habit-form-target').props.value).toBe('100,50');
    await fireEvent.press(screen.getByTestId('habit-form-save'));
    expect(onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({ targetValue: 100.5 })
    );

    for (const [raw, expected] of [
      ['100.50', 100.5],
      ['100,50', 100.5],
      ['1.250,50', 1250.5],
      ['1,250.50', 1250.5],
      ['50.000', 50000],
    ] as const) {
      await fireEvent.changeText(screen.getByTestId('habit-form-target'), raw);
      await fireEvent.press(screen.getByTestId('habit-form-save'));
      expect(onSave).toHaveBeenLastCalledWith(
        expect.objectContaining({ targetValue: expected })
      );
    }

    const callsBefore = onSave.mock.calls.length;
    await fireEvent.changeText(
      screen.getByTestId('habit-form-target'),
      '50,000'
    );
    await fireEvent.press(screen.getByTestId('habit-form-save'));
    expect(onSave).toHaveBeenCalledTimes(callsBefore);
  });
});
