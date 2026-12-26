import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { BoardFormSheet } from './BoardFormSheet';
import type { BoardFormRecord } from './boardFormTypes';

const existingBoard: BoardFormRecord = {
  id: 'board-1',
  name: 'Product Roadmap',
  icon: 'Kanban',
  wsId: 'ws-1',
  ticketPrefix: 'PROD',
  archived: false,
  estimationType: 'fibonacci',
  extendedEstimation: true,
  customTag: 'preserve-me',
};

describe('BoardFormSheet', () => {
  test('validates required trimmed name with 255 char cap, picks searchable icon, and submits on create', async () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    const onClose = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <BoardFormSheet
          visible
          scopeKey="acc-1:ws-1"
          canCreate
          canEdit
          onClose={onClose}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    expect(screen.getAllByText('Create board').length).toBeGreaterThan(0);
    expect(screen.getByTestId('board-form-name').props.maxLength).toBe(255);

    // Whitespace-only name is rejected and keeps sheet open.
    await fireEvent.changeText(screen.getByTestId('board-form-name'), '   ');
    await fireEvent.press(screen.getByTestId('board-form-submit'));
    expect(screen.getByText('Board name is required')).toBeOnTheScreen();
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    // Pick icon via searchable icon picker, including empty search result.
    await fireEvent.press(screen.getByTestId('board-form-icon-trigger'));
    await fireEvent.changeText(
      screen.getByTestId('board-icon-picker-search'),
      'no-such-icon-xyz'
    );
    expect(screen.getByText('No icons found')).toBeOnTheScreen();

    await fireEvent.changeText(
      screen.getByTestId('board-icon-picker-search'),
      'rock'
    );
    await fireEvent.press(screen.getByTestId('board-icon-option-Rocket'));
    expect(screen.getByText('Rocket')).toBeOnTheScreen();

    // Valid name submits trimmed value and closes.
    await fireEvent.changeText(
      screen.getByTestId('board-form-name'),
      '  Sprint 1  '
    );
    await fireEvent.press(screen.getByTestId('board-form-submit'));

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith({
      name: 'Sprint 1',
      icon: 'Rocket',
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('sends only id, name, and icon on edit without archived or unknown fields, and shows and clears an unlisted icon', async () => {
    const onSave = jest.fn().mockResolvedValue(undefined);
    const onClose = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <BoardFormSheet
          visible
          scopeKey="acc-1:ws-1"
          canCreate={false}
          canEdit
          initialBoard={{ ...existingBoard, icon: 'UnknownLegacyIcon' }}
          onClose={onClose}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    // Unlisted icon is shown instead of the empty placeholder and can be cleared.
    expect(screen.getByText('UnknownLegacyIcon')).toBeOnTheScreen();
    expect(screen.queryByText('Select icon')).toBeNull();
    expect(screen.getByTestId('board-form-icon-clear')).toBeOnTheScreen();

    await fireEvent.changeText(
      screen.getByTestId('board-form-name'),
      'Roadmap Q2'
    );
    await fireEvent.press(screen.getByTestId('board-form-submit'));

    expect(onSave).toHaveBeenCalledTimes(1);
    const saved = onSave.mock.calls[0][0];
    expect(saved).toEqual({
      id: 'board-1',
      name: 'Roadmap Q2',
      icon: 'UnknownLegacyIcon',
    });
    expect('archived' in saved).toBe(false);
    expect('wsId' in saved).toBe(false);
    expect('customTag' in saved).toBe(false);

    // Saved values become the new baseline: leaving does not prompt discard.
    await fireEvent.press(screen.getByTestId('board-form-cancel'));
    expect(screen.queryByTestId('board-form-discard-dialog')).toBeNull();

    // Clearing the unlisted icon emits icon: null.
    await fireEvent.press(screen.getByTestId('board-form-icon-clear'));
    expect(screen.getByText('Select icon')).toBeOnTheScreen();
    expect(screen.queryByTestId('board-form-icon-clear')).toBeNull();
    await fireEvent.press(screen.getByTestId('board-form-submit'));
    expect(onSave).toHaveBeenLastCalledWith({
      id: 'board-1',
      name: 'Roadmap Q2',
      icon: null,
    });
  });

  test('keeps typed edits and still asks on leave during a transient loading reload with null board', async () => {
    const onClose = jest.fn();
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <BoardFormSheet
          visible
          scopeKey="acc-1:ws-1"
          canCreate={false}
          canEdit
          status="ready"
          initialBoard={existingBoard}
          onClose={onClose}
          onSave={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      screen.getByTestId('board-form-name'),
      'Typed before reload'
    );

    // Transient reload passes status="loading" and initialBoard={null}.
    await rerender(
      <ThemeProvider reducedMotion>
        <BoardFormSheet
          visible
          scopeKey="acc-1:ws-1"
          canCreate={false}
          canEdit
          status="loading"
          initialBoard={null}
          onClose={onClose}
          onSave={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(onClose).not.toHaveBeenCalled();

    // Leaving during the transient reload still asks before discarding edits.
    await fireEvent.press(screen.getAllByLabelText('Close')[0]!);
    expect(screen.getByText('Discard changes?')).toBeOnTheScreen();
    expect(onClose).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Keep editing'));

    // Reload finishes with the same board: typed name survives and untouched icon updates.
    await rerender(
      <ThemeProvider reducedMotion>
        <BoardFormSheet
          visible
          scopeKey="acc-1:ws-1"
          canCreate={false}
          canEdit
          status="ready"
          initialBoard={{
            ...existingBoard,
            name: 'Server Renamed',
            icon: 'Rocket',
          }}
          onClose={onClose}
          onSave={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('board-form-name').props.value).toBe(
      'Typed before reload'
    );
    expect(screen.getByText('Rocket')).toBeOnTheScreen();
  });

  test('locks double submit and keeps form open with typed text on failed save', async () => {
    let rejectSave!: (error: Error) => void;
    const onSave = jest.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectSave = reject;
        })
    );
    const onSaveError = jest.fn();
    const onClose = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <BoardFormSheet
          visible
          scopeKey="acc-1:ws-1"
          canCreate
          canEdit
          onClose={onClose}
          onSave={onSave}
          onSaveError={onSaveError}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      screen.getByTestId('board-form-name'),
      'Release Board'
    );
    await fireEvent.press(screen.getByTestId('board-form-submit'));
    await fireEvent.press(screen.getByTestId('board-form-submit'));
    expect(onSave).toHaveBeenCalledTimes(1);

    await act(async () => {
      rejectSave(new Error('Server unavailable'));
      await Promise.resolve();
    });

    expect(onClose).not.toHaveBeenCalled();
    expect(onSaveError).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('board-form-submit-error')).toBeOnTheScreen();
    expect(screen.getByText('Server unavailable')).toBeOnTheScreen();
    expect(screen.getByTestId('board-form-name').props.value).toBe(
      'Release Board'
    );
  });

  test('asks before discarding unsaved edits on cancel, after Done, and on Android back', async () => {
    const listeners: (() => boolean)[] = [];
    const addListenerSpy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_event, handler) => {
        const listener = () =>
          handler({ type: 'hardwareBackPress', timeStamp: 1 }) ?? false;
        listeners.push(listener);
        return {
          remove: () => {
            const idx = listeners.indexOf(listener);
            if (idx >= 0) listeners.splice(idx, 1);
          },
        };
      });

    const onClose = jest.fn();
    const onSave = jest.fn();

    await render(
      <ThemeProvider reducedMotion>
        <BoardFormSheet
          visible
          scopeKey="acc-1:ws-1"
          canCreate
          canEdit
          onClose={onClose}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    // Typing whitespace and pressing keyboard Done keeps sheet open and dirty.
    const input = screen.getByTestId('board-form-name');
    await fireEvent.changeText(input, '   ');
    await fireEvent(input, 'submitEditing');
    expect(screen.getByText('Board name is required')).toBeOnTheScreen();
    expect(onSave).not.toHaveBeenCalled();

    // Android hardware back prompts discard confirmation.
    await act(async () => {
      listeners[listeners.length - 1]?.();
    });
    expect(screen.getByText('Discard changes?')).toBeOnTheScreen();
    expect(onClose).not.toHaveBeenCalled();

    // Keep editing closes dialog and keeps draft.
    await fireEvent.press(screen.getByText('Keep editing'));
    expect(screen.getByTestId('board-form-name').props.value).toBe('   ');

    // Cancel prompts again; Discard closes sheet.
    await fireEvent.press(screen.getByTestId('board-form-cancel'));
    expect(screen.getByText('Discard changes?')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Discard'));
    expect(onClose).toHaveBeenCalledTimes(1);

    addListenerSpy.mockRestore();
  });

  test('keeps touched fields and updates untouched fields when fresh board data arrives', async () => {
    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <BoardFormSheet
          visible
          scopeKey="acc-1:ws-1"
          canCreate
          canEdit
          initialBoard={existingBoard}
          onClose={jest.fn()}
          onSave={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      screen.getByTestId('board-form-name'),
      'Local Edit'
    );

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardFormSheet
          visible
          scopeKey="acc-1:ws-1"
          canCreate
          canEdit
          initialBoard={{
            ...existingBoard,
            name: 'Server Renamed',
            icon: 'Rocket',
          }}
          onClose={jest.fn()}
          onSave={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('board-form-name').props.value).toBe(
      'Local Edit'
    );
    expect(screen.getByText('Rocket')).toBeOnTheScreen();
  });

  test('resets to empty, closes sheet, and ignores late saves when scopeKey or board changes', async () => {
    let resolveSave!: () => void;
    const onSave = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );
    const onClose = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <BoardFormSheet
          visible
          scopeKey="acc-1:ws-1"
          canCreate
          canEdit
          initialBoard={existingBoard}
          onClose={onClose}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      screen.getByTestId('board-form-name'),
      'Unsaved Workspace 1'
    );
    await fireEvent.press(screen.getByTestId('board-form-submit'));
    expect(onSave).toHaveBeenCalledTimes(1);

    // Switch account/workspace while open and in-flight.
    await rerender(
      <ThemeProvider reducedMotion>
        <BoardFormSheet
          visible
          scopeKey="acc-2:ws-2"
          canCreate
          canEdit
          initialBoard={existingBoard}
          onClose={onClose}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    // Sheet closed on scope switch and stale board values were dropped.
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('board-form-name').props.value).toBe('');

    // Late resolution from previous scope does not trigger a second close.
    await act(async () => {
      resolveSave();
      await Promise.resolve();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('gates create and edit separately via canCreate and canEdit, and renders all states and Vietnamese locale', async () => {
    const onRetry = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <BoardFormSheet
          visible
          scopeKey="acc-1:ws-1"
          canCreate
          canEdit
          status="loading"
          onClose={jest.fn()}
          onSave={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('board-form-submit')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardFormSheet
          visible
          scopeKey="acc-1:ws-1"
          canCreate
          canEdit
          status="error"
          onRetry={onRetry}
          onClose={jest.fn()}
          onSave={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByText("Couldn't load boards right now")
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardFormSheet
          visible
          scopeKey="acc-1:ws-1"
          canCreate
          canEdit
          status="empty"
          onClose={jest.fn()}
          onSave={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('board-form-empty')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardFormSheet
          visible
          scopeKey="acc-1:ws-1"
          canCreate={false}
          canEdit
          status="ready"
          offline
          initialBoard={existingBoard}
          onClose={jest.fn()}
          onSave={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('board-form-offline-banner')).toBeOnTheScreen();
    expect(screen.getByTestId('board-form-submit')).toBeOnTheScreen();

    // Denying create while allowing edit blocks create mode.
    await rerender(
      <ThemeProvider reducedMotion>
        <BoardFormSheet
          visible
          scopeKey="acc-1:ws-1"
          canCreate={false}
          canEdit
          status="ready"
          initialBoard={null}
          onClose={jest.fn()}
          onSave={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Boards')).toBeOnTheScreen();
    expect(screen.getByText('Access restricted')).toBeOnTheScreen();
    expect(screen.queryByTestId('board-form-submit')).toBeNull();

    // Denying edit while allowing create hides record title, fields, and buttons.
    await rerender(
      <ThemeProvider reducedMotion>
        <BoardFormSheet
          visible
          scopeKey="acc-1:ws-1"
          canCreate
          canEdit={false}
          status="ready"
          initialBoard={existingBoard}
          onClose={jest.fn()}
          onSave={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Boards')).toBeOnTheScreen();
    expect(screen.getByText('Access restricted')).toBeOnTheScreen();
    expect(screen.queryByText('Product Roadmap')).toBeNull();
    expect(screen.queryByTestId('board-form-submit')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <BoardFormSheet
          visible
          scopeKey="acc-1:ws-1"
          canCreate
          canEdit
          status="ready"
          locale="vi"
          initialBoard={null}
          onClose={jest.fn()}
          onSave={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Tên bảng')).toBeOnTheScreen();
    expect(screen.getByText('Biểu tượng bảng')).toBeOnTheScreen();
  });
});
