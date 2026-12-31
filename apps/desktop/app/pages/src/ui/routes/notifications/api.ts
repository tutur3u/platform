import type {
  NotificationFilter,
  NotificationsCall,
  NotificationsCalls,
  NotificationsPage,
  NotificationsState,
  SetReadResult,
} from '../../../../../src/shared/notifications/calls';
import { call, onChange } from '../../this-mac';

async function ask<Name extends NotificationsCall>(
  name: Name,
  given: NotificationsCalls[Name]['given']
): Promise<NotificationsCalls[Name]['answer']> {
  const answer = await call(`notifications.${name}`, given);
  if (!answer.ok) throw new Error(answer.why);
  return answer.value as NotificationsCalls[Name]['answer'];
}

export const getNotificationsState = (): Promise<NotificationsState> =>
  ask('state', {});

export const loadNotifications = (query: {
  filter: NotificationFilter;
  wsId?: string | null;
  offset?: number;
  refresh?: boolean;
  byClick?: boolean;
}): Promise<NotificationsPage | null> => ask('load', query);

export const setNotificationsRead = (
  ids: readonly string[],
  read: boolean
): Promise<SetReadResult> => ask('setRead', { ids, read });

export const markAllNotificationsRead = (
  wsId: string | null
): Promise<{ readonly marked: true; readonly wsId: string | null }> =>
  ask('markAllRead', { wsId });

export const openNotification = (
  id: string
): Promise<{ readonly opened: true }> => ask('open', { id });

export const openNotificationSettings = (): Promise<{
  readonly opened: true;
}> => ask('open', { target: 'settings' });

export const openNotificationsWeb = (): Promise<{
  readonly opened: true;
}> => ask('open', { target: 'web' });

export const onNotificationsChanged = (listener: () => void): (() => void) =>
  onChange(listener);
