// Matches apps/mobile/lib/data/models/app_notification.dart and data/repositories/notifications_repository.dart

import {
  asNullableInt,
  asNullableString,
  asStringOrDefault,
  expectRecord,
  isRecord,
} from '../shared/json';
import { DEFAULT_NOTIFICATIONS_PAGE_SIZE } from './feeds';
import type {
  AppNotification,
  NotificationActor,
  NotificationsPage,
  NotificationsTab,
} from './types';

function trimmedOrNull(value: unknown): string | null {
  const str = asNullableString(value);
  if (str === null) return null;
  const trimmed = str.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function parseActor(raw: unknown): NotificationActor {
  const obj = expectRecord(raw, 'NotificationActor');
  return {
    id: asStringOrDefault(obj['id'], ''),
    displayName: trimmedOrNull(obj['display_name']),
    avatarUrl: trimmedOrNull(obj['avatar_url']),
  };
}

export function parseNotification(raw: unknown): AppNotification {
  const obj = expectRecord(raw, 'AppNotification');
  const actorRaw = obj['actor'];
  const dataRaw = obj['data'];

  return {
    id: asStringOrDefault(obj['id'], ''),
    wsId: trimmedOrNull(obj['ws_id']),
    userId: asStringOrDefault(obj['user_id'], ''),
    type: asStringOrDefault(obj['type'], ''),
    title: asStringOrDefault(obj['title'], ''),
    description: trimmedOrNull(obj['description']),
    data: isRecord(dataRaw) ? { ...dataRaw } : {},
    entityType: trimmedOrNull(obj['entity_type']),
    entityId: trimmedOrNull(obj['entity_id']),
    readAt: trimmedOrNull(obj['read_at']),
    createdAt: trimmedOrNull(obj['created_at']) ?? '',
    createdBy: trimmedOrNull(obj['created_by']),
    actor: isRecord(actorRaw) ? parseActor(actorRaw) : null,
  };
}

export function parseNotificationsPage(raw: unknown): NotificationsPage {
  const obj = expectRecord(raw, 'NotificationsPage');
  const listRaw = Array.isArray(obj['notifications'])
    ? obj['notifications']
    : [];
  return {
    notifications: listRaw.filter(isRecord).map(parseNotification),
    count: asNullableInt(obj['count']) ?? 0,
    limit: asNullableInt(obj['limit']) ?? DEFAULT_NOTIFICATIONS_PAGE_SIZE,
    offset: asNullableInt(obj['offset']) ?? 0,
  };
}

/** Builds query parameters for `GET /api/v1/notifications`. */
export function buildNotificationsQueryParams(input: {
  readonly tab: NotificationsTab;
  readonly wsId?: string | null;
  readonly limit?: number;
  readonly offset?: number;
}): Record<string, string> {
  const params: Record<string, string> = {
    limit: String(input.limit ?? DEFAULT_NOTIFICATIONS_PAGE_SIZE),
    offset: String(input.offset ?? 0),
    unreadOnly: String(input.tab === 'inbox'),
    readOnly: String(input.tab === 'archive'),
  };
  if (
    input.wsId !== undefined &&
    input.wsId !== null &&
    input.wsId.length > 0
  ) {
    params['wsId'] = input.wsId;
  }
  return params;
}

export function buildMarkNotificationReadBody(
  read: boolean
): Record<string, unknown> {
  return { read };
}

export function buildMarkAllNotificationsReadBody(
  wsId?: string | null
): Record<string, unknown> {
  const body: Record<string, unknown> = { action: 'mark_all_read' };
  if (wsId !== undefined && wsId !== null && wsId.length > 0) {
    body['wsId'] = wsId;
  }
  return body;
}

export function buildInviteActionMetadataBody(
  actionTaken: 'accepted' | 'declined',
  now: Date
): Record<string, unknown> {
  return {
    action_taken: actionTaken,
    action_timestamp: now.toISOString(),
  };
}
