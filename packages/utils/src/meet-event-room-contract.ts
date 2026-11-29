import { z } from 'zod';

const reserved = new Set([
  'admin',
  'api',
  'auth',
  'e',
  'help',
  'login',
  'meet',
  'new',
  'r',
  'settings',
  'support',
]);
export const eventRoomSlug = z
  .string()
  .min(3)
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u)
  .refine((slug) => !reserved.has(slug));
const shortSlug = eventRoomSlug.refine(
  (slug) => slug.length <= 32 && slug !== 'edufest'
);
const ids = (limit: number) =>
  z
    .array(z.uuid().transform((id) => id.toLowerCase()))
    .max(limit)
    .refine((values) => new Set(values).size === values.length)
    .transform((values) => values.sort());

export const eventRoomAccessMode = z.enum(['link', 'signed_in', 'allowlist']);
export const eventRoomActivity = z.enum([
  'polls',
  'forms',
  'timer',
  'whiteboard',
]);
const flags = {
  title: z.string().trim().min(1).max(160),
  hostIds: ids(20).refine((values) => values.length > 0),
  coHostIds: ids(20),
  accessMode: eventRoomAccessMode,
  allowlistUserIds: ids(100),
  waitingRoom: z.boolean(),
  recording: z.boolean(),
  transcription: z.boolean(),
  mira: z.boolean(),
  pinnedQr: z.boolean(),
  defaultActivities: z
    .array(eventRoomActivity)
    .max(4)
    .refine((values) => new Set(values).size === values.length),
  capacity: z.number().int().min(1).max(100),
  enabled: z.boolean(),
};
const eventRoomSettings = z.strictObject(flags);
export const createEventRoom = eventRoomSettings
  .extend({
    slug: eventRoomSlug,
    wsId: z.uuid().transform((id) => id.toLowerCase()),
    shortSlug: shortSlug.optional(),
    shortLinkMode: z.enum(['ensure', 'adopt']).default('ensure'),
    coHostIds: flags.coHostIds.default([]),
    accessMode: flags.accessMode.default('signed_in'),
    allowlistUserIds: flags.allowlistUserIds.default([]),
    waitingRoom: flags.waitingRoom.default(true),
    recording: flags.recording.default(false),
    transcription: flags.transcription.default(false),
    mira: flags.mira.default(false),
    pinnedQr: flags.pinnedQr.default(false),
    defaultActivities: flags.defaultActivities.default([]),
    capacity: flags.capacity.default(100),
    enabled: flags.enabled.default(true),
  })
  .transform(({ shortSlug: alias, ...input }, context) => {
    const parsed = shortSlug.safeParse(alias ?? input.slug);
    if (!parsed.success) {
      context.addIssue({
        code: 'custom',
        input: alias ?? input.slug,
        path: ['shortSlug'],
        message: 'Invalid alias',
      });
      return z.NEVER;
    }
    return { ...input, shortSlug: parsed.data };
  });
export const updateEventRoom = eventRoomSettings
  .partial()
  .refine((updates) => Object.keys(updates).length > 0);
export type EventRoomUpdate = z.infer<typeof updateEventRoom>;

const eventRoomRow = z.object({
  id: z.uuid(),
  ws_id: z.uuid(),
  slug: eventRoomSlug,
  short_slug: shortSlug,
  meeting_id: z.uuid(),
  archived_at: z.string().nullable(),
  deleted_at: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  created_by: z.uuid(),
  updated_by: z.uuid(),
  title: flags.title,
  host_ids: flags.hostIds,
  co_host_ids: flags.coHostIds,
  access_mode: flags.accessMode,
  allowlist_user_ids: flags.allowlistUserIds,
  waiting_room: flags.waitingRoom,
  recording: flags.recording,
  transcription: flags.transcription,
  mira: flags.mira,
  pinned_qr: flags.pinnedQr,
  default_activities: flags.defaultActivities,
  capacity: flags.capacity,
  enabled: flags.enabled,
});

export const eventRoomWriteResult = z.union([
  z.object({ room: eventRoomRow }),
  z.object({ dryRun: z.literal(true) }),
  z.object({
    error: z.enum([
      'forbidden',
      'invalid_input',
      'slug_taken',
      'alias_conflict',
      'alias_not_found',
      'not_found',
      'room_archived',
    ]),
  }),
]);

export { eventRoomRow };
export type EventRoomRow = z.infer<typeof eventRoomRow>;

export function eventRoomEnabled(value: string | undefined) {
  return value === 'true';
}

export function eventRoomRefusal(
  room: EventRoomRow,
  meetingId: string,
  enabled: boolean
) {
  if (room.archived_at) return 'room_archived';
  if (!room.enabled || room.meeting_id !== meetingId) return 'room_disabled';
  if (!enabled) return 'feature_disabled';
  return null;
}

export function eventRoomAccess(room: EventRoomRow, actorId: string | null) {
  if (actorId && room.host_ids.includes(actorId)) return 'host';
  if (actorId && room.co_host_ids.includes(actorId)) return 'cohost';
  if (room.access_mode === 'link') return 'participant';
  if (!actorId) return 'sign_in_required';
  if (
    room.access_mode === 'signed_in' ||
    room.allowlist_user_ids.includes(actorId)
  )
    return 'participant';
  return 'access_denied';
}

export function eventRoomJoinUrl(slug: string) {
  return `https://tuturuuu.com/meet/e/${slug}`;
}

export function eventRoomTokenPolicy(room: EventRoomRow) {
  return {
    waitingRoom: room.waiting_room,
    allowAnonymousGuests: room.access_mode === 'link',
    recording: room.recording,
    transcription: room.transcription,
    mira: room.mira,
    pinnedQr: room.pinned_qr,
    defaultActivity: room.default_activities[0],
  };
}

export function eventRoomWriteFields(input: EventRoomUpdate) {
  return {
    title: input.title,
    host_ids: input.hostIds,
    co_host_ids: input.coHostIds,
    access_mode: input.accessMode,
    allowlist_user_ids: input.allowlistUserIds,
    waiting_room: input.waitingRoom,
    recording: input.recording,
    transcription: input.transcription,
    mira: input.mira,
    pinned_qr: input.pinnedQr,
    default_activities: input.defaultActivities,
    capacity: input.capacity,
    enabled: input.enabled,
  };
}
