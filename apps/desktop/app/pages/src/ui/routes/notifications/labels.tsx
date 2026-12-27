import {
  Bell,
  CheckCheck,
  Clock,
  Lock,
  Mail,
  MessageSquare,
  User,
  Users,
  WifiOff,
} from '@tuturuuu/icons/lucide';
import type {
  NotificationApp,
  NotificationsReason,
} from '../../../../../src/shared/notifications/calls';
import type { MessageKey } from '../../i18n/en';
import type { NotificationSectionKey } from './sections';

export const SECTION_LABEL: Record<NotificationSectionKey, MessageKey> = {
  needsAction: 'notifications.section.needsAction',
  today: 'notifications.section.today',
  yesterday: 'notifications.section.yesterday',
  earlier: 'notifications.section.earlier',
  tasks: 'notifications.app.tasks',
  mail: 'notifications.app.mail',
  chat: 'notifications.app.chat',
  track: 'notifications.app.track',
  workspaces: 'notifications.app.workspaces',
  account: 'notifications.app.account',
};

export const APP_LABEL: Record<NotificationApp, MessageKey> = {
  tasks: 'notifications.app.tasks',
  mail: 'notifications.app.mail',
  chat: 'notifications.app.chat',
  track: 'notifications.app.track',
  workspaces: 'notifications.app.workspaces',
  account: 'notifications.app.account',
};

export const REASON_LABEL: Record<
  Exclude<NotificationsReason, 'ready'>,
  MessageKey
> = {
  'signed-out': 'notifications.reason.signedOut',
  offline: 'notifications.reason.offline',
  'this-mac': 'notifications.reason.thisMac',
  locked: 'notifications.reason.locked',
  unsure: 'notifications.reason.unsure',
};

export function AppGlyph({ app }: { app: NotificationApp }) {
  const props = { 'aria-hidden': true as const, className: 'size-4' };
  switch (app) {
    case 'tasks':
      return <CheckCheck {...props} />;
    case 'mail':
      return <Mail {...props} />;
    case 'chat':
      return <MessageSquare {...props} />;
    case 'track':
      return <Clock {...props} />;
    case 'workspaces':
      return <Users {...props} />;
    case 'account':
      return <User {...props} />;
  }
}

export function ReasonGlyph({
  reason,
}: {
  reason: Exclude<NotificationsReason, 'ready'>;
}) {
  const props = { 'aria-hidden': true as const, className: 'size-5' };
  if (reason === 'offline') return <WifiOff {...props} />;
  if (reason === 'locked') return <Lock {...props} />;
  return <Bell {...props} />;
}
