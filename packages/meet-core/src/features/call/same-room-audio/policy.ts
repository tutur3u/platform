import {
  type MeetRealtimePresence,
  type MeetSameRoomAudioGroup,
  normalizeSameRoomCode,
} from '@tuturuuu/realtime/meet';
import {
  createRoomAudioGroup,
  type RoomAudioGroup,
  shouldPlayRoomAudio,
  stepRoomAudioGroup,
} from './group';

const PAIRING_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const SAME_ROOM_CODE_LENGTH = 6;

export { normalizeSameRoomCode };

/** Generates a 6-character unambiguous pairing code matching the group schema. */
export function generateSameRoomCode(random: () => number = Math.random) {
  let code = '';
  for (let i = 0; i < SAME_ROOM_CODE_LENGTH; i++) {
    const index = Math.floor(
      Math.max(0, Math.min(0.999999, random())) * PAIRING_ALPHABET.length
    );
    code += PAIRING_ALPHABET[index] ?? 'A';
  }
  return code;
}

export type SameRoomMembership =
  | {
      kind: 'none';
      availableGroups: readonly MeetSameRoomAudioGroup[];
    }
  | {
      kind: 'primary';
      group: MeetSameRoomAudioGroup;
      roomGroup: RoomAudioGroup;
      companionIds: readonly string[];
    }
  | {
      kind: 'companion';
      group: MeetSameRoomAudioGroup;
      roomGroup: RoomAudioGroup;
      primaryUserId: string;
    };

export interface SameRoomMutePolicy {
  membership: SameRoomMembership;
  /** Companion devices automatically mute their local microphone to prevent feedback. */
  shouldMuteLocalMic: boolean;
  /** Companion devices silence all meeting playback, Mira, and call notification sounds. */
  shouldSuppressAllPlayback: boolean;
  /** Remote microphone publishers muted locally by same-room group playback rules. */
  suppressedMicPublisherIds: ReadonlySet<string>;
}

/**
 * Projects a room-synced group onto the prototype `RoomAudioGroup` state
 * machine with the designated primary member ordered first so
 * `shouldPlayRoomAudio` enforces single-speaker playback and peer suppression.
 */
export function buildSameRoomGroupModel(
  callId: string,
  group: MeetSameRoomAudioGroup,
  participants: Record<string, MeetRealtimePresence>
): RoomAudioGroup {
  const orderedIds = [
    ...(group.memberUserIds.includes(group.primaryUserId)
      ? [group.primaryUserId]
      : []),
    ...group.memberUserIds.filter((id) => id !== group.primaryUserId),
  ];
  let model = createRoomAudioGroup({
    callId: callId || 'call',
    code: group.code,
    expiresAtMs: Number.MAX_SAFE_INTEGER,
    speakerMode: 'designated',
  });
  for (const id of orderedIds) {
    const peer = participants[id];
    model = stepRoomAudioGroup(model, {
      kind: 'join',
      callId: callId || 'call',
      code: group.code,
      nowMs: 0,
      member: {
        id,
        mic: peer?.media.audioEnabled === false ? 'muted' : 'enabled',
        speaker: 'enabled',
        devices: {
          microphone: peer?.role !== 'viewer',
          speaker: true,
        },
      },
    });
  }
  return model;
}

/**
 * Evaluates this device's same-room group role and audio mute policy.
 *
 * - Primary device: captures and plays non-group room audio; suppresses
 *   same-group companion microphones.
 * - Companion device: auto-mutes its own microphone and suppresses speakers.
 * - Ungrouped device: normal call audio, exposing active groups for pairing.
 */
export function evaluateSameRoomPolicy({
  callId,
  groups,
  selfUserId,
  participants,
  connected,
}: {
  callId: string;
  groups: readonly MeetSameRoomAudioGroup[];
  selfUserId: string | null;
  participants: Record<string, MeetRealtimePresence>;
  connected: boolean;
}): SameRoomMutePolicy {
  if (!selfUserId || !groups.length) {
    return {
      membership: { kind: 'none', availableGroups: groups },
      shouldMuteLocalMic: false,
      shouldSuppressAllPlayback: false,
      suppressedMicPublisherIds: new Set(),
    };
  }

  const activeGroup = groups.find((group) =>
    group.memberUserIds.includes(selfUserId)
  );
  if (!activeGroup) {
    return {
      membership: { kind: 'none', availableGroups: groups },
      shouldMuteLocalMic: false,
      shouldSuppressAllPlayback: false,
      suppressedMicPublisherIds: new Set(),
    };
  }

  const roomGroup = buildSameRoomGroupModel(callId, activeGroup, participants);
  const suppressedMicPublisherIds = new Set<string>();
  for (const publisherId of Object.keys(participants)) {
    if (publisherId === selfUserId) continue;
    const plays =
      connected &&
      shouldPlayRoomAudio(roomGroup, selfUserId, {
        kind: 'microphone',
        publisherId,
        muted: false,
      });
    if (!plays) suppressedMicPublisherIds.add(publisherId);
  }

  if (activeGroup.primaryUserId === selfUserId) {
    return {
      membership: {
        kind: 'primary',
        group: activeGroup,
        roomGroup,
        companionIds: activeGroup.memberUserIds.filter(
          (id) => id !== selfUserId
        ),
      },
      shouldMuteLocalMic: false,
      shouldSuppressAllPlayback: false,
      suppressedMicPublisherIds,
    };
  }

  return {
    membership: {
      kind: 'companion',
      group: activeGroup,
      roomGroup,
      primaryUserId: activeGroup.primaryUserId,
    },
    shouldMuteLocalMic: true,
    shouldSuppressAllPlayback: true,
    suppressedMicPublisherIds,
  };
}

export interface LateJoinerPrompt {
  group: MeetSameRoomAudioGroup;
  peerId: string;
  peerName: string;
  reason: 'detected' | 'existing-group';
}

/**
 * Chooses whether to prompt an ungrouped participant with
 * "Joining from the same room as X?".
 *
 * A peer detected via acoustic overlap or same-account check takes precedence
 * when that peer belongs to a group. Otherwise, an existing room group prompts
 * a late joiner once until they join or dismiss it.
 */
export function selectLateJoinerPrompt({
  enabled,
  membership,
  groups,
  participants,
  selfUserId,
  dismissedGroupCodes,
  detectedPeerId,
}: {
  enabled: boolean;
  membership: SameRoomMembership;
  groups: readonly MeetSameRoomAudioGroup[];
  participants: Record<string, MeetRealtimePresence>;
  selfUserId: string | null;
  dismissedGroupCodes: ReadonlySet<string>;
  detectedPeerId?: string;
}): LateJoinerPrompt | null {
  if (!enabled || membership.kind !== 'none' || !selfUserId || !groups.length)
    return null;

  if (detectedPeerId) {
    const detectedGroup = groups.find((group) =>
      group.memberUserIds.includes(detectedPeerId)
    );
    if (detectedGroup && !dismissedGroupCodes.has(detectedGroup.code)) {
      const peerName =
        participants[detectedPeerId]?.displayName ??
        participants[detectedGroup.primaryUserId]?.displayName;
      if (peerName) {
        return {
          group: detectedGroup,
          peerId: detectedPeerId,
          peerName,
          reason: 'detected',
        };
      }
    }
  }

  for (const group of groups) {
    if (dismissedGroupCodes.has(group.code)) continue;
    const primary = participants[group.primaryUserId];
    if (!primary || primary.userId === selfUserId) continue;
    return {
      group,
      peerId: primary.userId,
      peerName: primary.displayName,
      reason: 'existing-group',
    };
  }

  return null;
}
