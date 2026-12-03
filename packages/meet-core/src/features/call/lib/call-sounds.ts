import type { CallState } from './call-state';

/** Every in-call event that can play a sound cue. */
export const CALL_SOUND_CUES = [
  'join',
  'leave',
  'hand',
  'chat',
  'admitted',
  'waiting',
  'recording',
] as const;
export type CallSoundCue = (typeof CALL_SOUND_CUES)[number];

/** Above this many people, join and leave cues stay silent by default. */
export const LARGE_ROOM_PARTICIPANTS = 12;
/** Join and leave bursts collapse into one cue per window. */
export const PRESENCE_CUE_WINDOW_MS = 2500;
/** A second cue inside this gap is dropped, except a lobby cue. */
export const CUE_MIN_GAP_MS = 400;

export interface CallSoundPrefs {
  enabled: boolean;
  cues: Record<CallSoundCue, boolean>;
  /** Join and leave cues in rooms above {@link LARGE_ROOM_PARTICIPANTS}. */
  largeRoomPresence: boolean;
}

export const DEFAULT_CALL_SOUND_PREFS: CallSoundPrefs = {
  enabled: true,
  cues: {
    join: true,
    leave: true,
    hand: true,
    chat: true,
    admitted: true,
    waiting: true,
    recording: true,
  },
  largeRoomPresence: false,
};

/** Reads stored prefs, keeping defaults for anything missing or malformed. */
export function parseCallSoundPrefs(raw: string | null): CallSoundPrefs {
  if (!raw) return DEFAULT_CALL_SOUND_PREFS;
  try {
    const value = JSON.parse(raw) as Partial<CallSoundPrefs> | null;
    if (!value || typeof value !== 'object') return DEFAULT_CALL_SOUND_PREFS;
    const cues = { ...DEFAULT_CALL_SOUND_PREFS.cues };
    for (const cue of CALL_SOUND_CUES) {
      const stored = value.cues?.[cue];
      if (typeof stored === 'boolean') cues[cue] = stored;
    }
    return {
      enabled:
        typeof value.enabled === 'boolean'
          ? value.enabled
          : DEFAULT_CALL_SOUND_PREFS.enabled,
      cues,
      largeRoomPresence:
        typeof value.largeRoomPresence === 'boolean'
          ? value.largeRoomPresence
          : DEFAULT_CALL_SOUND_PREFS.largeRoomPresence,
    };
  } catch {
    return DEFAULT_CALL_SOUND_PREFS;
  }
}

/**
 * Lists the cues a room update earns. Our own actions, the initial roster,
 * reconnect replays and chat read in the open panel never produce a cue.
 */
export function collectSoundCues(
  previous: CallState,
  next: CallState,
  { chatOpen }: { chatOpen: boolean }
): CallSoundCue[] {
  if (next.ended) return [];
  const self = next.selfUserId;
  if (previous.admission === 'waiting' && next.admission === 'admitted')
    return ['admitted'];
  if (previous.admission !== 'admitted' || next.admission !== 'admitted')
    return [];
  const cues = new Set<CallSoundCue>();
  for (const id of Object.keys(next.participants))
    if (id !== self && !previous.participants[id]) cues.add('join');
  for (const id of Object.keys(previous.participants))
    if (id !== self && !next.participants[id]) cues.add('leave');
  for (const id of next.stage.raisedHandUserIds)
    if (id !== self && !previous.stage.raisedHandUserIds.includes(id))
      cues.add('hand');
  if (!chatOpen) {
    const seen = new Set(previous.chat.map((message) => message.id));
    if (
      next.chat.some(
        (message) =>
          !message.replayed && message.userId !== self && !seen.has(message.id)
      )
    )
      cues.add('chat');
  }
  if (next.role === 'host') {
    const waiting = new Set(previous.waiting.map((person) => person.userId));
    if (next.waiting.some((person) => !waiting.has(person.userId)))
      cues.add('waiting');
  }
  if (
    next.recording.state === 'recording' &&
    previous.recording.state !== 'recording' &&
    next.recording.ownerDeviceId !== self
  )
    cues.add('recording');
  return [...cues];
}

export interface CueContext {
  participantCount: number;
  role: CallState['role'];
  /** The tab is in the background; only cues that need attention play. */
  hidden: boolean;
}

export function isLargeRoom(participantCount: number) {
  return participantCount > LARGE_ROOM_PARTICIPANTS;
}

/** Applies the user's toggles, the large-room default and focus state. */
export function filterSoundCues(
  cues: CallSoundCue[],
  prefs: CallSoundPrefs,
  { participantCount, role, hidden }: CueContext
): CallSoundCue[] {
  if (!prefs.enabled) return [];
  const large = isLargeRoom(participantCount);
  return cues.filter((cue) => {
    if (!prefs.cues[cue]) return false;
    if (cue === 'join' || cue === 'leave')
      return !hidden && (!large || prefs.largeRoomPresence);
    if (cue === 'hand') return !large || role === 'host';
    return true;
  });
}

/** Most important first: one cue plays per update. */
const PRIORITY: CallSoundCue[] = [
  'waiting',
  'admitted',
  'recording',
  'hand',
  'chat',
  'join',
  'leave',
];

/**
 * Lobby cues ask someone to act or to join, so an earlier ordinary cue does not
 * silence them. They are spaced from each other by {@link CUE_MIN_GAP_MS}.
 */
const URGENT: CallSoundCue[] = ['waiting', 'admitted'];

export interface CueThrottleState {
  lastAt: number;
  lastUrgentAt: number;
  lastPresenceAt: number;
}

export const INITIAL_CUE_THROTTLE: CueThrottleState = {
  lastAt: Number.NEGATIVE_INFINITY,
  lastUrgentAt: Number.NEGATIVE_INFINITY,
  lastPresenceAt: Number.NEGATIVE_INFINITY,
};

/**
 * Chooses at most one cue to play now. Join and leave cues share one slot per
 * {@link PRESENCE_CUE_WINDOW_MS} so a burst of arrivals sounds once.
 */
export function pickSoundCue(
  cues: CallSoundCue[],
  throttle: CueThrottleState,
  now: number
): { cue: CallSoundCue | null; throttle: CueThrottleState } {
  const gapOpen = now - throttle.lastAt >= CUE_MIN_GAP_MS;
  const urgentOpen = now - throttle.lastUrgentAt >= CUE_MIN_GAP_MS;
  const presenceOpen = now - throttle.lastPresenceAt >= PRESENCE_CUE_WINDOW_MS;
  const cue =
    PRIORITY.find(
      (candidate) =>
        cues.includes(candidate) &&
        (URGENT.includes(candidate)
          ? urgentOpen
          : gapOpen &&
            (presenceOpen || (candidate !== 'join' && candidate !== 'leave')))
    ) ?? null;
  if (!cue) return { cue, throttle };
  return {
    cue,
    throttle: {
      lastAt: now,
      lastUrgentAt: URGENT.includes(cue) ? now : throttle.lastUrgentAt,
      lastPresenceAt:
        cue === 'join' || cue === 'leave' ? now : throttle.lastPresenceAt,
    },
  };
}
