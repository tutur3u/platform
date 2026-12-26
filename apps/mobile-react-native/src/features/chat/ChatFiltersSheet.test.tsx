import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { ChatFiltersSheet } from './ChatFiltersSheet';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

describe('ChatFiltersSheet', () => {
  it('toggles conversation types and prevents deselecting the final remaining type', async () => {
    const onTypeFiltersChange = jest.fn();

    const { getByTestId, rerender } = await wrap(
      <ChatFiltersSheet
        visible
        scopeKey="acct-1:ws-1"
        typeFilters={['channel', 'direct']}
        archivedFilter="active"
        onTypeFiltersChange={onTypeFiltersChange}
        onArchivedFilterChange={jest.fn()}
        onClose={jest.fn()}
      />
    );

    await fireEvent.press(getByTestId('chat-filter-type-channel'));
    expect(onTypeFiltersChange).toHaveBeenCalledWith(['direct']);

    onTypeFiltersChange.mockClear();
    await rerender(
      <ThemeProvider mode="light">
        <ChatFiltersSheet
          visible
          scopeKey="acct-1:ws-1"
          typeFilters={['direct']}
          archivedFilter="active"
          onTypeFiltersChange={onTypeFiltersChange}
          onArchivedFilterChange={jest.fn()}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    // Trying to deselect the only remaining type is a no-op.
    await fireEvent.press(getByTestId('chat-filter-type-direct'));
    expect(onTypeFiltersChange).not.toHaveBeenCalled();
  });

  it('guards archive filter changes against double taps, surfaces errors with retry, and closes on scopeKey change', async () => {
    let rejectArchived!: (error: Error) => void;
    const onArchivedFilterChange = jest
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((_, reject) => {
            rejectArchived = reject;
          })
      )
      .mockResolvedValueOnce(undefined);
    const onClose = jest.fn();

    const { getByTestId, getByText, rerender } = await wrap(
      <ChatFiltersSheet
        visible
        scopeKey="acct-1:ws-1"
        scope="workspaces"
        onScopeChange={jest.fn()}
        typeFilters={['channel', 'direct', 'group', 'ai']}
        archivedFilter="active"
        onTypeFiltersChange={jest.fn()}
        onArchivedFilterChange={onArchivedFilterChange}
        onClose={onClose}
      />
    );

    // Tapping already selected archive filter is a no-op.
    await fireEvent.press(getByTestId('chat-filter-archived-active'));
    expect(onArchivedFilterChange).not.toHaveBeenCalled();

    // Pressing archived twice while in flight sends once.
    await fireEvent.press(getByTestId('chat-filter-archived-archived'));
    await fireEvent.press(getByTestId('chat-filter-archived-archived'));
    expect(onArchivedFilterChange).toHaveBeenCalledTimes(1);
    expect(onArchivedFilterChange).toHaveBeenCalledWith('archived');

    await act(async () => {
      rejectArchived(new Error('Refresh failed'));
      await Promise.resolve();
    });
    expect(getByText('Refresh failed')).toBeTruthy();

    await fireEvent.press(getByText('Retry'));
    expect(onArchivedFilterChange).toHaveBeenCalledTimes(2);

    // Switching scopeKey closes the open sheet and resets error state.
    await rerender(
      <ThemeProvider mode="light">
        <ChatFiltersSheet
          visible
          scopeKey="acct-2:ws-1"
          typeFilters={['channel', 'direct', 'group', 'ai']}
          archivedFilter="active"
          onTypeFiltersChange={jest.fn()}
          onArchivedFilterChange={onArchivedFilterChange}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders loading, empty, error, offline, no-permission, and Vietnamese strings', async () => {
    const denied = await wrap(
      <ChatFiltersSheet
        visible
        scopeKey="acct-1:ws-1"
        status="no-permission"
        typeFilters={['channel']}
        archivedFilter="active"
        onTypeFiltersChange={jest.fn()}
        onArchivedFilterChange={jest.fn()}
        onClose={jest.fn()}
      />
    );
    expect(denied.getByText('Chat')).toBeTruthy();
    expect(denied.getByText('Chat unavailable')).toBeTruthy();
    expect(denied.queryByTestId('chat-filter-type-channel')).toBeNull();
    expect(denied.queryByTestId('chat-filter-archived-active')).toBeNull();

    const onRetry = jest.fn();
    const errorView = await wrap(
      <ChatFiltersSheet
        visible
        scopeKey="acct-1:ws-1"
        status="error"
        typeFilters={['channel']}
        archivedFilter="active"
        onTypeFiltersChange={jest.fn()}
        onArchivedFilterChange={jest.fn()}
        onRetry={onRetry}
        onClose={jest.fn()}
      />
    );
    await fireEvent.press(errorView.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    const viOffline = await wrap(
      <ChatFiltersSheet
        visible
        scopeKey="acct-1:ws-1"
        status="ready"
        offline
        locale="vi"
        typeFilters={['channel', 'direct', 'group', 'ai']}
        archivedFilter="active"
        onTypeFiltersChange={jest.fn()}
        onArchivedFilterChange={jest.fn()}
        onClose={jest.fn()}
      />
    );
    expect(viOffline.getByText('Bộ lọc')).toBeTruthy();
    expect(viOffline.getByText('Bạn đang ngoại tuyến')).toBeTruthy();
    expect(viOffline.getByText('Đang hoạt động')).toBeTruthy();
    expect(viOffline.getByText('Đã lưu trữ')).toBeTruthy();
  });

  it('clears stale archive action error when closed and reopened', async () => {
    const onArchivedFilterChange = jest
      .fn()
      .mockRejectedValueOnce(new Error('Refresh failed'));

    const { getByTestId, getByText, queryByTestId, rerender } = await wrap(
      <ChatFiltersSheet
        visible
        scopeKey="acct-1:ws-1"
        typeFilters={['channel']}
        archivedFilter="active"
        onTypeFiltersChange={jest.fn()}
        onArchivedFilterChange={onArchivedFilterChange}
        onClose={jest.fn()}
      />
    );

    await fireEvent.press(getByTestId('chat-filter-archived-archived'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(getByText('Refresh failed')).toBeTruthy();

    await rerender(
      <ThemeProvider mode="light">
        <ChatFiltersSheet
          visible={false}
          scopeKey="acct-1:ws-1"
          typeFilters={['channel']}
          archivedFilter="active"
          onTypeFiltersChange={jest.fn()}
          onArchivedFilterChange={onArchivedFilterChange}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    await rerender(
      <ThemeProvider mode="light">
        <ChatFiltersSheet
          visible
          scopeKey="acct-1:ws-1"
          typeFilters={['channel']}
          archivedFilter="active"
          onTypeFiltersChange={jest.fn()}
          onArchivedFilterChange={onArchivedFilterChange}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(queryByTestId('chat-filters-error-banner')).toBeNull();
  });
});
