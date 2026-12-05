import 'server-only';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  AccountServiceError,
  accountPrivateRpc,
} from '@tuturuuu/utils/account-benefits-server';
import { z } from 'zod';
import { MeetCallAccessError } from '../lib/call-access';
import {
  isReservedMetadataKey,
  mergeMetadataPatch,
} from '../lib/metadata-patch';
import { callRoomService, type MeetCallRouteAccess } from './room-service';

type Access = MeetCallRouteAccess;

export const MEET_ACTIVITY_KINDS = [
  'board',
  'programming',
  'document',
  'polls',
  'quiz',
  'live-qa',
  'live-flashcards',
  'live-game',
  'live-icebreaker',
  'live-assessment',
  'upskii',
  'pen-whiteboard',
  'timers',
  'whiteboard',
  'breakouts',
] as const;

export type MeetActivityKind = (typeof MEET_ACTIVITY_KINDS)[number];
export const meetActivityKindSchema = z.enum(MEET_ACTIVITY_KINDS);

/** Maps stage activity ids (e.g. `tool:live-flashcards`, `board`) to DB kinds. */
export function normalizeMeetActivityKind(
  activityId: string
): MeetActivityKind | null {
  const bare = activityId.startsWith('tool:')
    ? activityId.slice('tool:'.length)
    : activityId;
  const parsed = meetActivityKindSchema.safeParse(bare);
  return parsed.success ? parsed.data : null;
}

const METADATA_MAX_BYTES = 65536;

const fitsMetadataLimit = (value: Record<string, unknown>) =>
  Buffer.byteLength(JSON.stringify(value), 'utf8') <= METADATA_MAX_BYTES;

const metadataSchema = z
  .record(z.string(), z.unknown())
  .refine(fitsMetadataLimit, {
    message: 'Metadata too large',
  });

/**
 * Checks the raw body keys: the record parse drops `__proto__` on its own, so
 * a refine on its output could not see that key to refuse it.
 */
const metadataPatchSchema = z
  .unknown()
  .refine(
    (value) =>
      typeof value !== 'object' ||
      value === null ||
      !Object.keys(value).some(isReservedMetadataKey),
    { message: 'Reserved metadata key' }
  )
  .pipe(metadataSchema);

export const activityInstanceActionSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('ensure'),
    activityKind: meetActivityKindSchema,
    title: z.string().trim().min(1).max(120),
    externalResourceId: z.uuid().nullable().optional(),
    metadata: metadataSchema.optional(),
  }),
  z.strictObject({
    action: z.literal('create'),
    activityKind: meetActivityKindSchema,
    title: z.string().trim().min(1).max(120),
    externalResourceId: z.uuid().nullable().optional(),
    metadata: metadataSchema.optional(),
  }),
  z.strictObject({
    action: z.literal('link'),
    activityKind: meetActivityKindSchema,
    title: z.string().trim().min(1).max(120),
    externalResourceId: z.uuid(),
    metadata: metadataSchema.optional(),
  }),
  z.strictObject({
    action: z.literal('switch'),
    instanceId: z.uuid(),
  }),
  z
    .strictObject({
      action: z.literal('update'),
      instanceId: z.uuid(),
      /** Narrows the server's instance lookup to one kind. */
      activityKind: meetActivityKindSchema.optional(),
      title: z.string().trim().min(1).max(120).optional(),
      /** Replaces the instance's metadata. */
      metadata: metadataSchema.optional(),
      /**
       * Top-level keys merged into the stored metadata; a null value removes
       * its key. Lets a caller change one setting without sending back the
       * rest of the metadata from a possibly stale copy.
       */
      metadataPatch: metadataPatchSchema.optional(),
      /**
       * The instance the caller believes is active for this kind. A save made
       * from a stale view (another manager already switched) is refused.
       */
      expectedActiveInstanceId: z.uuid().optional(),
    })
    .refine((value) => !(value.metadata && value.metadataPatch), {
      message: 'Send metadata or metadataPatch, not both',
    }),
]);

export type ActivityInstanceAction = z.infer<
  typeof activityInstanceActionSchema
>;

export interface MeetActivityInstanceRow {
  id: string;
  ws_id: string;
  series_key: string;
  meeting_id: string | null;
  activity_kind: MeetActivityKind;
  title: string;
  external_resource_id: string | null;
  metadata: Record<string, unknown>;
  is_active: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  last_used_at: string;
}

