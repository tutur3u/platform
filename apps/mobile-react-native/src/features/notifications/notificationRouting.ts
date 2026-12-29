import type { Messages } from '../../l10n';
import type { IconName, SorbetHueName } from '../../ui';
import type {
  NotificationDetailRecord,
  NotificationOpenPlan,
  NotificationWorkspaceOption,
} from './partsTypes';

const UUID_PATTERN =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

const INLINE_ACTION_TYPES = new Set(['workspace_invite']);

const APP_PREFIXES: readonly (readonly [string, string])[] = [
  ['mail', 'mail'],
  ['email', 'mail'],
  ['task', 'task'],
  ['tasks', 'task'],
  ['deadline', 'task'],
  ['calendar', 'calendar'],
  ['event', 'calendar'],
  ['finance', 'finance'],
  ['wallet', 'finance'],
  ['transaction', 'finance'],
  ['invoice', 'finance'],
  ['inventory', 'inventory'],
  ['product', 'inventory'],
  ['stock', 'inventory'],
  ['checkout', 'inventory'],
  ['note', 'notes'],
  ['notes', 'notes'],
  ['document', 'documents'],
  ['documents', 'documents'],
  ['chat', 'chat'],
  ['meet', 'meet'],
  ['drive', 'drive'],
  ['file', 'drive'],
  ['folder', 'drive'],
  ['education', 'education'],
  ['course', 'education'],
  ['quiz', 'education'],
  ['cms', 'cms'],
  ['content', 'cms'],
  ['crm', 'crm'],
  ['contact', 'crm'],
  ['habit', 'habits'],
  ['habits', 'habits'],
  ['timer', 'timer'],
  ['time_tracking', 'timer'],
  ['storefront', 'storefront'],
  ['assistant', 'assistant'],
  ['ai', 'assistant'],
  ['workspace', 'workspace'],
  ['member', 'workspace'],
  ['security', 'security'],
  ['mfa', 'security'],
  ['login', 'security'],
  ['settings', 'settings'],
];

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function hasControlOrWhitespace(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return true;
  }
  return false;
}

function isSafeSegmentId(value: string): boolean {
  if (value.length === 0 || hasControlOrWhitespace(value)) return false;
  if (value.includes('..') || value.includes('/') || value.includes('\\')) {
    return false;
  }
  return true;
}

function parseQueryParams(query: string): Record<string, string> | null {
  const params: Record<string, string> = {};
  if (query.length === 0) return params;
  const pairs = query.split('&');
  for (const pair of pairs) {
    if (pair.length === 0) continue;
    const eqIndex = pair.indexOf('=');
    if (eqIndex <= 0) return null;
    try {
      const key = decodeURIComponent(pair.slice(0, eqIndex));
      const val = decodeURIComponent(pair.slice(eqIndex + 1));
      if (key.length === 0 || val.length === 0) return null;
      params[key] = val;
    } catch {
      return null;
    }
  }
  return params;
}

/**
 * Validates that a candidate location is strictly one of the in-app notification
 * destinations supported by the app. Rejects external URLs, custom schemes,
 * protocol-relative URLs, path traversal, and unknown routes.
 */
export function isAllowedInAppNotificationLocation(
  raw: string | null | undefined
): boolean {
  const location = nonEmptyString(raw);
  if (location === null) return false;
  if (!location.startsWith('/') || location.startsWith('//')) return false;
  if (location.includes('\\') || location.includes('#')) return false;
  if (hasControlOrWhitespace(location)) return false;

  const qIndex = location.indexOf('?');
  const path = qIndex === -1 ? location : location.slice(0, qIndex);
  const query = qIndex === -1 ? '' : location.slice(qIndex + 1);

  if (path.includes('..')) return false;

  const params = parseQueryParams(query);
  if (params === null) return false;

  if (path === '/') {
    return query.length === 0;
  }

  if (path === '/mail') {
    return (
      UUID_PATTERN.test(params.userId ?? '') &&
      UUID_PATTERN.test(params.mailboxId ?? '') &&
      UUID_PATTERN.test(params.threadId ?? '') &&
      UUID_PATTERN.test(params.notificationId ?? '')
    );
  }

  if (path.startsWith('/tasks/boards/')) {
    const boardSegment = path.slice('/tasks/boards/'.length);
    if (boardSegment.length === 0 || boardSegment.includes('/')) return false;
    return Boolean(nonEmptyString(params.taskId));
  }

  if (path === '/timer/requests') {
    return Boolean(nonEmptyString(params.requestId));
  }

  if (path === '/finance/transactions') {
    return Boolean(nonEmptyString(params.transactionId));
  }

  if (path === '/chat') {
    return Boolean(nonEmptyString(params.conversationId));
  }

  if (path.startsWith('/calendar/')) {
    const eventSegment = path.slice('/calendar/'.length);
    if (eventSegment.length === 0 || eventSegment.includes('/')) return false;
    return query.length === 0;
  }

  return false;
}

