import type { MeetRealtimeServerMessage } from './messages';
import { canEnableMeetClassViewers } from './permissions';
import type { MeetRealtimeTokenPayload } from './primitives';
import type { MeetRoomSnapshot } from './room';
import {
  MEET_WORKSPACE_ROOM_DEFAULT_KEYS,
  type MeetWorkspaceRoomDefaultKey,
  type MeetWorkspaceRoomDefaults,
} from './room-defaults-schema';
import { applyMeetRoomSettings } from './room-controls';
import type { MeetRoomSettings } from './room-options';

/** What the room remembers about the defaults it applied. */
export type MeetRoomDefaultsState = {
  revision: string;
  keys: MeetWorkspaceRoomDefaultKey[];
};

const DEFAULT_KEYS = new Set<string>(MEET_WORKSPACE_ROOM_DEFAULT_KEYS);

function isDefaultKey(key: string): key is MeetWorkspaceRoomDefaultKey {
  return DEFAULT_KEYS.has(key);
}

/**
 * Settings a host chose in this room. Older snapshots lack override tracking.
 * Preserve their note-sharing policy, since an unset or false value can be a
 * host's decision to keep notes private.
 */
export function roomSettingOverrides(state: MeetRoomSnapshot) {
  if (state.settingsOverrides) return state.settingsOverrides;
  const overrides = MEET_WORKSPACE_ROOM_DEFAULT_KEYS.filter(
    (key) => state.settings?.[key] !== undefined
  );
  if (
    state.settings ||
    state.lifecycle?.hadConnection ||
    state.budget ||
    Object.keys(state.presence).length
  ) {
    return [
      ...new Set([
        ...overrides,
        'shareNotes',
        'shareNotesAfterMeeting',
      ] as const),
    ];
  }
  return overrides;
}

/**
 * Records presets explicitly set by the host, including choices that match
 * the current room settings.
 */
export function recordRoomSettingOverrides(
  state: MeetRoomSnapshot,
  patch: MeetWorkspaceRoomDefaults
) {
  const chosen = MEET_WORKSPACE_ROOM_DEFAULT_KEYS.filter(
    (key) => patch[key] !== undefined
  );
  if (!chosen.length) return state.settingsOverrides;
  return [...new Set([...roomSettingOverrides(state), ...chosen])];
}

/**
 * The presets this participant's token may apply. The same plan and Meet AI
 * limits as a host write hold: capacity stays within the room's limit,
 * viewer mode needs a class plan and note sharing needs Meet AI.
 */
function admittedDefaults(
  state: MeetRoomSnapshot,
  token: MeetRealtimeTokenPayload,
  settings: MeetWorkspaceRoomDefaults,
  notesEligible: boolean
): Partial<MeetRoomSettings> {
  const maximum = Math.min(
    state.budget?.maxParticipants ?? 100,
    token.limits.maxParticipants ?? state.budget?.maxParticipants ?? 0
  );
  const admitted: Partial<MeetRoomSettings> = {};
  for (const key of MEET_WORKSPACE_ROOM_DEFAULT_KEYS) {
    const value = settings[key];
    if (value === undefined) continue;
    if (key === 'maxParticipants' && !maximum) continue;
    if (key === 'viewersByDefault' && !canEnableMeetClassViewers(token))
      continue;
    if (
      (key === 'shareNotes' || key === 'shareNotesAfterMeeting') &&
      value === true &&
      !notesEligible
    )
      continue;
    Object.assign(admitted, {
      [key]:
        key === 'maxParticipants' ? Math.min(value as number, maximum) : value,
    });
  }
  return admitted;
}

/**
 * Resolves the room's settings as meeting override, then workspace default,
 * then platform default. It runs when a participant connects with a token
 * carrying workspace defaults. For a newer revision,
 * presets the host has not chosen take the workspace value and a preset the
 * workspace removed returns to the platform default. For the applied
 * revision, it only adds presets an earlier token could not apply (capacity
 * without plan limits, viewer mode without a class plan). Returns null when
 * nothing changes.
 */
export function resolveWorkspaceRoomDefaults(
  state: MeetRoomSnapshot,
  token: MeetRealtimeTokenPayload,
  notesEligible: boolean
): {
  settings: MeetRoomSettings;
  overrides: MeetWorkspaceRoomDefaultKey[];
  defaults: MeetRoomDefaultsState;
} | null {
  const defaults = token.roomDefaults;
  if (!defaults || state.ended) return null;
  const current = state.settingsDefaults;
  const revision = BigInt(defaults.revision);
  const currentRevision = current ? BigInt(current.revision) : undefined;
  if (currentRevision !== undefined && revision < currentRevision) return null;
  const sameRevision = currentRevision === revision;
  const overrides = new Set<MeetWorkspaceRoomDefaultKey>(
    roomSettingOverrides(state)
  );
  const settings: MeetRoomSettings = {
    ...(state.settings ?? { shareNotes: false }),
  };
  const keys: MeetWorkspaceRoomDefaultKey[] = sameRevision
    ? [...(current?.keys ?? [])]
    : [];
  if (!sameRevision)
    for (const key of current?.keys ?? []) {
      if (overrides.has(key)) continue;
      if (key === 'shareNotes') settings.shareNotes = false;
      else delete settings[key];
    }
  const admitted = admittedDefaults(
    state,
    token,
    {
      ...defaults.settings,
      ...(defaults.assistantLanguage
        ? { assistantLanguage: defaults.assistantLanguage }
        : {}),
    },
    notesEligible
  );
  let added = false;
  for (const [key, value] of Object.entries(admitted)) {
    if (!isDefaultKey(key) || overrides.has(key) || keys.includes(key))
      continue;
    Object.assign(settings, { [key]: value });
    keys.push(key);
    added = true;
  }
  if (sameRevision && !added) return null;
  return {
    settings,
    overrides: [...overrides],
    defaults: { revision: defaults.revision, keys },
  };
}

/**
 * Applies the connecting participant's workspace defaults to the room and
 * tells everyone the settings that now hold. Media locks a default turns on
 * close the affected tracks exactly as a host lock does.
 */
export function applyWorkspaceRoomDefaults<State extends MeetRoomSnapshot>(
  state: State,
  token: MeetRealtimeTokenPayload,
  notesEligible: boolean,
  now: string
): { state: State; broadcast: MeetRealtimeServerMessage[] } {
  const resolved = resolveWorkspaceRoomDefaults(state, token, notesEligible);
  if (!resolved) return { state, broadcast: [] };
  const applied = applyMeetRoomSettings(
    {
      ...state,
      settingsOverrides: resolved.overrides,
      settingsDefaults: resolved.defaults,
    },
    resolved.settings,
    token,
    now
  );
  // The room keeps every other field it holds; only settings change.
  return { state: applied.state as State, broadcast: applied.broadcast };
}