export interface MeetActivityInstance {
  id: string;
  seriesKey: string;
  meetingId: string | null;
  activityKind: MeetActivityKind;
  title: string;
  externalResourceId: string | null;
  metadata: Record<string, unknown>;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string;
}

export function mapActivityInstance(
  row: MeetActivityInstanceRow
): MeetActivityInstance {
  return {
    id: row.id,
    seriesKey: row.series_key,
    meetingId: row.meeting_id,
    activityKind: row.activity_kind,
    title: row.title,
    externalResourceId: row.external_resource_id,
    metadata:
      row.metadata &&
      typeof row.metadata === 'object' &&
      !Array.isArray(row.metadata)
        ? row.metadata
        : {},
    isActive: row.is_active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastUsedAt: row.last_used_at,
  };
}

const isGuest = (access: Access) => 'guest' in access && access.guest === true;

function requireWorkspaceMember(access: Access) {
  if (isGuest(access) || !access.canReadWorkspace)
    throw new MeetCallAccessError(403, 'Workspace membership required');
  return access;
}

async function canManageActivity(access: Access) {
  if (isGuest(access) || !access.canReadWorkspace) return false;
  if (access.isHost) return true;
  const db = await createAdminClient({ noCookie: true });
  const { data, error } = await db.rpc('has_workspace_permission', {
    p_permission: 'admin',
    p_user_id: access.user.id,
    p_ws_id: access.meeting.ws_id,
  });
  if (error) throw new MeetCallAccessError(503, 'Permission unavailable');
  return data === true;
}

async function rpc<T>(name: string, args: Record<string, unknown>) {
  try {
    return await accountPrivateRpc<T>(name, args);
  } catch (error) {
    if (error instanceof AccountServiceError)
      throw new MeetCallAccessError(
        error.status,
        'Activity instance action failed'
      );
    throw error;
  }
}

export async function listMeetingActivityInstances(
  access: Access,
  activityKind?: MeetActivityKind
) {
  const member = requireWorkspaceMember(access);
  await callRoomService(access, { action: 'programming.read' });
  const [rows, manage] = await Promise.all([
    rpc<MeetActivityInstanceRow[] | null>('list_meet_activity_instances', {
      p_actor_id: member.user.id,
      p_meeting_id: access.meeting.id,
      p_activity_kind: activityKind ?? null,
    }),
    canManageActivity(access),
  ]);
  const instances = (rows ?? []).map(mapActivityInstance);
  const active =
    instances.find((item) => item.isActive) ?? instances[0] ?? null;
  return {
    canManage: manage,
    seriesKey: active?.seriesKey ?? `meeting:${access.meeting.id}`,
    activeInstanceId: active?.id ?? null,
    instances,
  };
}

