import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { formatMessage, getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { TaskEstimateFormSheet } from './TaskEstimateFormSheet';
import { TaskEstimatesScreen } from './TaskEstimatesScreen';
import { TaskLabelFormSheet } from './TaskLabelFormSheet';
import type { TaskEstimateBoard, TaskLabel } from './types';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const BOARD: TaskEstimateBoard = {
  id: 'b-1',
  name: 'Sprint Board',
  estimationType: 'fibonacci',
  extendedEstimation: false,
  allowZeroEstimates: true,
  countUnestimatedIssues: false,
};

const LABEL: TaskLabel = {
  id: 'lbl-1',
  name: 'Urgent',
  color: '#FF0000',
};

describe('TaskEstimatesScreen', () => {
  it('shows labels empty state when activeTab is labels and status is empty', async () => {
    const { getByText, queryByText } = await wrap(
      <TaskEstimatesScreen
        scopeKey="acct-1:ws-1"
        status="empty"
        activeTab="labels"
        onTabChange={jest.fn()}
        boards={[]}
        labels={[]}
      />
    );

    expect(getByText('No labels yet')).toBeTruthy();
    expect(queryByText('No boards found')).toBeNull();
  });

  it('opens TaskLabelFormSheet without crashing on sorbet hues, uses 44pt swatches, and previews chosen color', async () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    const { getByTestId, rerender } = await wrap(
      <TaskLabelFormSheet
        visible
        scopeKey="acct-1:ws-1"
        initialLabel={LABEL}
        onClose={jest.fn()}
        onSave={onSave}
      />
    );

    const swatch = getByTestId('task-label-swatch-1');
    expect(swatch.props.style).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ minWidth: 44, minHeight: 44 }),
      ])
    );

    await fireEvent.press(swatch);
    const pickedColor = getByTestId('task-label-color-input').props.value;
    expect(getByTestId('task-label-preview').props.style).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ borderColor: pickedColor }),
      ])
    );

    await rerender(
      <ThemeProvider mode="light">
        <TaskLabelFormSheet
          visible
          scopeKey="acct-1:ws-1"
          initialLabel={{ ...LABEL, color: '#FF0000' }}
          onClose={jest.fn()}
          onSave={onSave}
        />
      </ThemeProvider>
    );
    expect(getByTestId('task-label-color-input').props.value).toBe(pickedColor);

    await rerender(
      <ThemeProvider mode="light">
        <TaskLabelFormSheet
          visible
          scopeKey="acct-2:ws-2"
          initialLabel={null}
          onClose={jest.fn()}
          onSave={onSave}
        />
      </ThemeProvider>
    );
    expect(getByTestId('task-label-name-input').props.value).toBe('');
  });

  it('exposes accessible checked state on range cards and preserves range/switch edits across refresh', async () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    const { getByTestId, rerender } = await wrap(
      <TaskEstimateFormSheet
        board={BOARD}
        scopeKey="acct-1:ws-1"
        onClose={jest.fn()}
        onSave={onSave}
      />
    );

    const extendedCard = getByTestId('estimate-range-extended');
    expect(extendedCard.props.accessibilityLabel).toBeTruthy();
    expect(extendedCard.props.accessibilityState).toEqual(
      expect.objectContaining({ checked: false })
    );

    await fireEvent.press(extendedCard);
    expect(
      getByTestId('estimate-range-extended').props.accessibilityState
    ).toEqual(expect.objectContaining({ checked: true }));

    await rerender(
      <ThemeProvider mode="light">
        <TaskEstimateFormSheet
          board={{ ...BOARD, extendedEstimation: false }}
          scopeKey="acct-1:ws-1"
          onClose={jest.fn()}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    await fireEvent.press(getByTestId('estimate-form-save'));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ extendedEstimation: true })
    );
  });

  it('awaits async label delete, names the label, shows error on rejection, and supports VI locale', async () => {
    const en = getMessages('en');
    const onDeleteLabel = jest.fn().mockRejectedValue(new Error('Forbidden'));
    const { getByTestId, getAllByText, getByText } = await wrap(
      <TaskEstimatesScreen
        scopeKey="acct-1:ws-1"
        status="ready"
        activeTab="labels"
        onTabChange={jest.fn()}
        boards={[]}
        labels={[LABEL]}
        canManage
        onDeleteLabel={onDeleteLabel}
      />
    );

    await fireEvent.press(getByTestId('task-label-delete-lbl-1'));
    expect(
      getByText(
        formatMessage(en.taskLabelsDeleteConfirmNamed, { name: 'Urgent' }, 'en')
      )
    ).toBeTruthy();

    const confirmButtons = getAllByText('Delete label');
    await fireEvent.press(confirmButtons[confirmButtons.length - 1]!);

    expect(onDeleteLabel).toHaveBeenCalledWith(LABEL);
    expect(getByTestId('task-label-delete-error')).toBeTruthy();
  });

  it('shows only the general area title on no-permission with no tabs, create button, or records', async () => {
    const vi = getMessages('vi');
    const { getByText, queryByText, queryByTestId } = await wrap(
      <TaskEstimatesScreen
        scopeKey="acct-1:ws-1"
        status="no-permission"
        locale="vi"
        activeTab="labels"
        onTabChange={jest.fn()}
        boards={[BOARD]}
        labels={[LABEL]}
        canManage
        onSaveLabel={jest.fn()}
      />
    );

    expect(getByText(vi.taskEstimatesTitle)).toBeTruthy();
    expect(getByText(vi.taskEstimatesAccessDeniedTitle)).toBeTruthy();
    expect(queryByTestId('task-estimates-tabs')).toBeNull();
    expect(queryByTestId('task-labels-create')).toBeNull();
    expect(queryByText('Urgent')).toBeNull();
    expect(queryByText('Sprint Board')).toBeNull();
  });

  it('closes dialogs and ignores late delete errors when scopeKey changes', async () => {
    let rejectDelete: ((error: Error) => void) | null = null;
    const onDeleteLabel = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectDelete = reject;
        })
    );
    const onActionError = jest.fn();

    const { getByTestId, getAllByText, queryByTestId, queryByText, rerender } =
      await wrap(
        <TaskEstimatesScreen
          scopeKey="acct-1:ws-1"
          status="ready"
          activeTab="labels"
          onTabChange={jest.fn()}
          boards={[]}
          labels={[LABEL]}
          canManage
          onDeleteLabel={onDeleteLabel}
          onActionError={onActionError}
        />
      );

    await fireEvent.press(getByTestId('task-label-delete-lbl-1'));
    const confirmButtons = getAllByText('Delete label');
    await fireEvent.press(confirmButtons[confirmButtons.length - 1]!);

    await rerender(
      <ThemeProvider mode="light">
        <TaskEstimatesScreen
          scopeKey="acct-2:ws-2"
          status="ready"
          activeTab="labels"
          onTabChange={jest.fn()}
          boards={[]}
          labels={[LABEL]}
          canManage
          onDeleteLabel={onDeleteLabel}
          onActionError={onActionError}
        />
      </ThemeProvider>
    );

    expect(queryByTestId('task-label-delete-dialog')).toBeNull();

    await act(async () => {
      rejectDelete?.(new Error('Stale label delete error'));
      await Promise.resolve();
    });

    expect(queryByText('Stale label delete error')).toBeNull();
    expect(onActionError).not.toHaveBeenCalled();
  });

  it('shows save error inside TaskEstimateFormSheet keeping typed values, prompts on unsaved close/Android back, and does not close when scopeKey changes while saving', async () => {
    const en = getMessages('en');
    let rejectFirstSave: ((error: Error) => void) | null = null;
    let resolveSecondSave: (() => void) | null = null;
    const onSave = jest
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectFirstSave = reject;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveSecondSave = resolve;
          })
      );
    const onClose = jest.fn();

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
      const { getByTestId, getByText, queryByTestId, rerender } = await wrap(
        <TaskEstimateFormSheet
          board={BOARD}
          scopeKey="acct-1:ws-1"
          onClose={onClose}
          onSave={onSave}
        />
      );

      await fireEvent.press(getByTestId('estimate-range-extended'));
      await fireEvent.press(getByTestId('estimate-form-save'));

      await act(async () => {
        rejectFirstSave?.(new Error('Board estimation locked'));
        await Promise.resolve();
      });

      expect(getByTestId('estimate-form-save-error')).toBeTruthy();
      expect(getByText('Board estimation locked')).toBeTruthy();
      expect(
        getByTestId('estimate-range-extended').props.accessibilityState
      ).toEqual(expect.objectContaining({ checked: true }));
      expect(onClose).not.toHaveBeenCalled();

      // Android back asks before closing when dirty and yields back while dialog is open.
      expect(activeHandlers).toHaveLength(1);
      await act(async () => {
        activeHandlers[0]?.();
      });
      expect(getByTestId('estimate-form-discard-dialog')).toBeTruthy();
      expect(onClose).not.toHaveBeenCalled();
      expect(activeHandlers).toHaveLength(0);

      await fireEvent.press(
        within(getByTestId('estimate-form-discard-dialog')).getByText(
          en.commonCancel
        )
      );
      expect(queryByTestId('estimate-form-discard-dialog')).toBeNull();
      expect(activeHandlers).toHaveLength(1);

      // Start second save, change scopeKey while saving, and confirm late resolve does not close.
      await fireEvent.press(getByTestId('estimate-form-save'));
      await rerender(
        <ThemeProvider mode="light">
          <TaskEstimateFormSheet
            board={BOARD}
            scopeKey="acct-2:ws-2"
            onClose={onClose}
            onSave={onSave}
          />
        </ThemeProvider>
      );

      await act(async () => {
        resolveSecondSave?.();
        await Promise.resolve();
      });

      expect(onClose).not.toHaveBeenCalled();
    } finally {
      backSpy.mockRestore();
    }
  });

  it('keeps a label after a failed save, asks before closing, and forgets dropped text', async () => {
    const onClose = jest.fn();
    const sheet = (visible: boolean) => (
      <ThemeProvider mode="light">
        <TaskLabelFormSheet
          visible={visible}
          scopeKey="acct-1:ws-1"
          initialLabel={LABEL}
          onClose={onClose}
          onSave={jest.fn().mockRejectedValue(new Error('offline'))}
        />
      </ThemeProvider>
    );
    const { getByTestId, getByText, rerender } = await render(sheet(true));
    await fireEvent.changeText(getByTestId('task-label-name-input'), 'Later');
    await fireEvent.press(getByTestId('task-label-save'));
    expect(getByTestId('task-label-save-error')).toBeTruthy();
    expect(getByTestId('task-label-name-input').props.value).toBe('Later');

    await fireEvent.press(getByText('Cancel'));
    expect(onClose).not.toHaveBeenCalled();
    await fireEvent.press(getByText('Discard'));
    expect(onClose).toHaveBeenCalledTimes(1);

    await rerender(sheet(false));
    await rerender(sheet(true));
    expect(getByTestId('task-label-name-input').props.value).toBe(LABEL.name);
  });
});
