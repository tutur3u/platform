import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { HabitExerciseBlocksEditor } from './HabitExerciseBlocksEditor';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider reducedMotion>{ui}</ThemeProvider>);
}

describe('HabitExerciseBlocksEditor', () => {
  it('defaults to 1 block with configured sets/reps/unit, prevents removing last block, and updates live totals', async () => {
    const en = getMessages('en');
    const screen = await renderWithTheme(
      <HabitExerciseBlocksEditor
        scopeKey="acct-1:ws-1"
        habitId="h-workout"
        timeZone="UTC"
        canManage
        trackerName="Strength Lift"
        defaultSets={5}
        defaultReps={5}
        defaultWeightUnit="kg"
        supportedUnits={['kg', 'lb']}
      />
    );

    expect(
      screen.getByTestId('habit-workout-blocks-editor-sets-0').props.value
    ).toBe('5');
    expect(
      screen.getByTestId('habit-workout-blocks-editor-reps-0').props.value
    ).toBe('5');
    // Cannot remove the only remaining block
    expect(
      screen.queryByTestId('habit-workout-blocks-editor-remove-0')
    ).toBeNull();
    expect(screen.getByText(`${en.habitsWorkoutTotalSets}: 5`)).toBeTruthy();
    expect(screen.getByText(`${en.habitsWorkoutTotalReps}: 25`)).toBeTruthy();

    await fireEvent.changeText(
      screen.getByTestId('habit-workout-blocks-editor-weight-0'),
      '60.5'
    );
    expect(
      screen.getByText(`${en.habitsWorkoutTotalVolume}: 1.5K`)
    ).toBeTruthy();

    // Adding a second block enables remove controls
    await fireEvent.press(
      screen.getByTestId('habit-workout-blocks-editor-add')
    );
    expect(
      screen.getByTestId('habit-workout-blocks-editor-remove-1')
    ).toBeTruthy();
  });

  it('parses comma and dot weights through shared parser, refuses invalid numbers or empty blocks, and provides localized unit placeholder', async () => {
    const vi = getMessages('vi');
    const onSave = jest.fn();

    const screen = await renderWithTheme(
      <HabitExerciseBlocksEditor
        scopeKey="acct-1:ws-1"
        habitId="h-workout"
        timeZone="Asia/Ho_Chi_Minh"
        canManage
        locale="vi"
        defaultEntryDate="2026-12-26"
        supportedUnits={['kg', 'lb']}
        onSave={onSave}
      />
    );

    // Weight unit select has localized non-empty placeholder
    expect(
      screen.getByTestId('habit-workout-blocks-editor-unit-0').props
        .accessibilityLabel
    ).toContain(vi.habitsWorkoutWeightUnitLabel);

    // Empty exercise name refused
    await fireEvent.press(
      screen.getByTestId('habit-workout-blocks-editor-save')
    );
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText(vi.habitsWorkoutBlocksRequired)).toBeTruthy();

    // Invalid weight ("60kg") refused without guessing
    await fireEvent.changeText(
      screen.getByTestId('habit-workout-blocks-editor-exercise-0'),
      'Squat'
    );
    await fireEvent.changeText(
      screen.getByTestId('habit-workout-blocks-editor-weight-0'),
      '60kg'
    );
    await fireEvent.press(
      screen.getByTestId('habit-workout-blocks-editor-save')
    );
    expect(onSave).not.toHaveBeenCalled();
    expect(
      screen.getAllByText(vi.habitsFormInvalidNumber).length
    ).toBeGreaterThanOrEqual(1);

    // Vietnamese comma decimal accepted
    await fireEvent.changeText(
      screen.getByTestId('habit-workout-blocks-editor-weight-0'),
      '60,5'
    );
    await fireEvent.press(
      screen.getByTestId('habit-workout-blocks-editor-save')
    );
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        entryDate: '2026-12-26',
        exerciseBlocks: [
          expect.objectContaining({
            exerciseName: 'Squat',
            sets: 4,
            reps: 8,
            weight: 60.5,
            unit: 'kg',
          }),
        ],
      })
    );
  });

  it('keeps typed text on failed save, carries unshown notes and unknown values, and resets on scopeKey or habitId change', async () => {
    let rejectSecondSave: ((err: Error) => void) | undefined;
    const onSave = jest
      .fn()
      .mockImplementationOnce(() => Promise.reject(new Error('Network down')))
      .mockImplementationOnce(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectSecondSave = reject;
          })
      );

    const screen = await renderWithTheme(
      <HabitExerciseBlocksEditor
        scopeKey="acct-1:ws-1"
        habitId="h-1"
        timeZone="UTC"
        canManage
        defaultEntryDate="2026-12-26"
        initialBlocks={[
          {
            exerciseName: 'Bench Press',
            sets: 4,
            reps: 8,
            weight: 50,
            unit: 'kg',
            notes: 'Keep elbows tucked',
            machineId: 'rack-2',
          },
        ]}
        preservedValues={{ mood: 'focused' }}
        preservedFields={{ sourceDevice: 'watch' }}
        onSave={onSave}
      />
    );

    await fireEvent.changeText(
      screen.getByTestId('habit-workout-blocks-editor-exercise-0'),
      'Incline Bench'
    );
    await fireEvent.press(
      screen.getByTestId('habit-workout-blocks-editor-save')
    );

    // Failed save keeps typed input and shows error inline
    expect(
      screen.getByTestId('habit-workout-blocks-editor-exercise-0').props.value
    ).toBe('Incline Bench');
    expect(screen.getByText('Network down')).toBeTruthy();

    // Preserved unshown notes, unknown block props, values, and record fields
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        preservedFields: { sourceDevice: 'watch' },
        values: expect.objectContaining({
          mood: 'focused',
        }),
        exerciseBlocks: [
          expect.objectContaining({
            exerciseName: 'Incline Bench',
            notes: 'Keep elbows tucked',
            machineId: 'rack-2',
          }),
        ],
      })
    );

    // Start second save, then switch scopeKey + habitId before rejection settles
    await fireEvent.press(
      screen.getByTestId('habit-workout-blocks-editor-save')
    );
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <HabitExerciseBlocksEditor
          scopeKey="acct-2:ws-2"
          habitId="h-2"
          timeZone="UTC"
          canManage
          defaultEntryDate="2026-12-26"
          onSave={onSave}
        />
      </ThemeProvider>
    );

    expect(
      screen.getByTestId('habit-workout-blocks-editor-exercise-0').props.value
    ).toBe('');
    rejectSecondSave?.(new Error('Stale workout error'));
    await Promise.resolve();
    expect(screen.queryByText('Stale workout error')).toBeNull();
  });

  it('prompts discard on Android BackHandler and redacts title and form on no-permission', async () => {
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
        <HabitExerciseBlocksEditor
          scopeKey="acct-1:ws-1"
          habitId="h-1"
          timeZone="UTC"
          canManage
          trackerName="Secret Lift"
          onBack={onBack}
          onSave={jest.fn()}
        />
      );

      await fireEvent.changeText(
        screen.getByTestId('habit-workout-blocks-editor-exercise-0'),
        'Row'
      );
      await act(async () => {
        hardwareBackCallback?.();
      });
      expect(onBack).not.toHaveBeenCalled();
      expect(
        screen.getByTestId('habit-workout-blocks-editor-discard-dialog')
      ).toBeTruthy();

      await fireEvent.press(
        within(
          screen.getByTestId('habit-workout-blocks-editor-discard-dialog')
        ).getByText(en.guestDiscardAction)
      );
      expect(onBack).toHaveBeenCalledTimes(1);

      await screen.rerender(
        <ThemeProvider reducedMotion>
          <HabitExerciseBlocksEditor
            status="no-permission"
            scopeKey="acct-1:ws-1"
            habitId="h-1"
            timeZone="UTC"
            canManage
            trackerName="Secret Lift"
            onSave={jest.fn()}
          />
        </ThemeProvider>
      );
      expect(screen.getByText(en.habitsTitle)).toBeTruthy();
      expect(screen.getByText(en.screenNoPermissionTitle)).toBeTruthy();
      expect(screen.queryByText(/Secret Lift/)).toBeNull();
      expect(
        screen.queryByTestId('habit-workout-blocks-editor-save')
      ).toBeNull();
    } finally {
      backSpy.mockRestore();
    }
  });

  it('resolves today in required timeZone, always shows date field, defaults canManage false, refuses overlong text with limits, and merges untouched fields', async () => {
    const onSave = jest.fn();
    // 2026-12-31T20:00:00Z is 2027-01-01 in Asia/Ho_Chi_Minh
    const screen = await renderWithTheme(
      <HabitExerciseBlocksEditor
        scopeKey="acct-1:ws-1"
        habitId="h-1"
        timeZone="Asia/Ho_Chi_Minh"
        now={new Date('2026-12-31T20:00:00.000Z')}
        onSave={onSave}
      />
    );

    // Date field renders even without onPickEntryDate, showing zoned today
    const dateField = screen.getByTestId('habit-workout-blocks-editor-date');
    expect(dateField.props.accessibilityValue?.text).toBe('2027-01-01');
    expect(dateField.props.accessibilityState?.disabled).toBe(true);
    // Omitted canManage defaults to false
    expect(screen.queryByTestId('habit-workout-blocks-editor-save')).toBeNull();
    expect(screen.queryByTestId('habit-workout-blocks-editor-add')).toBeNull();

    // Enable canManage and verify server length/count refusals without silent truncation
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <HabitExerciseBlocksEditor
          scopeKey="acct-1:ws-1"
          habitId="h-1"
          timeZone="Asia/Ho_Chi_Minh"
          now={new Date('2026-12-31T20:00:00.000Z')}
          canManage
          initialNote="Initial note"
          initialTags="legday"
          onSave={onSave}
        />
      </ThemeProvider>
    );

    const longName = 'A'.repeat(121);
    await fireEvent.changeText(
      screen.getByTestId('habit-workout-blocks-editor-exercise-0'),
      longName
    );
    expect(
      screen.getByTestId('habit-workout-blocks-editor-exercise-0').props.value
    ).toBe(longName);
    await fireEvent.changeText(
      screen.getByTestId('habit-workout-blocks-editor-note'),
      'N'.repeat(501)
    );
    await fireEvent.changeText(
      screen.getByTestId('habit-workout-blocks-editor-tags'),
      't1,t2,t3,t4,t5,t6,t7,t8,t9'
    );
    await fireEvent.press(
      screen.getByTestId('habit-workout-blocks-editor-save')
    );
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getAllByText(/120/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/500/)).toBeTruthy();
    expect(screen.getByText(/8/)).toBeTruthy();

    // Fresh data updates untouched entryDate while keeping touched note
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <HabitExerciseBlocksEditor
          scopeKey="acct-1:ws-1"
          habitId="h-1"
          timeZone="Asia/Ho_Chi_Minh"
          now={new Date('2026-12-31T20:00:00.000Z')}
          canManage
          initialEntryDate="2026-12-30"
          initialNote="Server note"
          initialTags="fresh-tag"
          onSave={onSave}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByTestId('habit-workout-blocks-editor-note').props.value
    ).toBe('N'.repeat(501));
    expect(
      screen.getByTestId('habit-workout-blocks-editor-date').props
        .accessibilityValue?.text
    ).toBe('2026-12-30');
  });

  it('opens stored decimal weight with Vietnamese comma, saves unchanged, and refuses ambiguous weights', async () => {
    const onSave = jest.fn();
    const screen = await renderWithTheme(
      <HabitExerciseBlocksEditor
        scopeKey="acct-vi:ws-1"
        habitId="h-workout"
        timeZone="Asia/Ho_Chi_Minh"
        locale="vi"
        canManage
        defaultEntryDate="2026-12-26"
        initialBlocks={[
          {
            exerciseName: 'Bench Press',
            sets: 3,
            reps: 8,
            weight: 62.5,
            unit: 'kg',
            notes: null,
          },
        ]}
        onSave={onSave}
      />
    );

    expect(
      screen.getByTestId('habit-workout-blocks-editor-weight-0').props.value
    ).toBe('62,5');
    await fireEvent.press(
      screen.getByTestId('habit-workout-blocks-editor-save')
    );
    expect(onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({
        exerciseBlocks: [expect.objectContaining({ weight: 62.5 })],
      })
    );

    await fireEvent.changeText(
      screen.getByTestId('habit-workout-blocks-editor-weight-0'),
      '1,000'
    );
    await fireEvent.press(
      screen.getByTestId('habit-workout-blocks-editor-save')
    );
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('can be neither left nor changed while it saves', async () => {
    let finish: (() => void) | undefined;
    const onSave = jest.fn(
      () => new Promise<void>((resolve) => (finish = resolve))
    );
    const onBack = jest.fn();
    const handlers: Parameters<typeof BackHandler.addEventListener>[1][] = [];
    const listen = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_, handler) => {
        handlers.push(handler);
        return { remove: jest.fn() };
      });
    try {
      const screen = await renderWithTheme(
        <HabitExerciseBlocksEditor
          scopeKey="acct-1:ws-1"
          habitId="h-workout"
          timeZone="UTC"
          canManage
          standalone
          onSave={onSave}
          onBack={onBack}
        />
      );
      await fireEvent.changeText(
        screen.getByTestId('habit-workout-blocks-editor-exercise-0'),
        'Squat'
      );
      await fireEvent.press(
        screen.getByTestId('habit-workout-blocks-editor-save')
      );
      expect(onSave).toHaveBeenCalledTimes(1);
      await fireEvent.press(screen.getByLabelText('Back'));
      await act(async () => {
        expect(
          handlers.at(-1)?.({ type: 'hardwareBackPress', timeStamp: 0 })
        ).toBe(true);
      });
      expect(
        screen.queryByTestId('habit-workout-blocks-editor-discard-dialog')
      ).toBeNull();
      expect(onBack).not.toHaveBeenCalled();
      expect(
        screen.getByTestId('habit-workout-blocks-editor-note').props.editable
      ).toBe(false);
      await act(async () => finish?.());
      await fireEvent.press(screen.getByLabelText('Back'));
      expect(onBack).toHaveBeenCalledTimes(1);
    } finally {
      listen.mockRestore();
    }
  });
});
