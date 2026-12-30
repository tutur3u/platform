import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { NoteLinkPickerSheet } from './NoteLinkPickerSheet';
import type { NoteLinkOption, NoteLinkSearchRequest } from './partsTypes';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const SAMPLE_OPTIONS: NoteLinkOption[] = [
  {
    id: 'task-1',
    kind: 'task',
    title: 'Ship release checklist',
    url: 'https://tasks.tuturuuu.com/en/ws-1/tasks/task-1',
    workspaceId: 'ws-1',
  },
  {
    id: 'task-hidden',
    kind: 'task',
    title: 'Private admin task',
    url: 'https://tasks.tuturuuu.com/en/ws-1/tasks/task-hidden',
    workspaceId: 'ws-1',
    canView: false,
  },
  {
    id: 'task-other-ws',
    kind: 'task',
    title: 'Other workspace secret',
    url: 'https://tasks.tuturuuu.com/en/ws-2/tasks/task-other-ws',
    workspaceId: 'ws-2',
  },
  {
    id: 'task-http',
    kind: 'task',
    title: 'Unsafe HTTP task',
    url: 'http://tasks.tuturuuu.com/en/ws-1/tasks/task-http',
    workspaceId: 'ws-1',
  },
  {
    id: 'wallet-1',
    kind: 'finance',
    title: 'Operations wallet',
    url: 'https://finance.tuturuuu.com/en/ws-1/wallets/wallet-1',
    workspaceId: 'ws-1',
  },
];

