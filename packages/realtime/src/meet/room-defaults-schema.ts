import { z } from 'zod';
import { meetAssistantLanguageSchema } from './assistant-language';
import { meetProactiveSettingsShape } from './meet-proactive-settings';

/**
 * Room settings a workspace can preset for all of its meetings. They are the
 * host's own room settings (`meetRoomSettingsPatchSchema` holds the same
 * fields), so a host can still change any of them in a call. Per-person
 * overrides, event mode, join QR, programming and closing a room to new
 * joins stay per meeting.
 *
 * This module depends on zod and other zod-only schemas, so the realtime token schema can carry
 * the defaults without importing room state.
 */
export const meetWorkspaceRoomDefaultsSchema = z
  .object({
    skipLobby: z.boolean().optional(),
    allowAnonymousGuests: z.boolean().optional(),
    publicLinkPreview: z.boolean().optional(),
    viewersByDefault: z.boolean().optional(),
    maxParticipants: z.number().int().min(1).max(100).optional(),
    micsLocked: z.boolean().optional(),
    camerasLocked: z.boolean().optional(),
    screensLocked: z.boolean().optional(),
    advancedTools: z.enum(['hosts', 'showcase', 'everyone']).optional(),
    navigationAutoAccept: z.boolean().optional(),
    saveChat: z.boolean().optional(),
    shareNotes: z.boolean().optional(),
    shareNotesAfterMeeting: z.boolean().optional(),
    shareRecordings: z.boolean().optional(),
    allowParticipantRecording: z.boolean().optional(),
    assistantLanguage: meetAssistantLanguageSchema.optional(),
    ...meetProactiveSettingsShape,
  })
  .strict();

export type MeetWorkspaceRoomDefaults = z.infer<
  typeof meetWorkspaceRoomDefaultsSchema
>;
export type MeetWorkspaceRoomDefaultKey = keyof MeetWorkspaceRoomDefaults;

export const MEET_WORKSPACE_ROOM_DEFAULT_KEYS = Object.keys(
  meetWorkspaceRoomDefaultsSchema.shape
) as MeetWorkspaceRoomDefaultKey[];

/** Carried in the signed realtime token; the revision changes on every save. */
export const meetRoomDefaultsTokenSchema = z.object({
  /** Expiry in seconds for applying note-sharing presets. */
  notesSharingUntil: z.number().int().positive().optional(),
  revision: z.string().max(64).regex(/^\d+$/),
  /**
   * The default room language travels beside `settings`: the settings object
   * is strict, and a Worker that predates the key strips this field instead
   * of rejecting the token.
   */
  assistantLanguage: meetAssistantLanguageSchema.optional(),
  settings: meetWorkspaceRoomDefaultsSchema,
});

export type MeetRoomDefaultsToken = z.infer<typeof meetRoomDefaultsTokenSchema>;
