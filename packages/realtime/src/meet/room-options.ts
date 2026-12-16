import { z } from 'zod';
import { meetAssistantLanguageSchema } from './assistant-language';
import { meetProactiveSettingsShape } from './meet-proactive-settings';
import { meetJoinQrPatchSettings, meetJoinQrSettings } from './room-join-qr';
import { meetingProgrammingSchema } from './room-programming';
import { programmingAccessSchema } from './room-programming-access';

export const meetReactionSchema = z.enum([
  'like',
  'heart',
  'clap',
  'laugh',
  'wow',
  'celebrate',
]);
export type MeetReaction = z.infer<typeof meetReactionSchema>;
export const meetMediaOverrideSchema = z.object({
  mic: z.boolean().optional(),
  camera: z.boolean().optional(),
  screen: z.boolean().optional(),
});
const mediaSettings = {
  micsLocked: z.boolean().optional(),
  camerasLocked: z.boolean().optional(),
  screensLocked: z.boolean().optional(),
  mediaOverrides: z
    .record(z.uuid(), meetMediaOverrideSchema)
    .refine((entries) => Object.keys(entries).length <= 256)
    .optional(),
};
const advancedTools = z.enum(['hosts', 'showcase', 'everyone']).optional();
/**
 * Follow & Summon from hosts and co-hosts move people at once (unset or on);
 * off asks each person to accept first. Only hosts and co-hosts ever send them.
 */
const navigationAutoAccept = z.boolean().optional();
/**
 * The registered tool (`tool:<id>`) that opens for everyone who joins. Null
 * clears it; hosts and co-hosts set it.
 */
const defaultActivity = z
  .string()
  .regex(/^tool:[a-z0-9-]{1,64}$/)
  .nullable()
  .optional();
/**
 * Whether people may open an activity just for themselves while the room runs
 * live activities. Unset or on lets them; off keeps everyone except hosts and
 * co-hosts to the room's live activities. Hosts and co-hosts set it.
 */
const personalActivities = z.boolean().optional();
export const meetRoomSettingsPatchSchema = z.object({
  /** Mira's meeting language; hosts and co-hosts set it. */
  assistantLanguage: meetAssistantLanguageSchema.optional(),
  maxParticipants: z.number().int().min(1).max(100).optional(),
  viewersByDefault: z.boolean().optional(),
  ...mediaSettings,
  transport: z.enum(['media', 'presence']).optional(),
  advancedTools,
  navigationAutoAccept,
  defaultActivity,
  personalActivities,
  ...meetJoinQrPatchSettings,
  eventMode: z
    .union([
      z.literal(true),
      z.object({ disable: z.number().int().positive() }),
    ])
    .optional(),
  skipLobby: z.boolean().optional(),
  /** Paid hosts only: people without an account join after a Turnstile check. */
  allowAnonymousGuests: z.boolean().optional(),
  admissionClosed: z.boolean().optional(),
  publicLinkPreview: z.boolean().optional(),
  saveChat: z.boolean().optional(),
  /** People who join later miss earlier room chat. Unset means on. */
  hideEarlierChat: z.boolean().optional(),
  /** Proactive Mira: unmentioned chat questions, timing, limits and cards. */
  ...meetProactiveSettingsShape,
  shareNotes: z.boolean().optional(),
  shareRecordings: z.boolean().optional(),
  allowParticipantRecording: z.boolean().optional(),
  shareNotesAfterMeeting: z.boolean().optional(),
});
/**
 * The settings a host may change without being in the room. Event mode needs a
 * person in the room, and media overrides name people who are in it.
 */
export const meetHostSettingsPatchSchema = meetRoomSettingsPatchSchema
  .omit({ eventMode: true, mediaOverrides: true })
  .strict();
export type MeetHostSettingsPatch = z.infer<typeof meetHostSettingsPatchSchema>;
/** What the host may set in this room, read together with the settings. */
export type MeetRoomSettingLimits = {
  /** Absent when no limit is known; then the size cannot be changed. */
  maxParticipants?: number;
  viewersByDefault: boolean;
};
export const meetRoomSettingsSchema = z.object({
  assistantLanguage: meetAssistantLanguageSchema.optional(),
  programming: meetingProgrammingSchema.nullable().optional(),
  /** Who may edit, run and show cursors in Co-programming. */
  programmingAccess: programmingAccessSchema.optional(),
  maxParticipants: z.number().int().min(1).max(100).optional(),
  viewersByDefault: z.boolean().optional(),
  ...mediaSettings,
  transport: z.enum(['media', 'presence']).default('media').optional(),
  advancedTools,
  navigationAutoAccept,
  defaultActivity,
  personalActivities,
  ...meetJoinQrSettings,
  eventModeExpiresAt: z.number().int().positive().optional(),
  skipLobby: z.boolean().optional(),
  /** Paid hosts only: people without an account join after a Turnstile check. */
  allowAnonymousGuests: z.boolean().optional(),
  admissionClosed: z.boolean().optional(),
  publicLinkPreview: z.boolean().optional(),
  saveChat: z.boolean().optional(),
  /** People who join later miss earlier room chat. Unset means on. */
  hideEarlierChat: z.boolean().optional(),
  ...meetProactiveSettingsShape,
  shareNotes: z.boolean().default(false),
  shareRecordings: z.boolean().optional(),
  allowParticipantRecording: z.boolean().optional(),
  shareNotesAfterMeeting: z.boolean().optional(),
});
export type MeetRoomSettings = z.infer<typeof meetRoomSettingsSchema>;
export type MeetApprovedParticipant = {
  userId: string;
  displayName: string;
  eventProof?: number;
  admissionEventExpiresAt?: number;
  /** When a moderator or an open link last admitted this account. */
  admittedAt?: number;
  avatarUrl?: string;
  classMediaRole?: 'viewer' | 'speaker' | 'promoted';
  /** Anonymous guest without a Tuturuuu account. Labelling only. */
  guest?: true;
  /** Signed-in account outside the workspace. Labelling only. */
  external?: true;
};

export function parseMeetRoomSettingsPatch(
  value: unknown,
  current: MeetRoomSettings = { shareNotes: false }
) {
  return meetRoomSettingsPatchSchema
    .transform((patch) => ({ ...current, ...patch }))
    .safeParse(value);
}
