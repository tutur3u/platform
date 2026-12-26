import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { TaskInitiativeFormScreen } from './TaskInitiativeFormScreen';
import type { TaskInitiativeSummary } from './types';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const INITIATIVE: TaskInitiativeSummary = {
  id: 'init-1',
  name: 'Q4 Reliability',
  status: 'active',
  projectsCount: 1,
  linkedProjects: [],
};

describe('TaskInitiativeFormScreen', () => {
  it('preserves status edits across refresh and clears state on scopeKey change', async () => {
    const onSave = jest.fn();
    const { getByTestId, queryByTestId, rerender } = await wrap(
      <TaskInitiativeFormScreen
        status="ready"
        scopeKey="acct-1:ws-1"
        initialInitiative={INITIATIVE}
        onSave={onSave}
      />
    );

    await fireEvent.changeText(
      getByTestId('initiative-form-name'),
      'Q4 Updated'
    );
    await rerender(
      <ThemeProvider mode="light">
        <TaskInitiativeFormScreen
          status="ready"
          scopeKey="acct-1:ws-1"
          initialInitiative={{ ...INITIATIVE, name: 'Server Name' }}
          onSave={onSave}
        />
      </ThemeProvider>
    );
    expect(getByTestId('initiative-form-name').props.value).toBe('Q4 Updated');

    await rerender(
      <ThemeProvider mode="light">
        <TaskInitiativeFormScreen
          status="ready"
          scopeKey="acct-2:ws-2"
          canManage={false}
          initialInitiative={null}
          onSave={onSave}
        />
      </ThemeProvider>
    );
    expect(getByTestId('initiative-form-name').props.value).toBe('');
    expect(queryByTestId('initiative-form-save')).toBeNull();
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
          <TaskInitiativeFormScreen
            status="ready"
            scopeKey="acct-1:ws-1"
            initialInitiative={INITIATIVE}
            onSave={jest.fn()}
            onBack={onBack}
          />
        );

      await fireEvent.changeText(
        getByTestId('initiative-form-name'),
        'Q4 Reliability Next'
      );

      await fireEvent.press(getByLabelText(en.navBack));
      expect(getByTestId('initiative-form-discard-dialog')).toBeTruthy();
      expect(onBack).not.toHaveBeenCalled();
      expect(activeHandlers).toHaveLength(0);

      await fireEvent.press(getByText(en.commonCancel));
      expect(queryByTestId('initiative-form-discard-dialog')).toBeNull();
      expect(activeHandlers).toHaveLength(1);

      await act(async () => {
        activeHandlers[0]?.();
      });
      expect(getByTestId('initiative-form-discard-dialog')).toBeTruthy();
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
      <TaskInitiativeFormScreen
        status="ready"
        scopeKey="acct-1:ws-1"
        initialInitiative={INITIATIVE}
        onSave={onSave}
        onSaveError={onSaveError}
        onBack={jest.fn()}
      />
    );

    await fireEvent.changeText(getByTestId('initiative-form-name'), 'Edited');
    await fireEvent.press(getByLabelText(en.navBack));
    expect(getByTestId('initiative-form-discard-dialog')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <TaskInitiativeFormScreen
          status="ready"
          scopeKey="acct-2:ws-2"
          initialInitiative={INITIATIVE}
          onSave={onSave}
          onSaveError={onSaveError}
          onBack={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(queryByTestId('initiative-form-discard-dialog')).toBeNull();
    expect(getByTestId('initiative-form-name').props.value).toBe(
      'Q4 Reliability'
    );

    await fireEvent.press(getByTestId('initiative-form-save'));
    await rerender(
      <ThemeProvider mode="light">
        <TaskInitiativeFormScreen
          status="ready"
          scopeKey="acct-3:ws-3"
          initialInitiative={null}
          onSave={onSave}
          onSaveError={onSaveError}
          onBack={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(getByTestId('initiative-form-name').props.value).toBe('');

    await act(async () => {
      rejectSave?.(new Error('Stale initiative save error'));
      await Promise.resolve();
    });

    expect(queryByText('Stale initiative save error')).toBeNull();
    expect(onSaveError).not.toHaveBeenCalled();
  });
});
