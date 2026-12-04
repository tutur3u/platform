import {
  MEET_WORKSPACE_ROOM_DEFAULT_KEYS,
  type MeetRoomDefaultsToken,
  type MeetWorkspaceRoomDefaults,
  meetWorkspaceRoomDefaultsSchema,
} from '@tuturuuu/realtime/meet/room-defaults-schema';
import { PLATFORM_PROACTIVE_SETTINGS } from '@tuturuuu/realtime/meet/meet-proactive-settings';
import { z } from 'zod';

/** A workspace's Meet defaults as the API reads and writes them. */
export type WorkspaceMeetSettings = {
  /** Room presets for every meeting; a missing key keeps the platform default. */
  roomDefaults: MeetWorkspaceRoomDefaults;
  /** Off: room Mira activation, generation and review writes are unavailable. */
  roomMiraEnabled: boolean;
  /** 0 until the workspace saves defaults; increases on every save. */
  revision: number;
  updatedAt: string | null;
};

/** What a workspace that never saved defaults gets: the platform defaults. */
export const PLATFORM_MEET_SETTINGS: WorkspaceMeetSettings = {
  roomDefaults: {},
  roomMiraEnabled: true,
  revision: 0,
  updatedAt: null,
};

export const workspaceMeetSettingsUpdateSchema = z
  .object({
    roomDefaults: meetWorkspaceRoomDefaultsSchema,
    roomMiraEnabled: z.boolean(),
  })
  .strict();

export type WorkspaceMeetSettingsUpdate = z.infer<
  typeof workspaceMeetSettingsUpdateSchema
>;

type StoredRow = {
  room_defaults: unknown;
  room_mira_enabled: boolean;
  revision: number;
  updated_at: string;
} | null;

/**
 * Reads a stored row. A preset that no longer validates is dropped on its
 * own, so one stale key never discards the rest of a workspace's defaults.
 */
export function parseWorkspaceMeetSettings(
  row: StoredRow
): WorkspaceMeetSettings {
  if (!row) return PLATFORM_MEET_SETTINGS;
  const stored =
    row.room_defaults && typeof row.room_defaults === 'object'
      ? (row.room_defaults as Record<string, unknown>)
      : {};
  const roomDefaults: Record<string, unknown> = {};
  for (const key of MEET_WORKSPACE_ROOM_DEFAULT_KEYS) {
    if (!(key in stored)) continue;
    const parsed = meetWorkspaceRoomDefaultsSchema.shape[key].safeParse(
      stored[key]
    );
    if (parsed.success && parsed.data !== undefined)
      roomDefaults[key] = parsed.data;
  }
  return {
    roomDefaults: roomDefaults as MeetWorkspaceRoomDefaults,
    roomMiraEnabled: row.room_mira_enabled !== false,
    revision: Number(row.revision) || 0,
    updatedAt: row.updated_at ?? null,
  };
}

/** The defaults a realtime token carries; none until the workspace saves. */
export function roomDefaultsToken(
  settings: WorkspaceMeetSettings
): MeetRoomDefaultsToken | undefined {
  if (!settings.revision) return undefined;
  const { assistantLanguage, ...roomDefaults } = settings.roomDefaults;
  return {
    revision: String(settings.revision),
    ...(assistantLanguage ? { assistantLanguage } : {}),
    settings: roomDefaults,
  };
}

/**
 * Presets without a platform value: the room is limited by the host's plan,
 * and without a room language each person's Mira follows their own locale.
 */
type OptionalRoomDefault = 'maxParticipants' | 'assistantLanguage';

/** What a meeting does when neither its host nor its workspace chose a preset. */
export const PLATFORM_ROOM_DEFAULTS = {
  skipLobby: false,
  allowAnonymousGuests: false,
  publicLinkPreview: false,
  viewersByDefault: false,
  micsLocked: false,
  camerasLocked: false,
  screensLocked: false,
  advancedTools: 'hosts',
  navigationAutoAccept: true,
  saveChat: true,
  shareNotes: false,
  shareNotesAfterMeeting: false,
  shareRecordings: false,
  allowParticipantRecording: false,
  ...PLATFORM_PROACTIVE_SETTINGS,
} as const satisfies Required<
  Omit<MeetWorkspaceRoomDefaults, OptionalRoomDefault>
>;

export type EffectiveRoomDefaults = Required<
  Omit<MeetWorkspaceRoomDefaults, OptionalRoomDefault>
> &
  Pick<MeetWorkspaceRoomDefaults, OptionalRoomDefault>;

/** The presets every meeting in the workspace starts from. */
export function effectiveRoomDefaults(
  stored: MeetWorkspaceRoomDefaults
): EffectiveRoomDefaults {
  return { ...PLATFORM_ROOM_DEFAULTS, ...stored };
}

/**
 * Keeps only presets that differ from the platform, so a workspace that
 * sets a preset back to the platform value follows the platform again.
 */
export function storedRoomDefaults(
  effective: EffectiveRoomDefaults
): MeetWorkspaceRoomDefaults {
  const stored: Record<string, unknown> = {};
  for (const key of MEET_WORKSPACE_ROOM_DEFAULT_KEYS) {
    const value = effective[key];
    if (value === undefined) continue;
    if (
      key !== 'maxParticipants' &&
      key !== 'assistantLanguage' &&
      value ===
        PLATFORM_ROOM_DEFAULTS[key as keyof typeof PLATFORM_ROOM_DEFAULTS]
    )
      continue;
    stored[key] = value;
  }
  return stored as MeetWorkspaceRoomDefaults;
}
