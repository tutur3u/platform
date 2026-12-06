import { z } from 'zod';

/**
 * The auto-hide choices of the QR menu in a room that only lists `joinQr`.
 * Such a Worker refuses any other length.
 */
export const MEET_JOIN_QR_AUTO_HIDE_MINUTES = [2, 5, 10] as const;
/** The auto-hide presets of the pinned QR, in minutes; any whole minute up to the max also works. */
export const MEET_JOIN_QR_PIN_PRESETS_MINUTES = [1, 5, 15] as const;
export const MEET_JOIN_QR_AUTO_HIDE_MAX_MINUTES = 240;
/** Minutes after it was last shown that the QR hides itself. */
export type MeetJoinQrAutoHide = number;

/** Where the pinned QR sits on the stage. */
export const MEET_JOIN_QR_PLACEMENTS = [
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
  'center',
] as const;
export type MeetJoinQrPlacement = (typeof MEET_JOIN_QR_PLACEMENTS)[number];

/**
 * Room settings features a room announces with its settings. A room on an
 * older realtime Worker announces none and drops the join QR keys, so
 * clients keep the QR's room controls off until the room lists `joinQr`.
 * `joinQrPin` adds the pinned QR: pin, placement and any whole minute of
 * auto-hide; until a room lists it, clients offer the older menu only.
 * `assistantLanguage` stores Mira's meeting language; until a room lists it,
 * clients hide the language picker because older Workers drop the key.
 * `reactionEmoji` accepts `reaction.emoji.send`; until a room lists it,
 * clients send only the preset reactions.
 * `miraProactiveOptions` stores the proactive Mira timing, confidence,
 * audience, style, limit and suggestion-card keys; until a room lists it,
 * clients offer only the on/off switch because older Workers drop the rest.
 * `chatHistory` stores `hideEarlierChat` and accepts the `chat.clear` room
 * service command; until a room lists it, clients hide both controls.
 */
export const MEET_ROOM_SETTINGS_FEATURES = [
  'joinQr',
  'joinQrPin',
  'assistantLanguage',
  'reactionEmoji',
  'miraProactiveOptions',
  'chatHistory',
] as const;
/**
 * `liveActivities` is listed only by a room with live activities on (the
 * server switch and its allowlist); clients keep today's activity flows
 * until a room lists it.
 */
export type MeetRoomSettingsFeature =
  | (typeof MEET_ROOM_SETTINGS_FEATURES)[number]
  | 'liveActivities';

/** The features a room lists with its settings. */
export function meetRoomSettingsFeatures(state: {
  roomActivitiesEnabled?: true;
}): MeetRoomSettingsFeature[] {
  return state.roomActivitiesEnabled
    ? [...MEET_ROOM_SETTINGS_FEATURES, 'liveActivities']
    : [...MEET_ROOM_SETTINGS_FEATURES];
}

/** Settings a room manager patches; both need the participant manage scope. */
export const MEET_JOIN_QR_SETTING_KEYS = [
  'joinQrHidden',
  'joinQrAutoHide',
  'joinQrPinned',
  'joinQrPlacement',
] as const;

export const meetJoinQrPatchSettings = {
  /** Hides the stage's join QR for everyone. Unset means shown. */
  joinQrHidden: z.boolean().optional(),
  /** Minutes after it was last shown that the QR hides itself; null is off. */
  joinQrAutoHide: z
    .number()
    .int()
    .min(1)
    .max(MEET_JOIN_QR_AUTO_HIDE_MAX_MINUTES)
    .nullable()
    .optional(),
  /** Presents the QR and its link large on everyone's stage. Unset means not. */
  joinQrPinned: z.boolean().optional(),
  /** Where the pinned QR sits; unset is the bottom-right corner. */
  joinQrPlacement: z.enum(MEET_JOIN_QR_PLACEMENTS).optional(),
};

export const meetJoinQrSettings = {
  ...meetJoinQrPatchSettings,
  /** Room time of the last show or auto-hide change; only the room sets it. */
  joinQrShownAt: z.iso.datetime({ offset: true }).optional(),
};

type JoinQrSettings = {
  joinQrHidden?: boolean;
  joinQrAutoHide?: MeetJoinQrAutoHide | null;
  joinQrShownAt?: string;
  joinQrPinned?: boolean;
};

type JoinQrPatch = {
  joinQrHidden?: boolean;
  joinQrAutoHide?: unknown;
  joinQrPinned?: boolean;
};

/** True when a patch shows or pins the QR, or changes its auto-hide. */
export function restartsMeetJoinQr(patch: JoinQrPatch) {
  return (
    'joinQrAutoHide' in patch ||
    patch.joinQrHidden === false ||
    patch.joinQrPinned === true
  );
}

/**
 * Restarts the auto-hide clock on the room's own time whenever a manager
 * shows the QR or changes its auto-hide, so every client hides it together.
 * Hiding keeps the last stamp.
 */
export function stampMeetJoinQr<T extends JoinQrSettings>(
  settings: T,
  patch: JoinQrPatch,
  now: string
): T {
  return restartsMeetJoinQr(patch)
    ? { ...settings, joinQrShownAt: now }
    : settings;
}

/** When the QR hides itself, in epoch ms, or null when it does not. */
export function meetJoinQrHidesAt(settings: JoinQrSettings | undefined) {
  const minutes = settings?.joinQrAutoHide;
  if (settings?.joinQrHidden || !minutes) return null;
  const since = Date.parse(settings.joinQrShownAt ?? '');
  return Number.isFinite(since) ? since + minutes * 60_000 : null;
}

/** Whether the stage shows the join QR at `now` (epoch ms). */
export function isMeetJoinQrShown(
  settings: JoinQrSettings | undefined,
  now: number
) {
  if (settings?.joinQrHidden) return false;
  const hidesAt = meetJoinQrHidesAt(settings);
  return hidesAt === null || now < hidesAt;
}

/**
 * Whether everyone's stage presents the QR pinned at `now` (epoch ms). An
 * auto-hide ends the pin with the QR, so no client has to send anything.
 */
export function isMeetJoinQrPinned(
  settings: JoinQrSettings | undefined,
  now: number
) {
  return !!settings?.joinQrPinned && isMeetJoinQrShown(settings, now);
}
