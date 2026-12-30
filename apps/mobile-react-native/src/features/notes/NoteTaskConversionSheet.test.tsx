import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { NoteTaskConversionSheet } from './NoteTaskConversionSheet';
import type {
  NoteChecklistLine,
  NoteTaskBoardOption,
  NoteTaskCreatePayload,
  NoteTaskListOption,
} from './partsTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const NOTE_BODY = [
  'Sprint planning',
  '- [ ] Buy cables',
  '- [ ] Book venue',
  'Keep this summary line',
].join('\n');

const BOARDS: NoteTaskBoardOption[] = [{ id: 'board-1', name: 'Launch board' }];

const LISTS: NoteTaskListOption[] = [
  { id: 'list-1', boardId: 'board-1', name: 'To do' },
];

describe('NoteTaskConversionSheet', () => {
  it('renders nothing and calls nothing when locked is true', async () => {
    const onCreateTask = jest.fn();

    const { toJSON, queryByText } = await wrap(
      <NoteTaskConversionSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked
        replacesConvertedLines={false}
        status="ready"
        canViewBoards
        canCreateTasks
        noteBody={NOTE_BODY}
        boards={BOARDS}
        lists={LISTS}
        onCreateTask={onCreateTask}
        onClose={jest.fn()}
      />
    );

    expect(toJSON()).toBeNull();
    expect(queryByText('Convert to task')).toBeNull();
    expect(queryByText('Buy cables')).toBeNull();
    expect(onCreateTask).not.toHaveBeenCalled();
  });

  it('returns line text, place, and created task id without changing noteBody, and shows replacement notice only when host says it replaces lines', async () => {
    const onCreateTask = jest
      .fn()
      .mockResolvedValueOnce('task-101')
      .mockResolvedValueOnce('task-102');
    const onComplete = jest.fn();

    const { getByTestId, getByText, queryByText } = await wrap(
      <NoteTaskConversionSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        replacesConvertedLines={false}
        status="ready"
        canViewBoards
        canCreateTasks
        noteBody={NOTE_BODY}
        boards={BOARDS}
        lists={LISTS}
        onCreateTask={onCreateTask}
        onComplete={onComplete}
        onClose={jest.fn()}
      />
    );

    expect(getByTestId('note-task-conversion-preview')).toBeTruthy();
    expect(getByTestId('note-task-conversion-destination')).toBeTruthy();
    expect(getByText('Destination: Launch board · To do')).toBeTruthy();
    expect(
      queryByText('The converted line is replaced with a link to the task.')
    ).toBeNull();

    await fireEvent.press(getByTestId('note-task-create-submit'));

    expect(onCreateTask).toHaveBeenCalledTimes(2);
    expect(onCreateTask.mock.calls[0]?.[0]).toEqual({
      name: 'Buy cables',
      listId: 'list-1',
    });
    expect(onCreateTask.mock.calls[1]?.[0]).toEqual({
      name: 'Book venue',
      listId: 'list-1',
    });
    expect(onComplete).toHaveBeenCalledWith(
      expect.objectContaining({
        boardId: 'board-1',
        boardName: 'Launch board',
        listId: 'list-1',
        listName: 'To do',
        noteBody: NOTE_BODY,
        results: [
          expect.objectContaining({
            lineIndex: 1,
            start: 16,
            length: 16,
            rawLine: '- [ ] Buy cables',
            text: 'Buy cables',
            status: 'created',
            taskId: 'task-101',
          }),
          expect.objectContaining({
            lineIndex: 2,
            start: 33,
            length: 16,
            rawLine: '- [ ] Book venue',
            text: 'Book venue',
            status: 'created',
            taskId: 'task-102',
          }),
        ],
      })
    );
    expect(getByTestId('note-task-conversion-results')).toBeTruthy();
    expect(getByText('2 of 2 tasks created')).toBeTruthy();
    expect(
      queryByText('The converted line is replaced with a link to the task.')
    ).toBeNull();
  });

  it('shows replacement notice when replacesConvertedLines is true', async () => {
    const { getByText } = await wrap(
      <NoteTaskConversionSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        replacesConvertedLines
        status="ready"
        canViewBoards
        canCreateTasks
        noteBody={NOTE_BODY}
        boards={BOARDS}
        lists={LISTS}
        onCreateTask={jest.fn()}
        onClose={jest.fn()}
      />
    );
    expect(
      getByText('The converted line is replaced with a link to the task.')
    ).toBeTruthy();
  });

  it('never creates the same tasks twice on a double tap or after partial failure retry, and reports exact per-line outcomes', async () => {
    let resolveFirst!: (id: string) => void;
    let attempt = 0;
    const onCreateTask = jest.fn(
      (_payload: NoteTaskCreatePayload, _line: NoteChecklistLine) => {
        attempt += 1;
        if (attempt === 1) {
          return new Promise<string>((resolve) => {
            resolveFirst = resolve;
          });
        }
        if (attempt === 2) {
          return Promise.reject(new Error('network timeout'));
        }
        return Promise.resolve(`task-${attempt}`);
      }
    );

    const { getByTestId, getByText } = await wrap(
      <NoteTaskConversionSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        replacesConvertedLines={false}
        status="ready"
        canViewBoards
        canCreateTasks
        noteBody={NOTE_BODY}
        boards={BOARDS}
        lists={LISTS}
        onCreateTask={onCreateTask}
        onClose={jest.fn()}
      />
    );

    // Rapid double tap while first task is still in flight.
    await fireEvent.press(getByTestId('note-task-create-submit'));
    await fireEvent.press(getByTestId('note-task-create-submit'));
    expect(onCreateTask).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveFirst('task-1');
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(onCreateTask).toHaveBeenCalledTimes(2);
    expect(getByText('1 of 2 tasks created')).toBeTruthy();
    expect(getByText('Failed')).toBeTruthy();
    expect(getByText('Retry failed tasks')).toBeTruthy();

    // Second tap retries ONLY the failed line, never recreating "Buy cables".
    await fireEvent.press(getByTestId('note-task-create-submit'));

    expect(onCreateTask).toHaveBeenCalledTimes(3);
    expect(onCreateTask.mock.calls[2]?.[0]).toEqual({
      name: 'Book venue',
      listId: 'list-1',
    });
    expect(getByText('2 of 2 tasks created')).toBeTruthy();

    // Another tap after all lines succeeded does nothing.
    await fireEvent.press(getByTestId('note-task-create-submit'));
    expect(onCreateTask).toHaveBeenCalledTimes(3);
  });

  it('ignores stale board-list responses and resets state when scopeKey or noteId changes', async () => {
    const resolvers = new Map<string, (items: NoteTaskListOption[]) => void>();
    const onLoadBoardLists = jest.fn(
      (boardId: string) =>
        new Promise<NoteTaskListOption[]>((resolve) => {
          resolvers.set(boardId, resolve);
        })
    );
    const twoBoards: NoteTaskBoardOption[] = [
      { id: 'b-1', name: 'Board One' },
      { id: 'b-2', name: 'Board Two' },
    ];

    const { getByTestId, getByText, queryByText, rerender } = await wrap(
      <NoteTaskConversionSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        replacesConvertedLines={false}
        status="ready"
        canViewBoards
        canCreateTasks
        noteBody={NOTE_BODY}
        boards={twoBoards}
        onLoadBoardLists={onLoadBoardLists}
        onCreateTask={jest.fn()}
        onClose={jest.fn()}
      />
    );

    await fireEvent.press(getByTestId('note-task-board-select'));
    await fireEvent.press(getByText('Board One'));
    await fireEvent.press(getByTestId('note-task-board-select'));
    await fireEvent.press(getByText('Board Two'));

    await act(async () => {
      resolvers.get('b-2')?.([{ id: 'l-2', boardId: 'b-2', name: 'List Two' }]);
      await Promise.resolve();
    });
    expect(getByText('Destination: Board Two · List Two')).toBeTruthy();

    await act(async () => {
      resolvers.get('b-1')?.([
        { id: 'l-1', boardId: 'b-1', name: 'Stale List One' },
      ]);
      await Promise.resolve();
    });
    expect(getByText('Destination: Board Two · List Two')).toBeTruthy();
    expect(queryByText('Stale List One')).toBeNull();

    // Changing noteId resets destination selection cleanly.
    await rerender(
      <ThemeProvider mode="light">
        <NoteTaskConversionSheet
          visible
          scopeKey="acc-1:ws-1"
          noteId="note-2"
          locked={false}
          replacesConvertedLines={false}
          status="ready"
          canViewBoards
          canCreateTasks
          noteBody="- [ ] New note item"
          boards={twoBoards}
          onLoadBoardLists={onLoadBoardLists}
          onCreateTask={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(queryByText('Destination: Board Two · List Two')).toBeNull();
    expect(screen.getAllByText('New note item')).toHaveLength(2);
  });

  it('handles loading, empty, error, offline, and no-permission states without leaking note content', async () => {
    const onRetry = jest.fn();
    const { getByTestId, getByText, queryByText, queryByTestId, rerender } =
      await wrap(
        <NoteTaskConversionSheet
          visible
          scopeKey="acc-1:ws-1"
          noteId="note-1"
          locked={false}
          replacesConvertedLines={false}
          status="loading"
          canViewBoards
          canCreateTasks
          noteBody={NOTE_BODY}
          boards={[]}
          onCreateTask={jest.fn()}
          onRetry={onRetry}
          onClose={jest.fn()}
        />
      );
    expect(getByTestId('note-task-conversion-loading')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <NoteTaskConversionSheet
          visible
          scopeKey="acc-1:ws-1"
          noteId="note-1"
          locked={false}
          replacesConvertedLines={false}
          status="ready"
          canViewBoards
          canCreateTasks
          noteBody="Plain text without checklist"
          boards={BOARDS}
          lists={LISTS}
          onCreateTask={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(getByTestId('note-task-conversion-no-lines')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <NoteTaskConversionSheet
          visible
          scopeKey="acc-1:ws-1"
          noteId="note-1"
          locked={false}
          replacesConvertedLines={false}
          status="error"
          canViewBoards
          canCreateTasks
          noteBody={NOTE_BODY}
          boards={[]}
          onCreateTask={jest.fn()}
          onRetry={onRetry}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(getByTestId('note-task-conversion-error')).toBeTruthy();
    await fireEvent.press(getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider mode="light">
        <NoteTaskConversionSheet
          visible
          scopeKey="acc-1:ws-1"
          noteId="note-1"
          locked={false}
          replacesConvertedLines={false}
          status="ready"
          canViewBoards
          canCreateTasks
          offline
          noteBody={NOTE_BODY}
          boards={BOARDS}
          lists={LISTS}
          onCreateTask={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(getByTestId('note-task-conversion-offline-banner')).toBeTruthy();
    expect(
      getByTestId('note-task-create-submit').props.accessibilityState.disabled
    ).toBe(true);

    await rerender(
      <ThemeProvider mode="light">
        <NoteTaskConversionSheet
          visible
          scopeKey="acc-1:ws-1"
          noteId="note-1"
          locked={false}
          replacesConvertedLines={false}
          status="ready"
          canViewBoards
          canCreateTasks={false}
          noteBody={NOTE_BODY}
          boards={BOARDS}
          lists={LISTS}
          onCreateTask={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(getByTestId('note-task-conversion-no-permission')).toBeTruthy();
    expect(getByText('Notes')).toBeTruthy();
    expect(queryByText('Buy cables')).toBeNull();
    expect(queryByText('Launch board')).toBeNull();
    expect(queryByTestId('note-task-create-submit')).toBeNull();
  });

  it('defaults permissions to false and keeps lines unchecked after unchecking all on prop refresh', async () => {
    const denied = await wrap(
      <NoteTaskConversionSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        replacesConvertedLines={false}
        status="ready"
        noteBody={NOTE_BODY}
        boards={BOARDS}
        lists={LISTS}
        onCreateTask={jest.fn()}
        onClose={jest.fn()}
      />
    );
    expect(
      denied.getByTestId('note-task-conversion-no-permission')
    ).toBeTruthy();

    const { getByTestId, queryByTestId, rerender } = await wrap(
      <NoteTaskConversionSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        replacesConvertedLines={false}
        status="ready"
        canViewBoards
        canCreateTasks
        noteBody="- [ ] Buy cables"
        boards={BOARDS}
        lists={LISTS}
        onCreateTask={jest.fn()}
        onClose={jest.fn()}
      />
    );
    const checkbox = getByTestId('note-task-line-checkbox-0:buy cables');
    await fireEvent.press(checkbox);
    expect(queryByTestId('note-task-conversion-preview')).toBeNull();

    // Refreshing noteBody or checklistLines must not silently re-check all lines
    await rerender(
      <ThemeProvider mode="light">
        <NoteTaskConversionSheet
          visible
          scopeKey="acc-1:ws-1"
          noteId="note-1"
          locked={false}
          replacesConvertedLines={false}
          status="ready"
          canViewBoards
          canCreateTasks
          noteBody={'- [ ] Buy cables\nExtra line'}
          boards={BOARDS}
          lists={LISTS}
          onCreateTask={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(queryByTestId('note-task-conversion-preview')).toBeNull();
    expect(
      getByTestId('note-task-create-submit').props.accessibilityState.disabled
    ).toBe(true);
  });
});
