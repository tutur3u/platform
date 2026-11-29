import type {
  MeetEventRoom,
  MeetEventRoomCreateInput,
  MeetEventRoomUpdate,
} from '@tuturuuu/internal-api/infrastructure/meet-event-rooms';
import {
  createEventRoom,
  eventRoomAccessMode,
  eventRoomActivity,
  eventRoomSlug,
  updateEventRoom,
} from '@tuturuuu/utils/meet-event-room-contract';
import { z } from 'zod';

/**
 * Form-side validation for event rooms. Messages are i18n keys under
 * `meet-event-rooms.errors`. Slug rules and the final payload come from the
 * shared event room contract, which the API also enforces.
 */
export const EVENT_ROOM_TITLE_MAX = 160;
export const EVENT_ROOM_SHORT_SLUG_MAX = 32;
export const EVENT_ROOM_PEOPLE_MAX = 20;
export const EVENT_ROOM_ALLOWLIST_MAX = 100;
export const EVENT_ROOM_CAPACITY_MAX = 100;

export const EVENT_ROOM_ACCESS_MODES = eventRoomAccessMode.options;
export const EVENT_ROOM_ACTIVITIES = eventRoomActivity.options;

const slugField = z
  .string()
  .trim()
  .refine((value) => eventRoomSlug.safeParse(value).success, 'slug_format');

const accountIds = (max: number, message: string) =>
  z.array(z.uuid()).max(max, message);

export const eventRoomFormSchema = z.object({
  wsId: z.string().refine((value) => z.uuid().safeParse(value).success, {
    message: 'workspace_required',
  }),
  title: z
    .string()
    .trim()
    .min(1, 'title_required')
    .max(EVENT_ROOM_TITLE_MAX, 'title_length'),
  slug: slugField,
  shortSlug: z
    .string()
    .trim()
    .refine(
      (value) =>
        value === '' ||
        (value.length <= EVENT_ROOM_SHORT_SLUG_MAX &&
          eventRoomSlug.safeParse(value).success),
      'short_slug_format'
    ),
  hostIds: accountIds(EVENT_ROOM_PEOPLE_MAX, 'people_max').min(
    1,
    'hosts_required'
  ),
  coHostIds: accountIds(EVENT_ROOM_PEOPLE_MAX, 'people_max'),
  accessMode: eventRoomAccessMode,
  allowlistUserIds: accountIds(EVENT_ROOM_ALLOWLIST_MAX, 'allowlist_max'),
  waitingRoom: z.boolean(),
  recording: z.boolean(),
  transcription: z.boolean(),
  mira: z.boolean(),
  pinnedQr: z.boolean(),
  defaultActivities: z.array(eventRoomActivity),
  capacity: z
    .string()
    .trim()
    .refine(
      (value) =>
        /^\d+$/.test(value) &&
        Number(value) >= 1 &&
        Number(value) <= EVENT_ROOM_CAPACITY_MAX,
      'capacity_range'
    ),
});

export type EventRoomFormValues = z.infer<typeof eventRoomFormSchema>;
export type EventRoomFormField = keyof EventRoomFormValues;

/** Matches the API defaults so an untouched form creates the default room. */
export const EVENT_ROOM_FORM_DEFAULTS: EventRoomFormValues = {
  wsId: '',
  title: '',
  slug: '',
  shortSlug: '',
  hostIds: [],
  coHostIds: [],
  accessMode: 'signed_in',
  allowlistUserIds: [],
  waitingRoom: true,
  recording: false,
  transcription: false,
  mira: false,
  pinnedQr: false,
  defaultActivities: [],
  capacity: '100',
};

/** Fields fixed at creation. */
export const EVENT_ROOM_CREATE_ONLY_FIELDS = [
  'wsId',
  'slug',
  'shortSlug',
] as const satisfies readonly EventRoomFormField[];

/** Suggests a slug from a title: lowercase ASCII words joined by hyphens. */
export function slugifyEventRoomTitle(title: string) {
  return title
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '');
}

const UUID_TOKEN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

/** Splits pasted text into lowercase account UUIDs and rejected tokens. */
export function parseAccountIds(text: string) {
  const ids: string[] = [];
  const rejected: string[] = [];
  for (const token of text.split(/[\s,;]+/u).filter(Boolean)) {
    if (UUID_TOKEN.test(token)) ids.push(token.toLowerCase());
    else rejected.push(token);
  }
  return { ids, rejected };
}

export function eventRoomToFormValues(
  room: MeetEventRoom
): EventRoomFormValues {
  return {
    wsId: room.wsId,
    title: room.title,
    slug: room.slug,
    shortSlug: room.shortSlug,
    hostIds: room.hostIds,
    coHostIds: room.coHostIds,
    accessMode: room.accessMode,
    allowlistUserIds: room.allowlistUserIds,
    waitingRoom: room.waitingRoom,
    recording: room.recording,
    transcription: room.transcription,
    mira: room.mira,
    pinnedQr: room.pinnedQr,
    defaultActivities: room.defaultActivities,
    capacity: String(room.capacity),
  };
}

function settings(values: EventRoomFormValues) {
  return {
    title: values.title.trim(),
    hostIds: values.hostIds,
    coHostIds: values.coHostIds,
    accessMode: values.accessMode,
    allowlistUserIds:
      values.accessMode === 'allowlist' ? values.allowlistUserIds : [],
    waitingRoom: values.waitingRoom,
    recording: values.recording,
    transcription: values.transcription,
    mira: values.mira,
    pinnedQr: values.pinnedQr,
    defaultActivities: values.defaultActivities,
    capacity: Number(values.capacity),
  };
}

type PayloadResult<T> =
  | { ok: true; payload: T }
  | { ok: false; fields: EventRoomFormField[] };

function issueFields(issues: readonly { path: PropertyKey[] }[]) {
  const fields = new Set<EventRoomFormField>();
  for (const issue of issues) {
    const field = issue.path[0];
    if (typeof field === 'string' && field in EVENT_ROOM_FORM_DEFAULTS)
      fields.add(field as EventRoomFormField);
  }
  return [...fields];
}

/** Create payload, checked against the shared contract. */
export function formValuesToCreateInput(
  values: EventRoomFormValues
): PayloadResult<MeetEventRoomCreateInput> {
  const shortSlug = values.shortSlug.trim();
  const payload: MeetEventRoomCreateInput = {
    ...settings(values),
    slug: values.slug.trim(),
    wsId: values.wsId,
    ...(shortSlug ? { shortSlug } : {}),
  };
  const parsed = createEventRoom.safeParse(payload);
  return parsed.success
    ? { ok: true, payload }
    : { ok: false, fields: issueFields(parsed.error.issues) };
}

/**
 * PATCH payload holding only the edited settings, or null when nothing
 * changed. Create-only fields are never sent.
 */
export function formValuesToUpdate(
  values: EventRoomFormValues,
  dirty: Partial<Record<EventRoomFormField, unknown>>
): PayloadResult<MeetEventRoomUpdate> | null {
  const next = settings(values);
  const changed = (Object.keys(next) as (keyof typeof next)[]).filter(
    (key) =>
      key in dirty || (key === 'allowlistUserIds' && 'accessMode' in dirty)
  );
  if (changed.length === 0) return null;
  const payload = Object.fromEntries(
    changed.map((key) => [key, next[key]])
  ) as MeetEventRoomUpdate;
  const parsed = updateEventRoom.safeParse(payload);
  return parsed.success
    ? { ok: true, payload }
    : { ok: false, fields: issueFields(parsed.error.issues) };
}
