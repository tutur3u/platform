import {
  NOTIFICATION_PAGE_SIZE,
  type NotificationApp,
  type NotificationFilter,
  type NotificationItem,
  type NotificationWorkspace,
} from '../../shared/notifications/calls.ts';
import {
  patchNotificationsAt,
  Refused,
  readAccountAt,
  type Web,
} from '../account-web.ts';
import { APP_ORIGIN } from '../config.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TYPE_NAME = /^[a-z0-9_]{1,64}$/;
/** Control characters, line/paragraph breaks and Unicode bidi overrides. */
const MARKS =
  /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu;
const GRAPHEMES = new Intl.Segmenter('en', { granularity: 'grapheme' });

const TITLE_MAX = 200;
const DESCRIPTION_MAX = 400;
const NAME_MAX = 80;

const TASK_TYPES: ReadonlySet<string> = new Set([
  'task_assigned',
  'task_updated',
  'task_completed',
  'task_reopened',
  'task_moved',
  'task_mention',
  'task_title_changed',
  'task_description_changed',
  'task_priority_changed',
  'task_due_date_changed',
  'task_start_date_changed',
  'task_estimation_changed',
  'task_label_added',
  'task_label_removed',
  'task_project_linked',
  'task_project_unlinked',
  'task_assignee_added',
  'task_assignee_removed',
  'task_deleted',
  'task_restored',
  'deadline_reminder',
]);

const CHAT_TYPES: ReadonlySet<string> = new Set([
  'chat_message',
  'chat_mention',
]);

const TRACK_TYPES: ReadonlySet<string> = new Set([
  'time_tracking_request_submitted',
  'time_tracking_request_approved',
  'time_tracking_request_rejected',
  'time_tracking_request_needs_info',
  'time_tracking_request_resubmitted',
]);

/** The website has ended the sign-in, or takes it no longer. */
export const isSignInRefused = (error: unknown): boolean =>
  error instanceof Refused && [401, 403].includes(error.status);

