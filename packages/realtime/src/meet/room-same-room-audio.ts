import { z } from 'zod';
import {
  isSameRoomAudioTokenEligible,
  type MeetClassFeatures,
} from './class-features';
// Type-only imports prevent runtime cycles with messages.ts and room.ts.
import type { MeetRealtimeClientMessage } from './messages';
import type {
  MeetRealtimePresence,
  MeetRealtimeTokenPayload,
} from './primitives';
import type { MeetRoomOutcome, MeetRoomSnapshot } from './room';
import { denied, outcome } from './room-outcome';
import {
  recordSameRoomGroupJoin,
  recordSameRoomGroupLeave,
  recordSameRoomPrimaryClaim,
} from './room-same-room-telemetry';

/**
 * Server feature flag and durable stop fence for room-synced same-room audio
 * groups. Off unless the environment variable is the exact string `"true"`.
 */
export const MEET_SAME_ROOM_AUDIO_ENV = 'MEET_SAME_ROOM_AUDIO_ENABLED';
export const MEET_SAME_ROOM_CODE_PATTERN = /^[A-Z0-9]{6,10}$/;
export const MEET_SAME_ROOM_MAX_GROUPS = 8;
export const MEET_SAME_ROOM_MAX_MEMBERS = 32;
export const MEET_SAME_ROOM_COMMAND_INTERVAL_MS = 1_000;

export interface MeetSameRoomAudioGroup {
  code: string;
  primaryUserId: string;
  memberUserIds: string[];
  createdAt: string;
}

const requestId = z.string().trim().min(1).max(120).optional();

export const meetSameRoomCodeSchema = z
  .string()
  .trim()
  .transform((value) => value.toUpperCase())
  .pipe(z.string().regex(MEET_SAME_ROOM_CODE_PATTERN));

export const sameRoomAudioClientMessages = [
  z.object({
    type: z.literal('sameRoomAudio.join'),
    code: meetSameRoomCodeSchema,
    requestId,
  }),
  z.object({
    type: z.literal('sameRoomAudio.leave'),
    requestId,
  }),
  z.object({
    type: z.literal('sameRoomAudio.claimPrimary'),
    requestId,
  }),
] as const;

export type SameRoomAudioServerMessage = {
  type: 'sameRoomAudio.state';
  groups: MeetSameRoomAudioGroup[];
  requestId?: string;
};

export function normalizeSameRoomCode(raw: string): string | null {
  const normalized = raw.trim().toUpperCase();
  return MEET_SAME_ROOM_CODE_PATTERN.test(normalized) ? normalized : null;
}

function electPrimaryUserId(
  memberUserIds: readonly string[],
  presence: Record<string, MeetRealtimePresence>,
  preferredPrimaryUserId?: string
): string | null {
  if (!memberUserIds.length) return null;
  if (
    preferredPrimaryUserId &&
    memberUserIds.includes(preferredPrimaryUserId) &&
    presence[preferredPrimaryUserId]?.role !== 'viewer'
  ) {
    return preferredPrimaryUserId;
  }
  const nonViewer = memberUserIds.find(
    (id) => presence[id] && presence[id].role !== 'viewer'
  );
  if (nonViewer) return nonViewer;
  if (preferredPrimaryUserId && memberUserIds.includes(preferredPrimaryUserId))
    return preferredPrimaryUserId;
  return memberUserIds[0] ?? null;
}

/** Filters group memberships down to currently present participants and re-elects primary on loss. */
export function pruneSameRoomAudioGroups(
  groups: readonly MeetSameRoomAudioGroup[] | undefined,
  presence: Record<string, MeetRealtimePresence>
): MeetSameRoomAudioGroup[] {
  if (!groups?.length) return [];
  const next: MeetSameRoomAudioGroup[] = [];
  for (const group of groups) {
    const memberUserIds = [
      ...new Set(group.memberUserIds.filter((id) => Boolean(presence[id]))),
    ];
    const primaryUserId = electPrimaryUserId(
      memberUserIds,
      presence,
      group.primaryUserId
    );
    if (!primaryUserId) continue;
    next.push({
      code: group.code,
      primaryUserId,
      memberUserIds,
      createdAt: group.createdAt,
    });
  }
  return next;
}