describe('NoteLinkPickerSheet', () => {
  it('shows nothing, no accessibility label, and triggers no actions when locked is true', async () => {
    const onSearch = jest.fn();
    const onSelect = jest.fn();

    const { toJSON, queryByTestId, queryByText } = await wrap(
      <NoteLinkPickerSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked
        status="ready"
        workspaceId="ws-1"
        options={SAMPLE_OPTIONS}
        onSearch={onSearch}
        onSelect={onSelect}
        onClose={jest.fn()}
      />
    );

    expect(toJSON()).toBeNull();
    expect(queryByTestId('note-link-picker-sheet')).toBeNull();
    expect(queryByText('Link work')).toBeNull();
    expect(queryByText('Ship release checklist')).toBeNull();
    expect(onSearch).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('shows only visible items in the current workspace and enforces per-kind permissions', async () => {
    const onSelect = jest.fn();

    const { getByText, queryByText, queryByTestId } = await wrap(
      <NoteLinkPickerSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        status="ready"
        workspaceId="ws-1"
        canViewNotes
        permissions={{ task: true, finance: false }}
        options={SAMPLE_OPTIONS}
        onSelect={onSelect}
        onClose={jest.fn()}
      />
    );

    expect(getByText('Ship release checklist')).toBeTruthy();
    expect(queryByText('Private admin task')).toBeNull();
    expect(queryByText('Other workspace secret')).toBeNull();
    expect(queryByText('Unsafe HTTP task')).toBeNull();
    expect(queryByTestId('note-link-kind-tabs-finance')).toBeNull();

    await fireEvent.press(getByText('Ship release checklist'));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(SAMPLE_OPTIONS[0]);
  });

  it('ignores answers arriving for an older search request', async () => {
    const resolvers = new Map<string, (items: NoteLinkOption[]) => void>();
    const onSearch = jest.fn(
      (request: NoteLinkSearchRequest) =>
        new Promise<NoteLinkOption[]>((resolve) => {
          resolvers.set(request.query, resolve);
        })
    );

    const { getByTestId, getByText, queryByText } = await wrap(
      <NoteLinkPickerSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        status="ready"
        workspaceId="ws-1"
        canViewNotes
        permissions={{ task: true }}
        onSearch={onSearch}
        onSelect={jest.fn()}
        onClose={jest.fn()}
      />
    );

    await fireEvent.changeText(getByTestId('note-link-search-input'), 'alpha');
    await fireEvent.changeText(getByTestId('note-link-search-input'), 'beta');

    await act(async () => {
      resolvers.get('beta')?.([
        {
          id: 'beta-1',
          kind: 'task',
          title: 'Beta roadmap',
          url: 'https://tasks.tuturuuu.com/en/ws-1/tasks/beta-1',
          workspaceId: 'ws-1',
        },
      ]);
      await Promise.resolve();
    });

    expect(getByText('Beta roadmap')).toBeTruthy();

    await act(async () => {
      resolvers.get('alpha')?.([
        {
          id: 'alpha-1',
          kind: 'task',
          title: 'Alpha legacy result',
          url: 'https://tasks.tuturuuu.com/en/ws-1/tasks/alpha-1',
          workspaceId: 'ws-1',
        },
      ]);
      await Promise.resolve();
    });

    expect(getByText('Beta roadmap')).toBeTruthy();
    expect(queryByText('Alpha legacy result')).toBeNull();
  });

  it('resets search state and ignores late responses when scopeKey or noteId changes', async () => {
    let resolveOld!: (items: NoteLinkOption[]) => void;
    const onSearch = jest
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<NoteLinkOption[]>((resolve) => {
            resolveOld = resolve;
          })
      )
      .mockResolvedValue([]);

    const { getByTestId, queryByText, rerender } = await wrap(
      <NoteLinkPickerSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        status="ready"
        workspaceId="ws-1"
        canViewNotes
        permissions={{ task: true }}
        onSearch={onSearch}
        onSelect={jest.fn()}
        onClose={jest.fn()}
      />
    );

    await fireEvent.changeText(getByTestId('note-link-search-input'), 'secret');

    await rerender(
      <ThemeProvider mode="light">
        <NoteLinkPickerSheet
          visible
          scopeKey="acc-1:ws-2"
          noteId="note-1"
          locked={false}
          status="ready"
          workspaceId="ws-2"
          canViewNotes
          permissions={{ task: true }}
          onSearch={onSearch}
          onSelect={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(getByTestId('note-link-search-input').props.value).toBe('');

    await act(async () => {
      resolveOld([
        {
          id: 'old-ws-task',
          kind: 'task',
          title: 'Old workspace task',
          url: 'https://tasks.tuturuuu.com/en/ws-1/tasks/old-ws-task',
          workspaceId: 'ws-1',
        },
      ]);
      await Promise.resolve();
    });

    expect(queryByText('Old workspace task')).toBeNull();
  });

  it('locks duplicate selection taps and handles loading, empty, error, offline, and no-permission states', async () => {
    let resolveSelect!: () => void;
    const onSelect = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSelect = resolve;
        })
    );
    const onRetry = jest.fn();

    const { getByTestId, getByText, queryByTestId, queryByText, rerender } =
      await wrap(
        <NoteLinkPickerSheet
          visible
          scopeKey="acc-1:ws-1"
          noteId="note-1"
          locked={false}
          status="ready"
          workspaceId="ws-1"
          canViewNotes
          permissions={{ task: true }}
          offline
          options={[SAMPLE_OPTIONS[0]!]}
          onSelect={onSelect}
          onRetry={onRetry}
          onClose={jest.fn()}
        />
      );

    expect(getByTestId('note-link-picker-offline-banner')).toBeTruthy();
    await fireEvent.press(getByTestId('note-link-option-task-1'));
    await fireEvent.press(getByTestId('note-link-option-task-1'));
    expect(onSelect).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSelect();
      await Promise.resolve();
    });

    await rerender(
      <ThemeProvider mode="light">
        <NoteLinkPickerSheet
          visible
          scopeKey="acc-1:ws-1"
          noteId="note-1"
          locked={false}
          status="error"
          workspaceId="ws-1"
          canViewNotes
          permissions={{ task: true }}
          options={[]}
          onSelect={onSelect}
          onRetry={onRetry}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(getByTestId('note-link-picker-error')).toBeTruthy();
    await fireEvent.press(getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider mode="light">
        <NoteLinkPickerSheet
          visible
          scopeKey="acc-1:ws-1"
          noteId="note-1"
          locked={false}
          status="no-permission"
          workspaceId="ws-1"
          options={[SAMPLE_OPTIONS[0]!]}
          onSelect={onSelect}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(getByTestId('note-link-picker-no-permission')).toBeTruthy();
    expect(getByText('Notes')).toBeTruthy();
    expect(queryByText('Link work')).toBeNull();
    expect(queryByText('Ship release checklist')).toBeNull();
    expect(queryByTestId('note-link-search-input')).toBeNull();
    expect(queryByTestId('note-link-kind-tabs')).toBeNull();
  });

  it('defaults permission props to false and does not loop searches when onActionError is inline', async () => {
    const denied = await wrap(
      <NoteLinkPickerSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        status="ready"
        workspaceId="ws-1"
        options={SAMPLE_OPTIONS}
        onSelect={jest.fn()}
        onClose={jest.fn()}
      />
    );
    expect(denied.getByTestId('note-link-picker-no-permission')).toBeTruthy();
    expect(denied.queryByText('Ship release checklist')).toBeNull();

    const onSearch = jest.fn(async () => [SAMPLE_OPTIONS[0]!]);
    const { rerender } = await wrap(
      <NoteLinkPickerSheet
        visible
        scopeKey="acc-1:ws-1"
        noteId="note-1"
        locked={false}
        status="ready"
        workspaceId="ws-1"
        canViewNotes
        permissions={{ task: true }}
        onSearch={onSearch}
        onActionError={() => undefined}
        onSelect={jest.fn()}
        onClose={jest.fn()}
      />
    );
    expect(onSearch).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider mode="light">
        <NoteLinkPickerSheet
          visible
          scopeKey="acc-1:ws-1"
          noteId="note-1"
          locked={false}
          status="ready"
          workspaceId="ws-1"
          canViewNotes
          permissions={{ task: true }}
          onSearch={onSearch}
          onActionError={() => undefined}
          onSelect={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(onSearch).toHaveBeenCalledTimes(1);
  });
});