export async function runMeetingActivityInstanceAction(
  access: Access,
  action: ActivityInstanceAction
) {
  const member = requireWorkspaceMember(access);
  await callRoomService(access, { action: 'programming.read' });
  const actorId = member.user.id;
  const meetingId = access.meeting.id;

  if (
    action.action === 'ensure' ||
    action.action === 'create' ||
    action.action === 'link'
  ) {
    if (action.externalResourceId && action.activityKind !== 'board') {
      throw new MeetCallAccessError(
        400,
        'Use the owning activity to link this resource'
      );
    }
    const mode =
      action.action === 'ensure'
        ? 'reuse_or_create'
        : action.action === 'create'
          ? 'create_fresh'
          : 'link_or_activate';
    const row = await rpc<MeetActivityInstanceRow>(
      'upsert_meet_activity_instance',
      {
        p_actor_id: actorId,
        p_meeting_id: meetingId,
        p_activity_kind: action.activityKind,
        p_title: action.title,
        p_external_resource_id: action.externalResourceId ?? null,
        p_metadata: action.metadata ?? {},
        p_mode: mode,
      }
    );
    return { instance: mapActivityInstance(row) };
  }

  if (action.action === 'switch') {
    const row = await rpc<MeetActivityInstanceRow>(
      'activate_meet_activity_instance',
      {
        p_actor_id: actorId,
        p_meeting_id: meetingId,
        p_instance_id: action.instanceId,
      }
    );
    return { instance: mapActivityInstance(row) };
  }

  let metadata = action.metadata ?? null;
  if (action.expectedActiveInstanceId || action.metadataPatch) {
    const rows = await listInstancesOfKind(
      actorId,
      meetingId,
      action.activityKind ?? null
    );
    const target = rows.find((item) => item.id === action.instanceId);
    if (!target)
      throw new MeetCallAccessError(404, 'Activity instance not found');
    if (action.expectedActiveInstanceId) {
      const active = rows.find(
        (item) => item.is_active && item.activity_kind === target.activity_kind
      );
      if (active?.id !== action.expectedActiveInstanceId)
        throw new MeetCallAccessError(409, 'Activity instance changed');
    }
    // The deck the room is on cannot be archived; a stale picker would
    // otherwise hide the active deck from every host.
    if (action.metadataPatch?.archived === true && target.is_active) {
      // Only a manager learns which deck is active.
      if (!(await canManageActivity(access)))
        throw new MeetCallAccessError(403, 'Activity management required');
      throw new MeetCallAccessError(409, 'Active activity instance');
    }
    // The read and the write are separate calls, so a concurrent writer of the
    // same key can still win; other keys are never rewritten from a stale copy.
    if (action.metadataPatch) {
      metadata = mergeMetadataPatch(
        mapActivityInstance(target).metadata,
        action.metadataPatch
      );
      if (!fitsMetadataLimit(metadata))
        throw new MeetCallAccessError(413, 'Metadata too large');
    }
  }

  const row = await rpc<MeetActivityInstanceRow>(
    'update_meet_activity_instance_state',
    {
      p_actor_id: actorId,
      p_meeting_id: meetingId,
      p_instance_id: action.instanceId,
      p_title: action.title ?? null,
      p_metadata: metadata,
    }
  );
  return { instance: mapActivityInstance(row) };
}

export { mergeMetadataPatch };

/**
 * The series instances the stale-save check and metadata merges read. The
 * active check runs before the write, so it narrows (does not close) the
 * window between two managers switching at the same moment.
 */
async function listInstancesOfKind(
  actorId: string,
  meetingId: string,
  kind: MeetActivityKind | null
) {
  return (
    (await rpc<MeetActivityInstanceRow[] | null>(
      'list_meet_activity_instances',
      {
        p_actor_id: actorId,
        p_meeting_id: meetingId,
        p_activity_kind: kind,
      }
    )) ?? []
  );
}

/**
 * Best-effort read of persisted series instances for internal server services
 * (Whiteboard, Co-Programming). Returns empty when unavailable.
 */
export async function readSeriesActivityInstancesSafe(
  actorId: string,
  meetingId: string,
  activityKind: MeetActivityKind
): Promise<MeetActivityInstance[]> {
  try {
    const rows = await accountPrivateRpc<MeetActivityInstanceRow[] | null>(
      'list_meet_activity_instances',
      {
        p_actor_id: actorId,
        p_meeting_id: meetingId,
        p_activity_kind: activityKind,
      }
    );
    return Array.isArray(rows) ? rows.map(mapActivityInstance) : [];
  } catch {
    return [];
  }
}

/**
 * Best-effort persistence sync for first-party activities (Whiteboard,
 * Co-Programming) so create/link/select operations update the active series
 * instance without breaking callers when the persistence RPC is unavailable.
 */
export async function syncSeriesActivityInstanceSafe(input: {
  actorId: string;
  meetingId: string;
  activityKind: MeetActivityKind;
  title: string;
  externalResourceId: string | null;
  metadata?: Record<string, unknown>;
  mode: 'reuse_or_create' | 'create_fresh' | 'link_or_activate';
}): Promise<MeetActivityInstance | null> {
  try {
    const row = await accountPrivateRpc<MeetActivityInstanceRow | null>(
      'upsert_meet_activity_instance',
      {
        p_actor_id: input.actorId,
        p_meeting_id: input.meetingId,
        p_activity_kind: input.activityKind,
        p_title: input.title.trim().slice(0, 120) || input.activityKind,
        p_external_resource_id: input.externalResourceId,
        p_metadata: input.metadata ?? {},
        p_mode: input.mode,
      }
    );
    return row && typeof row === 'object' && 'id' in row
      ? mapActivityInstance(row)
      : null;
  } catch {
    return null;
  }
}