function groupsEqual(
  a: readonly MeetSameRoomAudioGroup[] | undefined,
  b: readonly MeetSameRoomAudioGroup[]
): boolean {
  const left = a ?? [];
  if (left.length !== b.length) return false;
  for (let i = 0; i < left.length; i++) {
    const g1 = left[i]!;
    const g2 = b[i]!;
    if (
      g1.code !== g2.code ||
      g1.primaryUserId !== g2.primaryUserId ||
      g1.createdAt !== g2.createdAt ||
      g1.memberUserIds.length !== g2.memberUserIds.length
    ) {
      return false;
    }
    for (let j = 0; j < g1.memberUserIds.length; j++) {
      if (g1.memberUserIds[j] !== g2.memberUserIds[j]) return false;
    }
  }
  return true;
}

export function sameRoomAudioStateMessage(
  groups: MeetSameRoomAudioGroup[],
  replyRequestId?: string
): SameRoomAudioServerMessage {
  return {
    type: 'sameRoomAudio.state',
    groups,
    ...(replyRequestId ? { requestId: replyRequestId } : {}),
  };
}

/** Direct message delivering active same-room groups when a waiting user is admitted. */
export function sameRoomAudioAdmissionDirect(
  state: Pick<MeetRoomSnapshot, 'sameRoomAudioGroups' | 'presence'>,
  userId: string,
  enabled?: boolean
): Array<{ userId: string; message: SameRoomAudioServerMessage }> {
  if (!enabled) return [];
  return [
    {
      userId,
      message: sameRoomAudioStateMessage(
        pruneSameRoomAudioGroups(state.sameRoomAudioGroups, state.presence)
      ),
    },
  ];
}

/** Removes a departing participant from any same-room group and updates primary failover. */
export function removeParticipantFromSameRoomGroups(
  groups: readonly MeetSameRoomAudioGroup[] | undefined,
  userId: string,
  presence: Record<string, MeetRealtimePresence>
): {
  groups: MeetSameRoomAudioGroup[];
  changed: boolean;
  leftCount: number;
  failoverCount: number;
} {
  if (!groups?.length) {
    return { groups: [], changed: false, leftCount: 0, failoverCount: 0 };
  }
  const next: MeetSameRoomAudioGroup[] = [];
  let leftCount = 0;
  let failoverCount = 0;
  for (const group of groups) {
    const wasMember = group.memberUserIds.includes(userId);
    const wasPrimary = group.primaryUserId === userId;
    if (wasMember) leftCount += 1;
    const memberUserIds = group.memberUserIds.filter(
      (id) => id !== userId && Boolean(presence[id])
    );
    const primaryUserId = electPrimaryUserId(
      memberUserIds,
      presence,
      wasPrimary ? undefined : group.primaryUserId
    );
    if (!primaryUserId) continue;
    if (wasPrimary && primaryUserId !== userId) failoverCount += 1;
    next.push({
      code: group.code,
      primaryUserId,
      memberUserIds,
      createdAt: group.createdAt,
    });
  }
  return {
    groups: next,
    changed: !groupsEqual(groups, next),
    leftCount,
    failoverCount,
  };
}

function prunePacingMap(
  current: Record<string, number> | undefined,
  presence: Record<string, MeetRealtimePresence>,
  stamp?: { userId: string; at: number }
): Record<string, number> {
  const next: Record<string, number> = stamp
    ? { [stamp.userId]: stamp.at }
    : {};
  for (const [id, at] of Object.entries(current ?? {})) {
    if (stamp && id === stamp.userId) continue;
    if (presence[id]) next[id] = at;
  }
  return next;
}

