import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import type { TaskEstimateBoard } from '../tasks_estimates/types';
import { TaskSettingsScreen } from './TaskSettingsScreen';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider reducedMotion>{ui}</ThemeProvider>);

const BOARDS: readonly TaskEstimateBoard[] = [
  {
    id: 'b-1',
    name: 'Engineering',
    estimationType: 'fibonacci',
    extendedEstimation: true,
    allowZeroEstimates: true,
    countUnestimatedIssues: false,
  },
  {
    id: 'b-2',
    name: '',
    estimationType: null,
    extendedEstimation: false,
    allowZeroEstimates: false,
    countUnestimatedIssues: false,
  },
];

describe('TaskSettingsScreen', () => {
  it('renders organise section counts and board estimation rows and opens each section', async () => {
    const en = getMessages('en');
    const onOpenSection = jest.fn();

    const screen = await wrap(
      <TaskSettingsScreen
        scopeKey="u-1:ws-1"
        status="ready"
        estimatesStatus="ready"
        projectsCount={4}
        initiativesCount={2}
        labelsCount={9}
        boards={BOARDS}
        onOpenSection={onOpenSection}
      />
    );

    expect(screen.getByText('Engineering')).toBeTruthy();
    expect(screen.getByText(en.taskEstimatesUnnamedBoard)).toBeTruthy();
    expect(screen.getByText(en.taskSettingsEstimateNotSet)).toBeTruthy();

    await fireEvent.press(screen.getByTestId('task-settings-projects'));
    await fireEvent.press(screen.getByTestId('task-settings-initiatives'));
    await fireEvent.press(screen.getByTestId('task-settings-labels'));
    expect(onOpenSection).toHaveBeenNthCalledWith(1, 'projects');
    expect(onOpenSection).toHaveBeenNthCalledWith(2, 'initiatives');
    expect(onOpenSection).toHaveBeenNthCalledWith(3, 'labels');
  });

  it('disables estimate row presses while saving is true and opens estimate sheet when idle', async () => {
    const onUpdateBoardEstimation = jest.fn().mockResolvedValue(undefined);
    const { getByTestId, queryByTestId, rerender } = await wrap(
      <TaskSettingsScreen
        scopeKey="u-1:ws-1"
        status="ready"
        estimatesStatus="ready"
        boards={[BOARDS[0]!]}
        canManage
        saving
        onOpenSection={jest.fn()}
        onUpdateBoardEstimation={onUpdateBoardEstimation}
      />
    );

    expect(
      getByTestId('task-settings-estimate-b-1').props.onPress
    ).toBeUndefined();
    expect(queryByTestId('estimate-form-sheet')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <TaskSettingsScreen
          scopeKey="u-1:ws-1"
          status="ready"
          estimatesStatus="ready"
          boards={[BOARDS[0]!]}
          canManage
          saving={false}
          onOpenSection={jest.fn()}
          onUpdateBoardEstimation={onUpdateBoardEstimation}
        />
      </ThemeProvider>
    );

    await fireEvent.press(getByTestId('task-settings-estimate-b-1'));
    await fireEvent.press(getByTestId('estimate-form-save'));
    expect(onUpdateBoardEstimation).toHaveBeenCalledWith(
      expect.objectContaining({ boardId: 'b-1', estimationType: 'fibonacci' })
    );
  });

  it('shows standard/extended range previews, updates selected configuration, and resets extendedEstimation on none', async () => {
    const en = getMessages('en');
    const onUpdateBoardEstimation = jest.fn().mockResolvedValue(undefined);
    const screen = await wrap(
      <TaskSettingsScreen
        scopeKey="u-1:ws-1"
        status="ready"
        estimatesStatus="ready"
        boards={BOARDS}
        canManage
        onOpenSection={jest.fn()}
        onUpdateBoardEstimation={onUpdateBoardEstimation}
      />
    );

    await fireEvent.press(screen.getByTestId('task-settings-estimate-b-1'));
    expect(screen.getByTestId('estimate-range-standard')).toBeTruthy();
    expect(screen.getByTestId('estimate-range-extended')).toBeTruthy();
    expect(screen.getByTestId('estimate-selected-preview')).toBeTruthy();
    expect(
      screen.getByText(en.taskEstimatesTypeFibonacciStandardZeroEnabled)
    ).toBeTruthy();
    expect(
      screen.getAllByText(en.taskEstimatesTypeFibonacciExtendedZeroEnabled)
        .length
    ).toBeGreaterThanOrEqual(2);

    await fireEvent.press(screen.getByTestId('estimate-allow-zero'));
    expect(
      screen.getAllByText(en.taskEstimatesTypeFibonacciExtendedZeroDisabled)
        .length
    ).toBeGreaterThanOrEqual(2);

    await fireEvent.press(screen.getByTestId('estimate-form-method'));
    await fireEvent.press(screen.getByText(en.taskEstimatesTypeNoneLabel));

    expect(screen.queryByTestId('estimate-range-extended')).toBeNull();
    expect(screen.queryByTestId('estimate-selected-preview')).toBeNull();

    await fireEvent.press(screen.getByTestId('estimate-form-save'));
    expect(onUpdateBoardEstimation).toHaveBeenCalledWith({
      boardId: 'b-1',
      estimationType: null,
      extendedEstimation: false,
      allowZeroEstimates: false,
      countUnestimatedIssues: false,
    });
  });

  it('surfaces safe error inside estimate sheet on save failure keeping values, prevents double submit, and prompts discard on dirty close and Android back', async () => {
    const en = getMessages('en');
    let rejectSave: ((err: Error) => void) | null = null;
    const onUpdateBoardEstimation = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectSave = reject;
        })
    );

    let activeHandlers: Array<() => boolean | null | undefined> = [];
    const backSpy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_event, handler) => {
        const listener = () =>
          handler({ type: 'hardwareBackPress', timeStamp: 1 }) ?? false;
        activeHandlers.push(listener);
        return {
          remove: jest.fn(() => {
            activeHandlers = activeHandlers.filter((item) => item !== listener);
          }),
        };
      });

    try {
      const screen = await wrap(
        <TaskSettingsScreen
          scopeKey="u-1:ws-1"
          status="ready"
          estimatesStatus="ready"
          boards={BOARDS}
          canManage
          onOpenSection={jest.fn()}
          onUpdateBoardEstimation={onUpdateBoardEstimation}
        />
      );

      await fireEvent.press(screen.getByTestId('task-settings-estimate-b-1'));
      await fireEvent.press(screen.getByTestId('estimate-range-standard'));

      await fireEvent.press(screen.getByTestId('estimate-form-save'));
      await fireEvent.press(screen.getByTestId('estimate-form-save'));
      expect(onUpdateBoardEstimation).toHaveBeenCalledTimes(1);

      await act(async () => {
        rejectSave?.(
          new Error('Board estimation is locked by workspace policy')
        );
        await Promise.resolve();
      });

      expect(screen.getByTestId('estimate-form-save-error')).toBeTruthy();
      expect(
        screen.getByText('Board estimation is locked by workspace policy')
      ).toBeTruthy();
      expect(
        screen.getByTestId('estimate-range-standard').props.accessibilityState
      ).toEqual(expect.objectContaining({ checked: true }));

      // Closing via close button prompts discard confirmation.
      const closeButtons = screen.getAllByLabelText(en.commonClose);
      await fireEvent.press(closeButtons[closeButtons.length - 1]!);
      expect(screen.getByTestId('estimate-form-discard-dialog')).toBeTruthy();
      expect(activeHandlers).toHaveLength(0);

      await fireEvent.press(
        within(screen.getByTestId('estimate-form-discard-dialog')).getByText(
          en.commonCancel
        )
      );
      expect(screen.queryByTestId('estimate-form-discard-dialog')).toBeNull();
      expect(activeHandlers).toHaveLength(1);

      // Android hardware back also prompts discard confirmation.
      await act(async () => {
        activeHandlers[0]?.();
      });
      expect(screen.getByTestId('estimate-form-discard-dialog')).toBeTruthy();

      await fireEvent.press(
        within(screen.getByTestId('estimate-form-discard-dialog')).getByText(
          en.guestDiscardAction
        )
      );
      expect(screen.queryByTestId('estimate-form-sheet')).toBeNull();
    } finally {
      backSpy.mockRestore();
    }
  });

  it('closes open estimation sheet, clears errors, and ignores late errors when scopeKey changes', async () => {
    let rejectSave: ((err: Error) => void) | null = null;
    const onUpdateBoardEstimation = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectSave = reject;
        })
    );

    const screen = await wrap(
      <TaskSettingsScreen
        scopeKey="u-1:ws-1"
        status="ready"
        estimatesStatus="ready"
        boards={BOARDS}
        canManage
        onOpenSection={jest.fn()}
        onUpdateBoardEstimation={onUpdateBoardEstimation}
      />
    );

    await fireEvent.press(screen.getByTestId('task-settings-estimate-b-1'));
    await fireEvent.press(screen.getByTestId('estimate-range-standard'));
    await fireEvent.press(screen.getByTestId('estimate-form-save'));

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <TaskSettingsScreen
          scopeKey="u-1:ws-2"
          status="ready"
          estimatesStatus="ready"
          boards={BOARDS}
          canManage
          onOpenSection={jest.fn()}
          onUpdateBoardEstimation={onUpdateBoardEstimation}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('estimate-form-sheet')).toBeNull();

    await act(async () => {
      rejectSave?.(new Error('Stale workspace error'));
      await Promise.resolve();
    });

    expect(screen.queryByText('Stale workspace error')).toBeNull();
  });

  it('defaults canManage to false and disables board estimation editing offline', async () => {
    const onUpdateBoardEstimation = jest.fn();
    const screen = await wrap(
      <TaskSettingsScreen
        scopeKey="u-1:ws-1"
        status="ready"
        offline
        estimatesStatus="ready"
        boards={BOARDS}
        onOpenSection={jest.fn()}
        onUpdateBoardEstimation={onUpdateBoardEstimation}
      />
    );

    expect(
      screen.getByTestId('task-settings-estimate-b-1').props.onPress
    ).toBeUndefined();
    expect(screen.queryByTestId('estimate-form-sheet')).toBeNull();
    expect(onUpdateBoardEstimation).not.toHaveBeenCalled();
  });

  it('keeps cached settings visible offline on refresh error, renders no-permission without content, and supports VI locale', async () => {
    const en = getMessages('en');
    const vi = getMessages('vi');
    const screen = await wrap(
      <TaskSettingsScreen
        scopeKey="u-1:ws-1"
        status="error"
        offline
        locale="vi"
        estimatesStatus="ready"
        boards={BOARDS}
        onOpenSection={jest.fn()}
      />
    );

    expect(screen.getByTestId('screen-offline-banner')).toBeTruthy();
    expect(screen.getByText(vi.screenOfflineTitle)).toBeTruthy();
    expect(screen.getByText(vi.taskSettingsTitle)).toBeTruthy();
    expect(screen.getByText('Engineering')).toBeTruthy();

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <TaskSettingsScreen
          scopeKey="u-1:ws-1"
          status="ready"
          locale="vi"
          estimatesStatus="error"
          boards={[]}
          onOpenSection={jest.fn()}
          onRetry={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('task-settings-estimates-error')).toBeTruthy();

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <TaskSettingsScreen
          scopeKey="u-1:ws-1"
          status="no-permission"
          estimatesStatus="ready"
          boards={BOARDS}
          canManage
          onOpenSection={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText(en.taskBoardsAccessDeniedTitle)).toBeTruthy();
    expect(screen.queryByText('Engineering')).toBeNull();
    expect(screen.queryByTestId('estimate-form-sheet')).toBeNull();
  });
});