/**
 * Resolves the safe in-app location for a notification, matching Flutter's
 * `notificationDestination` (`notification_destination.dart:7-55`).
 */
export function resolveNotificationDestination(
  notification: NotificationDetailRecord
): string | null {
  const entityId = nonEmptyString(notification.entityId);
  const data = notification.data ?? {};
  const openTarget = nonEmptyString(data.openTarget);

  switch (notification.entityType) {
    case 'mail_message': {
      if (
        entityId === null ||
        notification.type !== 'mail_received' ||
        data.messageId !== entityId ||
        data.userId !== notification.userId
      ) {
        return null;
      }
      const userId = nonEmptyString(notification.userId);
      const mailboxId = nonEmptyString(data.mailboxId);
      const threadId = nonEmptyString(data.threadId);
      const notificationId = nonEmptyString(notification.id);
      if (
        !userId ||
        !mailboxId ||
        !threadId ||
        !notificationId ||
        !UUID_PATTERN.test(userId) ||
        !UUID_PATTERN.test(mailboxId) ||
        !UUID_PATTERN.test(threadId) ||
        !UUID_PATTERN.test(notificationId)
      ) {
        return null;
      }
      return (
        `/mail?userId=${encodeURIComponent(userId)}` +
        `&mailboxId=${encodeURIComponent(mailboxId)}` +
        `&threadId=${encodeURIComponent(threadId)}` +
        `&notificationId=${encodeURIComponent(notificationId)}`
      );
    }
    case 'task': {
      const boardId =
        nonEmptyString(data.board_id) ?? nonEmptyString(data.boardId);
      if (entityId === null || boardId === null || !isSafeSegmentId(boardId)) {
        return null;
      }
      return `/tasks/boards/${encodeURIComponent(boardId)}?taskId=${encodeURIComponent(entityId)}`;
    }
    case 'time_tracking_request': {
      if (entityId === null) return null;
      return `/timer/requests?requestId=${encodeURIComponent(entityId)}&status=all`;
    }
    case 'transaction':
    case 'finance_transaction': {
      if (entityId === null) return null;
      return `/finance/transactions?transactionId=${encodeURIComponent(entityId)}`;
    }
    case 'workspace': {
      return entityId === null ? null : '/';
    }
    default:
      break;
  }

  const conversationId =
    nonEmptyString(data.conversation_id) ?? nonEmptyString(data.conversationId);
  if (
    notification.entityType === 'chat_conversation' ||
    openTarget === 'chat'
  ) {
    const id =
      conversationId ??
      (notification.entityType === 'chat_conversation' ? entityId : null);
    return id === null
      ? null
      : `/chat?conversationId=${encodeURIComponent(id)}`;
  }

  if (
    notification.entityType === 'event' ||
    notification.entityType === 'calendar_event' ||
    openTarget === 'calendar'
  ) {
    const eventId = nonEmptyString(data.event_id) ?? entityId;
    if (eventId === null || !isSafeSegmentId(eventId)) return null;
    return `/calendar/${encodeURIComponent(eventId)}`;
  }

  if (notification.targetLocation) {
    return isAllowedInAppNotificationLocation(notification.targetLocation)
      ? notification.targetLocation.trim()
      : null;
  }

  return null;
}

export function resolveNotificationWorkspaceId(
  notification: NotificationDetailRecord
): string | null {
  const data = notification.data ?? {};
  return (
    nonEmptyString(notification.workspaceId) ??
    nonEmptyString(data.workspace_id) ??
    nonEmptyString(data.workspaceId)
  );
}

/**
 * Computes whether a notification opens an in-app screen or stays in details,
 * matching Flutter's `planNotificationOpen` (`notification_open_plan.dart:32-56`).
 */
export function planNotificationOpen(
  notification: NotificationDetailRecord,
  options: {
    readonly accessibleWorkspaces?: readonly NotificationWorkspaceOption[];
    readonly currentWorkspaceId?: string | null;
  } = {}
): NotificationOpenPlan {
  const targetWorkspaceId = resolveNotificationWorkspaceId(notification);
  const workspaceRevoked =
    targetWorkspaceId !== null &&
    targetWorkspaceId !== options.currentWorkspaceId &&
    options.accessibleWorkspaces !== undefined &&
    !options.accessibleWorkspaces.some((ws) => ws.id === targetWorkspaceId);

  if (workspaceRevoked) {
    return {
      kind: 'details',
      targetUnavailable: true,
      contentRevoked: true,
      unsupportedAddress: false,
    };
  }

  const location = resolveNotificationDestination(notification);
  const hasExplicitHint = Boolean(nonEmptyString(notification.targetLocation));
  if (location === null || !isAllowedInAppNotificationLocation(location)) {
    const pointsAtItem =
      Boolean(nonEmptyString(notification.entityType)) &&
      !INLINE_ACTION_TYPES.has(notification.type) &&
      !INLINE_ACTION_TYPES.has(notification.entityType ?? '');
    return {
      kind: 'details',
      targetUnavailable: pointsAtItem,
      contentRevoked: false,
      unsupportedAddress: hasExplicitHint,
    };
  }

  const switchToWorkspaceId =
    targetWorkspaceId !== null &&
    targetWorkspaceId !== options.currentWorkspaceId
      ? targetWorkspaceId
      : null;

  return {
    kind: 'navigate',
    location,
    switchToWorkspaceId,
  };
}

