import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { TaskProjectFormScreen } from './TaskProjectFormScreen';
import type { TaskProjectSummary } from './types';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const PROJECT: TaskProjectSummary = {
  id: 'proj-1',
  name: 'Mobile Rewrite',
  status: 'in_progress',
  priority: 'high',
  healthStatus: 'on_track',
  leadId: 'user-1',
  startDate: '2026-05-10',
  endDate: '2026-05-20',
  archived: false,
  tasksCount: 5,
  completedTasksCount: 2,
  linkedTasks: [],
};

describe('TaskProjectFormScreen', () => {
  it('hydrates existing leadId when workspaceUsers arrives after initial mount', async () => {
    const onSave = jest.fn();
    const { getByTestId, rerender } = await wrap(
      <TaskProjectFormScreen
        status="ready"
        scopeKey="acct-1:ws-1"
        initialProject={PROJECT}
        workspaceUsers={[]}
        onSave={onSave}
      />
    );

    await rerender(
      <ThemeProvider mode="light">
        <TaskProjectFormScreen
          status="ready"
          scopeKey="acct-1:ws-1"
          initialProject={PROJECT}
          workspaceUsers={[{ id: 'user-1', displayName: 'Alice' }]}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    await fireEvent.press(getByTestId('project-form-save'));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'proj-1',
        leadId: 'user-1',
      })
    );
  });

  it('clamps endDate >= startDate, preserves switch edits across refresh, and resets on scopeKey change', async () => {
    const onSave = jest.fn();
    const onPickDate = jest.fn((field, _current, apply) => {
      apply(field === 'endDate' ? '2026-05-01' : '2026-05-10');
    });

    const { getByTestId, rerender } = await wrap(
      <TaskProjectFormScreen
        status="ready"
        scopeKey="acct-1:ws-1"
        initialProject={PROJECT}
        workspaceUsers={[{ id: 'user-1', displayName: 'Alice' }]}
        onPickDate={onPickDate}
        onSave={onSave}
      />
    );

    await fireEvent.press(getByTestId('project-form-end-date'));
    await fireEvent.press(getByTestId('project-form-archived'));

    await rerender(
      <ThemeProvider mode="light">
        <TaskProjectFormScreen
          status="ready"
          scopeKey="acct-1:ws-1"
          initialProject={{ ...PROJECT, archived: false }}
          workspaceUsers={[{ id: 'user-1', displayName: 'Alice' }]}
          onPickDate={onPickDate}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    await fireEvent.press(getByTestId('project-form-save'));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        startDate: '2026-05-10',
        endDate: '2026-05-10',
        archived: true,
      })
    );

    await rerender(
      <ThemeProvider mode="light">
        <TaskProjectFormScreen
          status="ready"
          scopeKey="acct-2:ws-2"
          canManage={false}
          initialProject={null}
          workspaceUsers={[]}
          onSave={onSave}
        />
      </ThemeProvider>
    );
    expect(getByTestId('project-form-name').props.value).toBe('');
    expect(getByTestId('project-form-name').props.editable).toBe(false);
  });

  it('asks before leaving with unsaved changes on header back and Android back and yields while discard dialog is open', async () => {
    const en = getMessages('en');
    const onBack = jest.fn();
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
      const { getByTestId, getByLabelText, getByText, queryByTestId } =
        await wrap(
          <TaskProjectFormScreen
            status="ready"
            scopeKey="acct-1:ws-1"
            initialProject={PROJECT}
            workspaceUsers={[{ id: 'user-1', displayName: 'Alice' }]}
            onSave={jest.fn()}
            onBack={onBack}
          />
        );

      await fireEvent.changeText(
        getByTestId('project-form-name'),
        'Mobile Rewrite v2'
      );

      // Header back opens discard dialog instead of leaving immediately.
      await fireEvent.press(getByLabelText(en.navBack));
      expect(getByTestId('project-form-discard-dialog')).toBeTruthy();
      expect(onBack).not.toHaveBeenCalled();
      // While the discard dialog is open, the form yields Android back to the dialog.
      expect(activeHandlers).toHaveLength(0);

      await fireEvent.press(getByText(en.commonCancel));
      expect(queryByTestId('project-form-discard-dialog')).toBeNull();
      expect(activeHandlers).toHaveLength(1);

      // Android hardware back also opens the discard dialog.
      await act(async () => {
        activeHandlers[0]?.();
      });
      expect(getByTestId('project-form-discard-dialog')).toBeTruthy();
      expect(onBack).not.toHaveBeenCalled();

      await fireEvent.press(getByText(en.guestDiscardAction));
      expect(onBack).toHaveBeenCalledTimes(1);
    } finally {
      backSpy.mockRestore();
    }
  });

  it('closes discard dialog, drops draft, and ignores late save errors when scopeKey changes', async () => {
    const en = getMessages('en');
    let rejectSave: ((error: Error) => void) | null = null;
    const onSave = jest.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectSave = reject;
        })
    );
    const onSaveError = jest.fn();

    const {
      getByTestId,
      getByLabelText,
      queryByTestId,
      queryByText,
      rerender,
    } = await wrap(
      <TaskProjectFormScreen
        status="ready"
        scopeKey="acct-1:ws-1"
        initialProject={PROJECT}
        workspaceUsers={[{ id: 'user-1', displayName: 'Alice' }]}
        onSave={onSave}
        onSaveError={onSaveError}
        onBack={jest.fn()}
      />
    );

    await fireEvent.changeText(getByTestId('project-form-name'), 'Edited');
    await fireEvent.press(getByLabelText(en.navBack));
    expect(getByTestId('project-form-discard-dialog')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <TaskProjectFormScreen
          status="ready"
          scopeKey="acct-2:ws-2"
          initialProject={PROJECT}
          workspaceUsers={[{ id: 'user-1', displayName: 'Alice' }]}
          onSave={onSave}
          onSaveError={onSaveError}
          onBack={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(queryByTestId('project-form-discard-dialog')).toBeNull();
    expect(getByTestId('project-form-name').props.value).toBe('Mobile Rewrite');

    await fireEvent.press(getByTestId('project-form-save'));
    await rerender(
      <ThemeProvider mode="light">
        <TaskProjectFormScreen
          status="ready"
          scopeKey="acct-3:ws-3"
          initialProject={null}
          workspaceUsers={[]}
          onSave={onSave}
          onSaveError={onSaveError}
          onBack={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(getByTestId('project-form-name').props.value).toBe('');

    await act(async () => {
      rejectSave?.(new Error('Stale project save error'));
      await Promise.resolve();
    });

    expect(queryByText('Stale project save error')).toBeNull();
    expect(onSaveError).not.toHaveBeenCalled();
  });
});
