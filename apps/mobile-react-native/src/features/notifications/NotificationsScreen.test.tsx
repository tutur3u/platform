import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import {
  NotificationsScreen,
  type NotificationItem,
} from './NotificationsScreen';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

const ITEMS: readonly [NotificationItem, NotificationItem] = [
  {
    id: 'n-1',
    title: 'Workspace invite to Tuturuuu',
    description: 'Linh invited you to join Tuturuuu.',
    timeLabel: '5m ago',
    dayGroup: 'today',
    read: false,
    isWorkspaceInvite: true,
  },
  {
    id: 'n-2',
    title: 'Task assigned',
    timeLabel: 'Yesterday',
    dayGroup: 'yesterday',
    read: true,
  },
];

describe('NotificationsScreen', () => {
  it('renders day groups, handles invite actions, and switches filters', async () => {
    const onFilterChange = jest.fn();
    const onAcceptInvite = jest.fn();
    const onMarkAllRead = jest.fn();
    const onPressItem = jest.fn();

    const { getByText, getByTestId } = await wrap(
      <NotificationsScreen
        status="ready"
        activeFilter="all"
        onFilterChange={onFilterChange}
        items={ITEMS}
        unreadCount={1}
        onMarkAllRead={onMarkAllRead}
        onPressItem={onPressItem}
        onAcceptInvite={onAcceptInvite}
      />
    );

    expect(getByText('Today')).toBeTruthy();
    expect(screen.getAllByText('Yesterday')).toHaveLength(2);
    expect(getByText('1 unread')).toBeTruthy();

    await fireEvent.press(getByText('Accept'));
    expect(onAcceptInvite).toHaveBeenCalledWith(ITEMS[0]);

    await fireEvent.press(getByTestId('notifications-mark-all-read'));
    expect(onMarkAllRead).toHaveBeenCalledTimes(1);

    await fireEvent.press(getByTestId('notifications-filter-read'));
    expect(onFilterChange).toHaveBeenCalledWith('read');
  });

  it('hides mark-all-read when unreadCount is zero', async () => {
    const { queryByTestId } = await wrap(
      <NotificationsScreen
        status="ready"
        activeFilter="all"
        onFilterChange={jest.fn()}
        items={ITEMS.slice(1, 2)}
        unreadCount={0}
        onMarkAllRead={jest.fn()}
        onPressItem={jest.fn()}
      />
    );

    expect(queryByTestId('notifications-mark-all-read')).toBeNull();
  });

  it('keeps saved notifications visible while offline', async () => {
    const { getByText } = await wrap(
      <NotificationsScreen
        status="ready"
        offline
        activeFilter="all"
        onFilterChange={jest.fn()}
        items={ITEMS}
        unreadCount={1}
        onPressItem={jest.fn()}
      />
    );

    expect(getByText('You are offline')).toBeTruthy();
    expect(getByText('Workspace invite to Tuturuuu')).toBeTruthy();
  });

  it('renders empty and no-permission states', async () => {
    const empty = await wrap(
      <NotificationsScreen
        status="ready"
        activeFilter="unread"
        onFilterChange={jest.fn()}
        items={[]}
        unreadCount={0}
        onPressItem={jest.fn()}
      />
    );
    expect(empty.getByText('No unread notifications')).toBeTruthy();

    const denied = await wrap(
      <NotificationsScreen
        status="no-permission"
        activeFilter="unread"
        onFilterChange={jest.fn()}
        items={[]}
        unreadCount={0}
        onPressItem={jest.fn()}
      />
    );
    expect(denied.getByText('No permission')).toBeTruthy();
  });

  it('keeps card actions outside the Pressable body for screen readers and locks async invite and mark-all-read actions', async () => {
    let resolveMarkAll!: () => void;
    const onMarkAllRead = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveMarkAll = resolve;
        })
    );
    let resolveAccept!: () => void;
    const onAcceptInvite = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveAccept = resolve;
        })
    );
    const onPressItem = jest.fn();

    const { getByTestId } = await wrap(
      <NotificationsScreen
        status="ready"
        activeFilter="all"
        onFilterChange={jest.fn()}
        items={ITEMS}
        unreadCount={1}
        onMarkAllRead={onMarkAllRead}
        onPressItem={onPressItem}
        onAcceptInvite={onAcceptInvite}
      />
    );

    const card = getByTestId('notification-card-n-1');
    const openRegion = getByTestId('notification-open-n-1');
    expect(card.props.accessibilityRole).not.toBe('button');
    expect(openRegion.props.accessibilityRole).toBe('button');

    await fireEvent.press(getByTestId('notification-accept-n-1'));
    await fireEvent.press(getByTestId('notification-accept-n-1'));
    expect(onAcceptInvite).toHaveBeenCalledTimes(1);
    expect(onPressItem).not.toHaveBeenCalled();

    await fireEvent.press(getByTestId('notifications-mark-all-read'));
    await fireEvent.press(getByTestId('notifications-mark-all-read'));
    expect(onMarkAllRead).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveAccept();
      resolveMarkAll();
      await Promise.resolve();
    });
  });
});
