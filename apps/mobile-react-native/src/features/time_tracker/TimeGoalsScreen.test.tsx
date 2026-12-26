import React from 'react';
import { StyleSheet } from 'react-native';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { lightTheme, ThemeProvider } from '../../ui';
import { TimeGoalsScreen } from './TimeGoalsScreen';
import type { TimeGoalCategoryOption, TimeGoalItem } from './types';

const goals: TimeGoalItem[] = [
  {
    id: 'g-1',
    categoryId: 'cat-dev',
    categoryName: 'Engineering',
    dailyTargetMinutes: 240,
    weeklyTargetMinutes: 1200,
    dailyProgressLabel: '2h / 4h',
    weeklyProgressLabel: '10h / 20h',
    dailyPercent: 50,
    weeklyPercent: 50,
    isActive: true,
    syncPending: true,
  },
];

const categories: TimeGoalCategoryOption[] = [
  { id: 'cat-dev', name: 'Engineering' },
];

describe('TimeGoalsScreen', () => {
  test('renders orange sync badge, accessible surfaceSunken progress tracks, validates daily/weekly minutes, and confirms delete with name', async () => {
    const onSaveGoal = jest.fn().mockResolvedValue(undefined);
    const onDeleteGoal = jest.fn().mockResolvedValue(undefined);

    await render(
      <ThemeProvider reducedMotion>
        <TimeGoalsScreen
          scopeKey="u-1:ws-1"
          status="ready"
          goals={goals}
          categories={categories}
          onSaveGoal={onSaveGoal}
          onDeleteGoal={onDeleteGoal}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Engineering')).toBeOnTheScreen();
    expect(screen.getByTestId('time-goal-sync-g-1')).toBeOnTheScreen();
    expect(screen.getByText('Waiting to sync')).toBeOnTheScreen();

    const dailyTrack = screen.getByTestId('time-goal-daily-progress-g-1');
    expect(dailyTrack.props.accessibilityRole).toBe('progressbar');
    expect(dailyTrack.props.accessibilityValue).toEqual({
      min: 0,
      max: 100,
      now: 50,
    });
    expect(StyleSheet.flatten(dailyTrack.props.style).backgroundColor).toBe(
      lightTheme.colors.surfaceSunken
    );

    await fireEvent.press(screen.getByTestId('timer-goals-add'));
    await fireEvent.changeText(
      screen.getByTestId('time-goal-daily-input'),
      '0'
    );
    await fireEvent.changeText(
      screen.getByTestId('time-goal-weekly-input'),
      '0'
    );
    await fireEvent.press(screen.getByTestId('time-goal-save'));
    expect(
      screen.getByText('Daily target must be greater than 0.')
    ).toBeOnTheScreen();
    expect(
      screen.getByText('Weekly target must be greater than 0.')
    ).toBeOnTheScreen();
    expect(onSaveGoal).not.toHaveBeenCalled();

    await fireEvent.changeText(
      screen.getByTestId('time-goal-daily-input'),
      '300'
    );
    await fireEvent.changeText(
      screen.getByTestId('time-goal-weekly-input'),
      ''
    );
    await fireEvent.press(screen.getByTestId('time-goal-save'));
    expect(onSaveGoal).toHaveBeenCalledWith(
      {
        dailyGoalMinutes: 300,
        isActive: true,
      },
      undefined
    );

    await fireEvent.press(screen.getByTestId('time-goal-delete-g-1'));
    expect(screen.getByTestId('time-goal-delete-dialog')).toBeOnTheScreen();
    expect(
      screen.getByText('Engineering — This action cannot be undone.')
    ).toBeOnTheScreen();
    await fireEvent.press(
      within(screen.getByTestId('time-goal-delete-dialog')).getByRole(
        'button',
        { name: 'Delete' }
      )
    );
    expect(onDeleteGoal).toHaveBeenCalledWith('g-1');
  });

  test('shows visible error banner on screen when delete fails and preserves draft when save fails', async () => {
    const onDeleteGoal = jest
      .fn()
      .mockRejectedValue(new Error('Forbidden: read-only workspace'));
    const onSaveGoal = jest
      .fn()
      .mockRejectedValue(new Error('Goal already exists for this category'));

    await render(
      <ThemeProvider reducedMotion>
        <TimeGoalsScreen
          scopeKey="u-1:ws-1"
          status="ready"
          goals={goals}
          categories={categories}
          onSaveGoal={onSaveGoal}
          onDeleteGoal={onDeleteGoal}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('time-goal-delete-g-1'));
    await fireEvent.press(
      within(screen.getByTestId('time-goal-delete-dialog')).getByRole(
        'button',
        { name: 'Delete' }
      )
    );
    await Promise.resolve();
    await Promise.resolve();

    expect(screen.getByTestId('time-goal-action-error')).toBeOnTheScreen();
    expect(
      screen.getByText('Forbidden: read-only workspace')
    ).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('timer-goals-add'));
    await fireEvent.changeText(
      screen.getByTestId('time-goal-daily-input'),
      '360'
    );
    await fireEvent.press(screen.getByTestId('time-goal-save'));
    await Promise.resolve();
    await Promise.resolve();

    expect(screen.getByTestId('time-goal-form-error')).toBeOnTheScreen();
    expect(
      screen.getByText('Goal already exists for this category')
    ).toBeOnTheScreen();
    expect(screen.getByTestId('time-goal-daily-input').props.value).toBe('360');
  });

  test('closes open sheet and drops draft when scopeKey changes, and hides add button in no-permission', async () => {
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TimeGoalsScreen
          scopeKey="u-1:ws-1"
          status="ready"
          goals={goals}
          categories={categories}
          onSaveGoal={jest.fn()}
          onDeleteGoal={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('timer-goals-add'));
    await fireEvent.changeText(
      screen.getByTestId('time-goal-daily-input'),
      '123'
    );

    await rerender(
      <ThemeProvider reducedMotion>
        <TimeGoalsScreen
          scopeKey="u-2:ws-2"
          status="ready"
          goals={goals}
          categories={categories}
          onSaveGoal={jest.fn()}
          onDeleteGoal={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('time-goal-form-sheet')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <TimeGoalsScreen
          scopeKey="u-2:ws-2"
          status="no-permission"
          goals={goals}
          categories={categories}
          onSaveGoal={jest.fn()}
          onDeleteGoal={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('timer-goals-add')).toBeNull();
    expect(screen.queryByText('Engineering')).toBeNull();
  });

  test('hides add/edit/delete when canManage=false even on cached offline goals (VI)', async () => {
    await render(
      <ThemeProvider reducedMotion>
        <TimeGoalsScreen
          scopeKey="u-1:ws-1"
          status="ready"
          offline
          locale="vi"
          canManage={false}
          goals={goals}
          categories={categories}
          onSaveGoal={jest.fn()}
          onDeleteGoal={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Bạn đang ngoại tuyến')).toBeOnTheScreen();
    expect(screen.getByText('Engineering')).toBeOnTheScreen();
    expect(screen.queryByTestId('timer-goals-add')).toBeNull();
    expect(screen.queryByTestId('time-goal-edit-g-1')).toBeNull();
    expect(screen.queryByTestId('time-goal-delete-g-1')).toBeNull();
  });

  test('sends only changed server PATCH fields when editing and keeps edit draft open across transient empty reload', async () => {
    const onSaveGoal = jest.fn().mockResolvedValue(undefined);
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <TimeGoalsScreen
          scopeKey="u-1:ws-1"
          status="ready"
          goals={goals}
          categories={categories}
          onSaveGoal={onSaveGoal}
          onDeleteGoal={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('time-goal-edit-g-1'));
    await fireEvent.changeText(
      screen.getByTestId('time-goal-daily-input'),
      '360'
    );

    // Transient empty goals reload keeps the edit sheet open and preserves typed daily minutes.
    await rerender(
      <ThemeProvider reducedMotion>
        <TimeGoalsScreen
          scopeKey="u-1:ws-1"
          status="ready"
          goals={[]}
          categories={categories}
          onSaveGoal={onSaveGoal}
          onDeleteGoal={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('time-goal-form-sheet')).toBeOnTheScreen();
    expect(screen.getByTestId('time-goal-daily-input').props.value).toBe('360');

    // Attempting to close during the reload still asks before discarding.
    const closeButtons = screen.getAllByLabelText('Close');
    await fireEvent.press(closeButtons[closeButtons.length - 1]!);
    expect(screen.getByTestId('time-goal-discard-dialog')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Cancel'));

    // Saving edit sends ONLY the changed field with exact server GoalPatchBodySchema name and goalId.
    await fireEvent.press(screen.getByTestId('time-goal-save'));
    expect(onSaveGoal).toHaveBeenCalledWith({ dailyGoalMinutes: 360 }, 'g-1');
  });
});
