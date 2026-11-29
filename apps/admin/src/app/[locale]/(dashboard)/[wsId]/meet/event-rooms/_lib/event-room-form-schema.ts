import {
  MEET_EVENT_ROOM_ACCESS_MODES,
  MEET_EVENT_ROOM_ACTIVITIES,
  MEET_EVENT_ROOM_ALLOWLIST_MAX,
  MEET_EVENT_ROOM_CAPACITY_MAX,
  MEET_EVENT_ROOM_HOSTS_MAX,
  MEET_EVENT_ROOM_SLUG_MAX,
  MEET_EVENT_ROOM_SLUG_MIN,
  MEET_EVENT_ROOM_TITLE_MAX,
  type MeetEventRoom,
  type MeetEventRoomInput,
  meetEventRoomAllowlistEntrySchema,
} from '@tuturuuu/internal-api/infrastructure/meet-event-rooms';
import { z } from 'zod';

/**
 * Form-side validation for event rooms. Messages are i18n keys under
 * `meet-event-rooms.errors` so the form shows localized feedback; the request
 * payload is still checked by the API's own schema.
 */
const SLUG_FORMAT = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const eventRoomSlugField = z
  .string()
  .trim()
  .min(MEET_EVENT_ROOM_SLUG_MIN, 'slug_length')
  .max(MEET_EVENT_ROOM_SLUG_MAX, 'slug_length')
  .regex(SLUG_FORMAT, 'slug_format');

const hostSchema = z.object({
  id: z.string().min(1),
  displayName: z.string().nullable(),
  email: z.string().nullable(),
});

export const eventRoomFormSchema = z
  .object({
    slug: eventRoomSlugField,
    title: z
      .string()
      .trim()
      .min(1, 'title_required')
      .max(MEET_EVENT_ROOM_TITLE_MAX, 'title_length'),
    hosts: z.array(hostSchema).max(MEET_EVENT_ROOM_HOSTS_MAX, 'hosts_max'),
    accessMode: z.enum(MEET_EVENT_ROOM_ACCESS_MODES),
    allowlist: z
      .array(z.string())
      .max(MEET_EVENT_ROOM_ALLOWLIST_MAX, 'allowlist_max'),
    waitingRoom: z.boolean(),
    recording: z.boolean(),
    transcription: z.boolean(),
    mira: z.boolean(),
    defaultActivities: z.array(z.enum(MEET_EVENT_ROOM_ACTIVITIES)),
    pinnedQr: z.boolean(),
    capacity: z
      .string()
      .trim()
      .refine(
        (value) =>
          value === '' ||
          (/^\d+$/.test(value) &&
            Number(value) >= 1 &&
            Number(value) <= MEET_EVENT_ROOM_CAPACITY_MAX),
        'capacity_range'
      ),
  })
  .superRefine((values, context) => {
    if (values.accessMode === 'allowlist' && values.allowlist.length === 0)
      context.addIssue({
        code: 'custom',
        message: 'allowlist_required',
        path: ['allowlist'],
      });
  });

export type EventRoomFormValues = z.infer<typeof eventRoomFormSchema>;
export type EventRoomHostOption = z.infer<typeof hostSchema>;

export const EVENT_ROOM_FORM_DEFAULTS: EventRoomFormValues = {
  slug: '',
  title: '',
  hosts: [],
  accessMode: 'link',
  allowlist: [],
  waitingRoom: false,
  recording: false,
  transcription: true,
  mira: false,
  defaultActivities: [],
  pinnedQr: true,
  capacity: '',
};

/** Suggests a slug from a title: lowercase ASCII words joined by hyphens. */
export function slugifyEventRoomTitle(title: string) {
  return title
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MEET_EVENT_ROOM_SLUG_MAX)
    .replace(/-+$/g, '');
}

/** Normalizes one allowlist entry, or returns null when it is not valid. */
export function parseAllowlistEntry(value: string) {
  const parsed = meetEventRoomAllowlistEntrySchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function eventRoomToFormValues(
  room: MeetEventRoom
): EventRoomFormValues {
  return {
    slug: room.slug,
    title: room.title,
    hosts: room.hosts.map((host) => ({
      id: host.userId,
      displayName: host.displayName,
      email: host.email,
    })),
    accessMode: room.accessMode,
    allowlist: room.allowlist,
    waitingRoom: room.waitingRoom,
    recording: room.recording,
    transcription: room.transcription,
    mira: room.mira,
    defaultActivities: room.defaultActivities,
    pinnedQr: room.pinnedQr,
    capacity: room.capacity === null ? '' : String(room.capacity),
  };
}

export function formValuesToEventRoomInput(
  values: EventRoomFormValues
): MeetEventRoomInput {
  return {
    slug: values.slug.trim(),
    title: values.title.trim(),
    hosts: values.hosts.map((host) => host.id),
    accessMode: values.accessMode,
    allowlist: values.accessMode === 'allowlist' ? values.allowlist : [],
    waitingRoom: values.waitingRoom,
    recording: values.recording,
    transcription: values.transcription,
    mira: values.mira,
    defaultActivities: values.defaultActivities,
    pinnedQr: values.pinnedQr,
    capacity: values.capacity.trim() === '' ? null : Number(values.capacity),
  };
}