export const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && UUID.test(value);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Cuts user-supplied text to a safe plain-text line with no bidi/control marks. */
export function cleanNotificationText(raw: unknown, max: number): string {
  if (typeof raw !== 'string') return '';
  const folded = raw
    .slice(0, max * 4)
    .normalize('NFC')
    .replace(MARKS, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  let out = '';
  let count = 0;
  for (const { segment } of GRAPHEMES.segment(folded)) {
    count += 1;
    if (count > max) break;
    out += segment;
  }
  return out.trim();
}

export function notificationAppOf(
  type: string,
  entityType: string | null
): NotificationApp {
  if (
    entityType === 'task' ||
    type.startsWith('task_') ||
    type === 'deadline_reminder'
  )
    return 'tasks';
  if (type.startsWith('mail_')) return 'mail';
  if (entityType === 'chat_conversation' || type.startsWith('chat_'))
    return 'chat';
  if (
    entityType === 'time_tracking_request' ||
    type.startsWith('time_tracking_')
  )
    return 'track';
  if (type.startsWith('workspace_')) return 'workspaces';
  return 'account';
}

/**
 * Builds a fixed first-party target URL from checked UUIDs only. Never reads
 * any URL from server `data`. Unknown types or malformed UUIDs return null.
 */
export function buildTargetUrl(row: {
  type: string;
  entityType: string | null;
  entityId: string | null;
  wsId: string | null;
  data: Record<string, unknown> | null;
}): string | null {
  const { type, entityType, data } = row;
  const wsId = isUuid(row.wsId) ? row.wsId : null;
  const entityId = isUuid(row.entityId) ? row.entityId : null;
  if (TASK_TYPES.has(type) && entityType === 'task' && entityId && wsId)
    return `${APP_ORIGIN}/tasks/${wsId}/tasks/${entityId}`;

  if (type === 'mail_received') {
    const mailboxId = isUuid(data?.mailboxId) ? data.mailboxId : null;
    const threadId = isUuid(data?.threadId) ? data.threadId : null;
    if (!mailboxId || !threadId) return null;
    return `${APP_ORIGIN}/mail/personal?mailbox=${mailboxId}&thread=${threadId}`;
  }

  if (CHAT_TYPES.has(type) && entityType === 'chat_conversation' && wsId) {
    const conversationId =
      entityId ??
      (isUuid(data?.conversation_id) ? data.conversation_id : null) ??
      (isUuid(data?.conversationId) ? data.conversationId : null);
    if (!conversationId) return null;
    return `${APP_ORIGIN}/chat/${wsId}?conversationId=${conversationId}`;
  }

  if (entityType === 'meet_mira_terms' && wsId)
    return `${APP_ORIGIN}/${wsId}/settings`;

  if (
    TRACK_TYPES.has(type) &&
    entityType === 'time_tracking_request' &&
    entityId &&
    wsId
  )
    return `${APP_ORIGIN}/track/${wsId}/requests`;

  // Workspace invitations only open the website notifications page; never accepted here.
  if (type === 'workspace_invite' && !data?.action_taken)
    return `${APP_ORIGIN}/personal/notifications`;

  return null;
}

/** Internal record kept only in main; renderer receives only `item`. */
export type MainNotificationRecord = {
  readonly id: string;
  readonly wsId: string | null;
  readonly targetUrl: string | null;
  readonly stackSignature: string | null;
  item: NotificationItem;
};

export type ListAnswer = {
  readonly records: MainNotificationRecord[];
  readonly total: number;
};

function parseRow(
  raw: unknown,
  workspaceNames: ReadonlyMap<string, string>,
  stackKeyOf: (signature: string) => string
): MainNotificationRecord {
  if (!isRecord(raw)) throw new Error('Invalid notification row');
  const id = isUuid(raw.id) ? raw.id : null;
  const type =
    typeof raw.type === 'string' && TYPE_NAME.test(raw.type) ? raw.type : null;
  const createdAt =
    typeof raw.created_at === 'string' &&
    raw.created_at.length > 0 &&
    !Number.isNaN(Date.parse(raw.created_at))
      ? raw.created_at
      : null;
  if (!id || !type || !createdAt)
    throw new Error('Missing required notification fields');
  if (
    raw.read_at !== null &&
    raw.read_at !== undefined &&
    typeof raw.read_at !== 'string'
  )
    throw new Error('Invalid read_at field');

  const data = isRecord(raw.data) ? raw.data : null;
  const entityType =
    typeof raw.entity_type === 'string' && raw.entity_type.length <= 64
      ? raw.entity_type
      : null;
  const entityId = isUuid(raw.entity_id) ? raw.entity_id : null;
  const wsId = isUuid(raw.ws_id) ? raw.ws_id : null;
  const read = typeof raw.read_at === 'string' && raw.read_at.length > 0;
  const needsAction = type === 'workspace_invite' && !data?.action_taken;
  const app = notificationAppOf(type, entityType);
  const targetUrl = buildTargetUrl({ type, entityType, entityId, wsId, data });
  const stackSignature =
    entityType && entityId && !needsAction
      ? `${type}:${entityType}:${entityId}`
      : null;

  // Never read or expose actor email; only display_name.
  const actor = isRecord(raw.actor) ? raw.actor : null;
  const actorName =
    cleanNotificationText(actor?.display_name, NAME_MAX) || null;
  const workspaceName = wsId ? (workspaceNames.get(wsId) ?? null) : null;

  const item: NotificationItem = {
    id,
    type,
    app,
    title: cleanNotificationText(raw.title, TITLE_MAX),
    description: cleanNotificationText(raw.description, DESCRIPTION_MAX),
    createdAt,
    read,
    needsAction,
    canOpen: targetUrl !== null,
    groupKey: stackSignature ? stackKeyOf(stackSignature) : null,
    actorName,
    workspaceName,
  };
  return { id, wsId, targetUrl, stackSignature, item };
}

export async function fetchNotificationsList(
  web: Web,
  query: {
    filter: NotificationFilter;
    wsId: string | null;
    offset: number;
    limit?: number;
  },
  workspaces: readonly NotificationWorkspace[],
  stackKeyOf: (signature: string) => string,
  signal?: AbortSignal
): Promise<ListAnswer> {
  const limit = query.limit ?? NOTIFICATION_PAGE_SIZE;
  const params = new URLSearchParams({
    limit: String(limit),
    offset: String(query.offset),
  });
  if (query.filter === 'unread') params.set('unreadOnly', 'true');
  if (query.wsId !== null) {
    if (!isUuid(query.wsId)) throw new Error('Invalid workspace id');
    params.set('wsId', query.wsId);
  }
  const answer = await readAccountAt(
    web,
    `/api/v1/notifications?${params.toString()}`,
    signal
  );
  if (
    !isRecord(answer) ||
    !Array.isArray(answer.notifications) ||
    typeof answer.count !== 'number' ||
    !Number.isSafeInteger(answer.count) ||
    answer.count < 0
  )
    throw new Error('Invalid notifications answer');

  const workspaceNames = new Map(workspaces.map((ws) => [ws.id, ws.name]));
  const records = answer.notifications.map((row) =>
    parseRow(row, workspaceNames, stackKeyOf)
  );
  return { records, total: answer.count };
}

export async function patchOneRead(
  web: Web,
  id: string,
  read: boolean
): Promise<void> {
  if (!isUuid(id)) throw new Error('Invalid notification id');
  await patchNotificationsAt(web, `/api/v1/notifications/${id}`, { read });
}

export async function patchAllRead(
  web: Web,
  wsId: string | null
): Promise<void> {
  if (wsId !== null && !isUuid(wsId)) throw new Error('Invalid workspace id');
  const body = wsId
    ? { action: 'mark_all_read', wsId }
    : { action: 'mark_all_read' };
  await patchNotificationsAt(web, '/api/v1/notifications', body);
}