/**
 * Coordinates opt-in same-room audio groups inside the Meet room Durable Object.
 *
 * Cost and stop-fence invariants:
 * - Refuses every command with zero state writes or broadcasts while the flag is off
 *   or while the staff-only trial gate rejects a non-staff token.
 * - Bounds group count, group membership, and per-user mutation rate.
 * - Idempotent no-ops (re-joining the same code, leaving while ungrouped, claiming
 *   primary when already primary) return the original state with zero writes or broadcasts.
 */
export function applySameRoomAudioCommand(
  state: MeetRoomSnapshot,
  message: MeetRealtimeClientMessage,
  token: MeetRealtimeTokenPayload,
  now: string,
  features: Pick<MeetClassFeatures, 'sameRoomAudio' | 'sameRoomAudioStaffOnly'>
): MeetRoomOutcome | null {
  if (
    message.type !== 'sameRoomAudio.join' &&
    message.type !== 'sameRoomAudio.leave' &&
    message.type !== 'sameRoomAudio.claimPrimary'
  ) {
    return null;
  }

  if (!features.sameRoomAudio) {
    return denied(state, 'same_room_audio_disabled', message.requestId);
  }
  if (!isSameRoomAudioTokenEligible(features, token)) {
    return denied(state, 'same_room_audio_staff_only', message.requestId);
  }

  const userId = token.userId;
  if (!state.presence[userId]) {
    return denied(state, 'awaiting_admission', message.requestId);
  }

  const currentGroups = pruneSameRoomAudioGroups(
    state.sameRoomAudioGroups,
    state.presence
  );
  const nowMs = Date.parse(now);

  if (message.type === 'sameRoomAudio.leave') {
    const existingGroup = currentGroups.find((group) =>
      group.memberUserIds.includes(userId)
    );
    if (!existingGroup) {
      return outcome(state, {
        ...(message.requestId
          ? {
              reply: [
                sameRoomAudioStateMessage(currentGroups, message.requestId),
              ],
            }
          : {}),
      });
    }
    const removal = removeParticipantFromSameRoomGroups(
      currentGroups,
      userId,
      state.presence
    );
    const nextGroups = removal.groups;
    const nextTelemetry = recordSameRoomGroupLeave(
      state.sameRoomAudioTelemetry,
      {
        leftCount: removal.leftCount,
        failoverCount: removal.failoverCount,
        now,
      }
    );
    const nextState: MeetRoomSnapshot = {
      ...state,
      sameRoomAudioGroups: nextGroups,
      ...(nextTelemetry ? { sameRoomAudioTelemetry: nextTelemetry } : {}),
      ...(state.lastSameRoomAudioAt
        ? {
            lastSameRoomAudioAt: prunePacingMap(
              state.lastSameRoomAudioAt,
              state.presence
            ),
          }
        : {}),
    };
    return outcome(nextState, {
      broadcast: [sameRoomAudioStateMessage(nextGroups)],
      ...(message.requestId
        ? { reply: [sameRoomAudioStateMessage(nextGroups, message.requestId)] }
        : {}),
    });
  }

  if (message.type === 'sameRoomAudio.claimPrimary') {
    if (token.role === 'viewer') {
      return denied(state, 'permission_denied', message.requestId);
    }
    const targetGroup = currentGroups.find((group) =>
      group.memberUserIds.includes(userId)
    );
    if (!targetGroup) {
      return denied(state, 'not_in_same_room_group', message.requestId);
    }
    if (targetGroup.primaryUserId === userId) {
      return outcome(state, {
        ...(message.requestId
          ? {
              reply: [
                sameRoomAudioStateMessage(currentGroups, message.requestId),
              ],
            }
          : {}),
      });
    }
    const lastAt = state.lastSameRoomAudioAt?.[userId];
    if (
      lastAt !== undefined &&
      nowMs - lastAt < MEET_SAME_ROOM_COMMAND_INTERVAL_MS
    ) {
      return denied(state, 'same_room_rate_limited', message.requestId);
    }
    const nextGroups = currentGroups.map((group) =>
      group.code === targetGroup.code
        ? { ...group, primaryUserId: userId }
        : group
    );
    const nextState: MeetRoomSnapshot = {
      ...state,
      sameRoomAudioGroups: nextGroups,
      sameRoomAudioTelemetry: recordSameRoomPrimaryClaim(
        state.sameRoomAudioTelemetry,
        now
      ),
      lastSameRoomAudioAt: prunePacingMap(
        state.lastSameRoomAudioAt,
        state.presence,
        { userId, at: nowMs }
      ),
    };
    return outcome(nextState, {
      broadcast: [sameRoomAudioStateMessage(nextGroups)],
      ...(message.requestId
        ? { reply: [sameRoomAudioStateMessage(nextGroups, message.requestId)] }
        : {}),
    });
  }

  // sameRoomAudio.join
  const code = message.code;
  const alreadyInCode = currentGroups.find(
    (group) => group.code === code && group.memberUserIds.includes(userId)
  );
  if (alreadyInCode) {
    return outcome(state, {
      ...(message.requestId
        ? {
            reply: [
              sameRoomAudioStateMessage(currentGroups, message.requestId),
            ],
          }
        : {}),
    });
  }

  const lastAt = state.lastSameRoomAudioAt?.[userId];
  if (
    lastAt !== undefined &&
    nowMs - lastAt < MEET_SAME_ROOM_COMMAND_INTERVAL_MS
  ) {
    return denied(state, 'same_room_rate_limited', message.requestId);
  }

  // Remove from any previous group first so one device belongs to at most one room group.
  const removal = removeParticipantFromSameRoomGroups(
    currentGroups,
    userId,
    state.presence
  );
  const withoutSelf = removal.groups;

  const target = withoutSelf.find((group) => group.code === code);
  if (!target && withoutSelf.length >= MEET_SAME_ROOM_MAX_GROUPS) {
    return denied(state, 'same_room_group_limit', message.requestId);
  }
  if (target && target.memberUserIds.length >= MEET_SAME_ROOM_MAX_MEMBERS) {
    return denied(state, 'same_room_member_limit', message.requestId);
  }

  const nextGroups: MeetSameRoomAudioGroup[] = target
    ? withoutSelf.map((group) => {
        if (group.code !== code) return group;
        const memberUserIds = [...group.memberUserIds, userId];
        const primaryUserId =
          electPrimaryUserId(
            memberUserIds,
            state.presence,
            group.primaryUserId
          ) ?? group.primaryUserId;
        return {
          ...group,
          primaryUserId,
          memberUserIds,
        };
      })
    : [
        ...withoutSelf,
        {
          code,
          primaryUserId: userId,
          memberUserIds: [userId],
          createdAt: now,
        },
      ];

  const joinedGroup = nextGroups.find((group) => group.code === code);
  const afterLeave = recordSameRoomGroupLeave(state.sameRoomAudioTelemetry, {
    leftCount: removal.leftCount,
    failoverCount: removal.failoverCount,
    now,
  });
  const nextTelemetry = recordSameRoomGroupJoin(afterLeave, {
    created: !target,
    resultingGroupSize: joinedGroup?.memberUserIds.length ?? 1,
    activeGroupCount: nextGroups.length,
    now,
  });

  const nextState: MeetRoomSnapshot = {
    ...state,
    sameRoomAudioGroups: nextGroups,
    sameRoomAudioTelemetry: nextTelemetry,
    lastSameRoomAudioAt: prunePacingMap(
      state.lastSameRoomAudioAt,
      state.presence,
      { userId, at: nowMs }
    ),
  };
  return outcome(nextState, {
    broadcast: [sameRoomAudioStateMessage(nextGroups)],
    ...(message.requestId
      ? { reply: [sameRoomAudioStateMessage(nextGroups, message.requestId)] }
      : {}),
  });
}