function resolveNotificationAppId(
  notification: NotificationDetailRecord
): string {
  for (const source of [notification.type, notification.entityType]) {
    const normalized = (source ?? '').toLowerCase();
    for (const [prefix, appId] of APP_PREFIXES) {
      if (normalized === prefix || normalized.startsWith(`${prefix}_`)) {
        return appId;
      }
    }
  }
  return 'tuturuuu';
}

export function notificationAppLabel(
  notification: NotificationDetailRecord,
  m: Messages
): string {
  switch (resolveNotificationAppId(notification)) {
    case 'mail':
      return m.mailTitle;
    case 'task':
      return m.notificationTaskAppLabel;
    case 'calendar':
      return m.navCalendar;
    case 'finance':
      return m.navFinance;
    case 'inventory':
      return m.inventoryTitle;
    case 'notes':
      return m.notesTitle;
    case 'documents':
      return m.documentsTitle;
    case 'chat':
      return m.chatTitle;
    case 'meet':
      return m.meetTitle;
    case 'drive':
      return m.driveTitle;
    case 'education':
      return m.educationTitle;
    case 'cms':
      return m.cmsTitleApp;
    case 'crm':
      return m.contactsTitle;
    case 'habits':
      return m.navHabits;
    case 'timer':
      return m.navTimer;
    case 'storefront':
      return m.storefrontTitle;
    case 'assistant':
      return m.navAssistant;
    case 'workspace':
      return m.notificationWorkspaceAppLabel;
    case 'security':
      return m.notificationSecurityAppLabel;
    case 'settings':
      return m.navSettings;
    default:
      return m.appTitle;
  }
}

export function formatNotificationDisplayCopy(
  notification: NotificationDetailRecord,
  m: Messages
): { readonly title: string; readonly body: string | null } {
  const app = notificationAppLabel(notification, m);
  const rawTitle = nonEmptyString(notification.title) ?? app;
  const data = notification.data ?? {};
  const appId = resolveNotificationAppId(notification);

  const itemTitle =
    appId === 'task'
      ? nonEmptyString(data.task_name)
      : appId === 'calendar'
        ? (nonEmptyString(data.event_title) ?? nonEmptyString(data.event_name))
        : appId === 'meet'
          ? nonEmptyString(data.meeting_title)
          : null;

  const prefix = `${app}:`;
  const title =
    itemTitle ??
    (rawTitle.toLowerCase().startsWith(prefix.toLowerCase())
      ? rawTitle.slice(prefix.length).trim()
      : rawTitle);

  const description = nonEmptyString(notification.description);
  const bodyParts: string[] = [];
  if (itemTitle !== null && rawTitle !== itemTitle) {
    bodyParts.push(rawTitle);
  }
  if (description !== null && description !== title) {
    bodyParts.push(description);
  }

  return {
    title: `${app}: ${title}`,
    body: bodyParts.length === 0 ? null : bodyParts.join(' · '),
  };
}

export function notificationTypeIcon(type: string): IconName {
  switch (type) {
    case 'workspace_invite':
      return 'person-add-outline';
    case 'mail_received':
      return 'mail-outline';
    case 'security_alert':
      return 'shield-outline';
    case 'system_announcement':
      return 'megaphone-outline';
    case 'task_completed':
    case 'report_approved':
    case 'post_approved':
      return 'checkmark-circle-outline';
    case 'task_mention':
      return 'at-outline';
    case 'task_moved':
      return 'swap-horizontal-outline';
    case 'task_assigned':
      return 'person-outline';
    case 'report_rejected':
    case 'post_rejected':
      return 'close-circle-outline';
    default:
      return 'notifications-outline';
  }
}

export function notificationTypeTone(type: string): SorbetHueName {
  switch (type) {
    case 'workspace_invite':
      return 'orange';
    case 'security_alert':
    case 'report_rejected':
    case 'post_rejected':
      return 'red';
    case 'task_completed':
    case 'report_approved':
    case 'post_approved':
      return 'green';
    case 'task_mention':
    case 'mail_received':
      return 'blue';
    default:
      return 'blue';
  }
}

export function notificationOpenActionLabel(
  entityType: string | null | undefined,
  m: Messages
): string {
  switch (entityType) {
    case 'task':
      return m.notificationsOpenTaskAction;
    case 'time_tracking_request':
      return m.notificationsOpenRequestAction;
    default:
      return m.commonOpen;
  }
}
