import 'server-only';
import type { DurableObjectNamespace } from '@cloudflare/workers-types';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  withDurableMiraOwnerNoticeLock,
  withRealmMiraOwnerNoticeLock,
} from '../../../cloudflare/live/mira-owner-notice-lock';
import { MeetCallAccessError } from '../../call/lib/call-access';
import {
  callRoomService,
  type MeetCallRouteAccess,
} from '../../call/server/room-service';
import { readMiraWorkspaceOwnerId } from './mira-attestation';
import { readStoredMeetAiWorkspaceOptIn } from './workspace-acceptance';

/** Notification code the owner's notification list renders in their locale. */
export const MIRA_ENABLE_REQUEST_CODE = 'meet_mira_enable_requested';
/** Notification entity: the meeting whose participants asked for Mira. */
export const MIRA_ENABLE_REQUEST_ENTITY = 'meet_mira_terms';
/** Most owner notices one workspace sends within the rate window. */
export const MIRA_ENABLE_REQUEST_LIMIT = 3;
export const MIRA_ENABLE_REQUEST_WINDOW_MS = 60 * 60_000;

export type MiraOwnerNoticeOutcome =
  | 'sent'
  | 'duplicate'
  | 'rate_limited'
  | 'not_needed';

type NoticeTarget = { workspaceId: string; ownerId: string; meetingId: string };

/** The notification store, injectable so the rules are testable. */
export type MiraOwnerNoticeStore = {
  /** Whether the owner already has this meeting's notice. */
  hasNotice: (target: NoticeTarget) => Promise<boolean>;
  /** The owner's notices for the workspace created since `since`. */
  countSince: (target: NoticeTarget, since: Date) => Promise<number>;
  create: (target: NoticeTarget) => Promise<void>;
};

/**
 * Tells the workspace owner, outside the meeting, that someone in it asked
 * for Mira while the workspace has not accepted the current Mira terms. One
 * notice per workspace and meeting, at most `MIRA_ENABLE_REQUEST_LIMIT` per
 * workspace each window, through the owner's own notification preferences.
 * The notice names no participant and carries nothing said in the meeting;
 * it links to the workspace setting where the owner accepts the terms.
 */
export async function notifyMiraOwnerOfEnableRequest(
  access: MeetCallRouteAccess,
  store: MiraOwnerNoticeStore = supabaseNoticeStore,
  now = () => new Date()
): Promise<MiraOwnerNoticeOutcome> {
  // Only a participant present in the room may ask.
  await callRoomService(access, { action: 'mira.room.read' });
  const workspaceId = access.meeting.ws_id;
  const optIn = await readStoredMeetAiWorkspaceOptIn(workspaceId);
  if (optIn === 'unreadable')
    throw new MeetCallAccessError(
      503,
      'Try asking again',
      'temporary_error_retry'
    );
  if (optIn === 'accepted') return 'not_needed';
  const ownerId = await readMiraWorkspaceOwnerId(workspaceId);
  // The owner in the meeting accepts there; nobody else needs telling.
  if (!ownerId || ownerId === access.user.id) return 'not_needed';
  const target = { workspaceId, ownerId, meetingId: access.meeting.id };
  return deliver(store, target, now());
}

async function deliver(
  store: MiraOwnerNoticeStore,
  target: NoticeTarget,
  now: Date
): Promise<MiraOwnerNoticeOutcome> {
  // One workspace lock covers every isolate. The meeting cap and the hourly
  // cap are decided only while it is held, so concurrent participants cannot
  // both pass the checks.
  return withWorkspaceNoticeLock(target.workspaceId, () =>
    deliverLocked(store, target, now)
  );
}

async function deliverLocked(
  store: MiraOwnerNoticeStore,
  target: NoticeTarget,
  now: Date
): Promise<MiraOwnerNoticeOutcome> {
  if (await store.hasNotice(target)) return 'duplicate';
  const since = new Date(now.getTime() - MIRA_ENABLE_REQUEST_WINDOW_MS);
  if ((await store.countSince(target, since)) >= MIRA_ENABLE_REQUEST_LIMIT)
    return 'rate_limited';
  try {
    await store.create(target);
  } catch (error) {
    if (isDuplicateNotice(error)) return 'duplicate';
    throw error;
  }
  return 'sent';
}

async function withWorkspaceNoticeLock<T>(
  workspaceId: string,
  run: () => Promise<T>
): Promise<T> {
  const namespace = await readMeetLiveNamespace();
  if (!namespace) return withRealmMiraOwnerNoticeLock(workspaceId, run);
  try {
    return await withDurableMiraOwnerNoticeLock(namespace, workspaceId, run);
  } catch (error) {
    if (error instanceof MeetCallAccessError) throw error;
    throw noticeUnavailable();
  }
}

async function readMeetLiveNamespace(): Promise<DurableObjectNamespace | null> {
  try {
    const { getCloudflareContext } = await import('@opennextjs/cloudflare');
    const { env } = await getCloudflareContext({ async: true });
    const namespace = (env as { MEET_LIVE?: DurableObjectNamespace }).MEET_LIVE;
    return namespace ?? null;
  } catch {
    return null;
  }
}

function isDuplicateNotice(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === '23505'
  );
}

const noticeRows = async (target: NoticeTarget) => {
  const db = await createAdminClient({ noCookie: true });
  // Returned unawaited inside an object: the query builder is thenable.
  return {
    query: db
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', target.ownerId)
      .eq('ws_id', target.workspaceId)
      .eq('code', MIRA_ENABLE_REQUEST_CODE),
  };
};

const supabaseNoticeStore: MiraOwnerNoticeStore = {
  async hasNotice(target) {
    const { query } = await noticeRows(target);
    const { count, error } = await query.eq('entity_id', target.meetingId);
    if (error) throw noticeUnavailable();
    return (count ?? 0) > 0;
  },
  async countSince(target, since) {
    const { query } = await noticeRows(target);
    const { count, error } = await query.gte('created_at', since.toISOString());
    if (error) throw noticeUnavailable();
    return count ?? 0;
  },
  async create(target) {
    const db = await createAdminClient({ noCookie: true });
    // English text is the fallback for apps without the code's strings.
    const { error } = await db.rpc('create_notification', {
      p_ws_id: target.workspaceId,
      p_user_id: target.ownerId,
      p_type: 'system_announcement',
      p_code: MIRA_ENABLE_REQUEST_CODE,
      p_title: 'Mira is waiting for your workspace terms',
      p_description:
        'Someone in a meeting asked to use Mira. Accept the current Mira terms in workspace settings to turn it on.',
      p_data: { meetingId: target.meetingId, blocker: 'workspace_terms' },
      p_entity_type: MIRA_ENABLE_REQUEST_ENTITY,
      p_entity_id: target.meetingId,
      p_scope: 'workspace',
      p_priority: 'high',
    });
    if (error) {
      if (isDuplicateNotice(error)) throw error;
      throw noticeUnavailable();
    }
  },
};

function noticeUnavailable() {
  console.error('Mira owner notice failed');
  return new MeetCallAccessError(
    503,
    'Try asking again',
    'temporary_error_retry'
  );
}
