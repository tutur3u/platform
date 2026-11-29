import { z } from 'zod';
import {
  isSameRoomAudioTokenEligible,
  type MeetClassFeatures,
} from './class-features';
import type { MeetRealtimeClientMessage } from './messages';
import { canMeetRealtimeManageParticipants } from './permissions';
import type {
  MeetRealtimePresence,
  MeetRealtimeTokenPayload,
} from './primitives';
import type { MeetRoomOutcome, MeetRoomSnapshot } from './room';
import { denied, outcome } from './room-outcome';
import type { MeetSameRoomAudioGroup } from './room-same-room-audio';
import type { RoomServiceResult, RoomServiceState } from './room-service';

/** Minimum interval between client telemetry batches from one device. */
export const MEET_SAME_ROOM_TELEMETRY_INTERVAL_MS = 10_000;
/** Hard ceiling on client telemetry reports persisted per room. */
export const MEET_SAME_ROOM_TELEMETRY_MAX_REPORTS = 64;
/** Maximum increment per counter in a single client telemetry batch. */
export const MEET_SAME_ROOM_TELEMETRY_MAX_DELTA = 20;

export const MEET_SAME_ROOM_CLIENT_ERROR_CATEGORIES = [
  'invalid_code',
  'rate_limited',
  'limit_reached',
  'disabled',
  'staff_only',
  'signaling_error',
  'join_failed',
  'leave_failed',
  'claim_primary_failed',
  'mute_enforce_failed',
  'other',
] as const;

export type MeetSameRoomClientErrorCategory =
  (typeof MEET_SAME_ROOM_CLIENT_ERROR_CATEGORIES)[number];

const counterDelta = z
  .number()
  .int()
  .min(0)
  .max(MEET_SAME_ROOM_TELEMETRY_MAX_DELTA);

const requestId = z.string().trim().min(1).max(120).optional();

export const meetSameRoomClientErrorCategorySchema = z.enum(
  MEET_SAME_ROOM_CLIENT_ERROR_CATEGORIES
);

export const meetSameRoomTelemetryDeltaSchema = z
  .object({
    overlapGrouped: counterDelta.optional(),
    overlapUngrouped: counterDelta.optional(),
    mutePolicyConflicts: counterDelta.optional(),
    clientErrors: z
      .partialRecord(meetSameRoomClientErrorCategorySchema, counterDelta)
      .optional(),
  })
  .strict();

export type MeetSameRoomTelemetryDelta = z.infer<
  typeof meetSameRoomTelemetryDeltaSchema
>;

export const sameRoomAudioTelemetryClientMessages = [
  z.object({
    type: z.literal('sameRoomAudio.telemetry'),
    delta: meetSameRoomTelemetryDeltaSchema,
    requestId,
  }),
  z.object({
    type: z.literal('sameRoomAudio.telemetry.read'),
    requestId,
  }),
] as const;

/**
 * Privacy-safe, bounded room aggregate for the same-room audio trial.
 * Stores counters and timestamps only: never user IDs, names, codes, or audio.
 */
export interface MeetSameRoomAudioTelemetryState {
  groupCreates: number;
  groupJoins: number;
  groupLeaves: number;
  peakGroupSize: number;
  peakActiveGroups: number;
  joinGroupSizeSum: number;
  primaryFailovers: number;
  manualPrimaryClaims: number;
  overlapDetectionsGrouped: number;
  overlapDetectionsUngrouped: number;
  mutePolicyConflicts: number;
  clientErrorTotal: number;
  clientErrors: Partial<Record<MeetSameRoomClientErrorCategory, number>>;
  clientReportsAccepted: number;
  firstEventAt?: string;
  lastEventAt?: string;
  emittedAt?: string;
}

export interface MeetSameRoomAudioTelemetrySummary {
  groupCreates: number;
  groupJoins: number;
  groupLeaves: number;
  peakGroupSize: number;
  peakActiveGroups: number;
  avgGroupSizeOnJoin: number;
  activeGroupCount: number;
  activeGroupedMembers: number;
  primaryFailovers: number;
  manualPrimaryClaims: number;
  overlapDetectionsGrouped: number;
  overlapDetectionsUngrouped: number;
  mutePolicyConflicts: number;
  clientErrorTotal: number;
  clientErrors: Partial<Record<MeetSameRoomClientErrorCategory, number>>;
  clientReportsAccepted: number;
  regressionSignals: number;
  firstEventAt: string | null;
  lastEventAt: string | null;
}

export type SameRoomAudioTelemetryServerMessage = {
  type: 'sameRoomAudio.telemetry.summary';
  summary: MeetSameRoomAudioTelemetrySummary | null;
  requestId?: string;
};

export function createSameRoomAudioTelemetry(
  now?: string
): MeetSameRoomAudioTelemetryState {
  return {
    groupCreates: 0,
    groupJoins: 0,
    groupLeaves: 0,
    peakGroupSize: 0,
    peakActiveGroups: 0,
    joinGroupSizeSum: 0,
    primaryFailovers: 0,
    manualPrimaryClaims: 0,
    overlapDetectionsGrouped: 0,
    overlapDetectionsUngrouped: 0,
    mutePolicyConflicts: 0,
    clientErrorTotal: 0,
    clientErrors: {},
    clientReportsAccepted: 0,
    ...(now ? { firstEventAt: now, lastEventAt: now } : {}),
  };
}

function touchTelemetry(
  current: MeetSameRoomAudioTelemetryState | undefined,
  now: string
): MeetSameRoomAudioTelemetryState {
  const base = current ?? createSameRoomAudioTelemetry(now);
  return {
    ...base,
    clientErrors: { ...base.clientErrors },
    firstEventAt: base.firstEventAt ?? now,
    lastEventAt: now,
  };
}

export function recordSameRoomGroupJoin(
  current: MeetSameRoomAudioTelemetryState | undefined,
  input: {
    created: boolean;
    resultingGroupSize: number;
    activeGroupCount: number;
    now: string;
  }
): MeetSameRoomAudioTelemetryState {
  const next = touchTelemetry(current, input.now);
  next.groupJoins += 1;
  if (input.created) next.groupCreates += 1;
  next.joinGroupSizeSum += input.resultingGroupSize;
  next.peakGroupSize = Math.max(next.peakGroupSize, input.resultingGroupSize);
  next.peakActiveGroups = Math.max(
    next.peakActiveGroups,
    input.activeGroupCount
  );
  return next;
}

export function recordSameRoomGroupLeave(
  current: MeetSameRoomAudioTelemetryState | undefined,
  input: {
    leftCount: number;
    failoverCount: number;
    now: string;
  }
): MeetSameRoomAudioTelemetryState | undefined {
  if (input.leftCount <= 0 && input.failoverCount <= 0) return current;
  const next = touchTelemetry(current, input.now);
  next.groupLeaves += input.leftCount;
  next.primaryFailovers += input.failoverCount;
  return next;
}

export function recordSameRoomPrimaryClaim(
  current: MeetSameRoomAudioTelemetryState | undefined,
  now: string
): MeetSameRoomAudioTelemetryState {
  const next = touchTelemetry(current, now);
  next.manualPrimaryClaims += 1;
  return next;
}

function deltaHasSignal(delta: MeetSameRoomTelemetryDelta): boolean {
  if (
    (delta.overlapGrouped ?? 0) > 0 ||
    (delta.overlapUngrouped ?? 0) > 0 ||
    (delta.mutePolicyConflicts ?? 0) > 0
  ) {
    return true;
  }
  if (!delta.clientErrors) return false;
  return Object.values(delta.clientErrors).some(
    (count) => typeof count === 'number' && count > 0
  );
}

function pruneTelemetryPacingMap(
  current: Record<string, number> | undefined,
  presence: Record<string, MeetRealtimePresence>,
  stamp: { userId: string; at: number }
): Record<string, number> {
  const next: Record<string, number> = { [stamp.userId]: stamp.at };
  for (const [id, at] of Object.entries(current ?? {})) {
    if (id === stamp.userId) continue;
    if (presence[id]) next[id] = at;
  }
  return next;
}

/**
 * Handles client trial telemetry batches and live staff/host summary reads.
 *
 * Stop-fence and cost invariants:
 * - Refuses every report with zero state writes while disabled or ineligible.
 * - Refuses rate-limited or over-cap reports with zero state writes.
 * - Ignores empty batches with zero state writes and never broadcasts.
 */
export function applySameRoomTelemetryCommand(
  state: MeetRoomSnapshot,
  message: MeetRealtimeClientMessage,
  token: MeetRealtimeTokenPayload,
  now: string,
  features: MeetClassFeatures
): MeetRoomOutcome | null {
  if (
    message.type !== 'sameRoomAudio.telemetry' &&
    message.type !== 'sameRoomAudio.telemetry.read'
  ) {
    return null;
  }

  const userId = token.userId;
  if (!state.presence[userId]) {
    return denied(state, 'awaiting_admission', message.requestId);
  }

  if (message.type === 'sameRoomAudio.telemetry.read') {
    if (
      !canMeetRealtimeManageParticipants(token) &&
      token.sameRoomAudioStaff !== true
    ) {
      return denied(state, 'permission_denied', message.requestId);
    }
    return outcome(state, {
      reply: [
        {
          type: 'sameRoomAudio.telemetry.summary',
          requestId: message.requestId,
          summary: summarizeSameRoomAudioTelemetry(
            state.sameRoomAudioTelemetry,
            state.sameRoomAudioGroups
          ),
        },
      ],
    });
  }

  if (!features.sameRoomAudio) {
    return denied(state, 'same_room_audio_disabled', message.requestId);
  }
  if (!isSameRoomAudioTokenEligible(features, token)) {
    return denied(state, 'same_room_audio_staff_only', message.requestId);
  }
  if (!deltaHasSignal(message.delta)) {
    return outcome(state);
  }

  const nowMs = Date.parse(now);
  const lastAt = state.lastSameRoomTelemetryAt?.[userId];
  if (
    lastAt !== undefined &&
    nowMs - lastAt < MEET_SAME_ROOM_TELEMETRY_INTERVAL_MS
  ) {
    return denied(state, 'same_room_telemetry_rate_limited', message.requestId);
  }
  const existing = state.sameRoomAudioTelemetry;
  if (
    (existing?.clientReportsAccepted ?? 0) >=
    MEET_SAME_ROOM_TELEMETRY_MAX_REPORTS
  ) {
    return denied(state, 'same_room_telemetry_limit', message.requestId);
  }

  const next = touchTelemetry(existing, now);
  next.overlapDetectionsGrouped += message.delta.overlapGrouped ?? 0;
  next.overlapDetectionsUngrouped += message.delta.overlapUngrouped ?? 0;
  next.mutePolicyConflicts += message.delta.mutePolicyConflicts ?? 0;
  if (message.delta.clientErrors) {
    for (const category of MEET_SAME_ROOM_CLIENT_ERROR_CATEGORIES) {
      const increment = message.delta.clientErrors[category] ?? 0;
      if (increment <= 0) continue;
      next.clientErrors[category] =
        (next.clientErrors[category] ?? 0) + increment;
      next.clientErrorTotal += increment;
    }
  }
  next.clientReportsAccepted += 1;

  return outcome({
    ...state,
    sameRoomAudioTelemetry: next,
    lastSameRoomTelemetryAt: pruneTelemetryPacingMap(
      state.lastSameRoomTelemetryAt,
      state.presence,
      { userId, at: nowMs }
    ),
  });
}

export function summarizeSameRoomAudioTelemetry(
  telemetry: MeetSameRoomAudioTelemetryState | undefined,
  activeGroups?: readonly MeetSameRoomAudioGroup[]
): MeetSameRoomAudioTelemetrySummary | null {
  const activeGroupCount = activeGroups?.length ?? 0;
  const activeGroupedMembers = (activeGroups ?? []).reduce(
    (sum, group) => sum + group.memberUserIds.length,
    0
  );
  if (!telemetry && activeGroupCount === 0) return null;
  const base = telemetry ?? createSameRoomAudioTelemetry();
  const avgGroupSizeOnJoin =
    base.groupJoins > 0
      ? Number((base.joinGroupSizeSum / base.groupJoins).toFixed(2))
      : 0;
  const regressionSignals =
    base.mutePolicyConflicts +
    base.clientErrorTotal +
    base.overlapDetectionsGrouped;
  return {
    groupCreates: base.groupCreates,
    groupJoins: base.groupJoins,
    groupLeaves: base.groupLeaves,
    peakGroupSize: base.peakGroupSize,
    peakActiveGroups: base.peakActiveGroups,
    avgGroupSizeOnJoin,
    activeGroupCount,
    activeGroupedMembers,
    primaryFailovers: base.primaryFailovers,
    manualPrimaryClaims: base.manualPrimaryClaims,
    overlapDetectionsGrouped: base.overlapDetectionsGrouped,
    overlapDetectionsUngrouped: base.overlapDetectionsUngrouped,
    mutePolicyConflicts: base.mutePolicyConflicts,
    clientErrorTotal: base.clientErrorTotal,
    clientErrors: { ...base.clientErrors },
    clientReportsAccepted: base.clientReportsAccepted,
    regressionSignals,
    firstEventAt: base.firstEventAt ?? null,
    lastEventAt: base.lastEventAt ?? null,
  };
}

const telemetryServiceSchema = z.object({
  action: z.literal('sameRoomAudio.telemetry.read'),
});

/** Room-service handler for staff/host trial telemetry queries. */
export function applySameRoomTelemetryService(
  snapshot: RoomServiceState,
  token: MeetRealtimeTokenPayload,
  input: unknown
): RoomServiceResult | null {
  const parsed = telemetryServiceSchema.safeParse(input);
  if (!parsed.success) return null;
  if (token.role !== 'host' && token.sameRoomAudioStaff !== true) {
    return { state: snapshot, body: { error: 'Forbidden' }, status: 403 };
  }
  return {
    state: snapshot,
    body: {
      sameRoomAudio: summarizeSameRoomAudioTelemetry(
        snapshot.sameRoomAudioTelemetry,
        snapshot.sameRoomAudioGroups
      ),
    },
  };
}

/**
 * Emits one bounded, privacy-safe structured log line when a room with
 * recorded trial telemetry ends, stamping `emittedAt` so it never repeats.
 */
export function emitEndedSameRoomAudioTelemetry<T extends MeetRoomSnapshot>(
  snapshot: T,
  log: (event: string, payload: Record<string, unknown>) => void = (
    event,
    payload
  ) => console.info(event, payload)
): T {
  const telemetry = snapshot.sameRoomAudioTelemetry;
  if (!snapshot.ended || !telemetry || telemetry.emittedAt) return snapshot;
  const summary = summarizeSameRoomAudioTelemetry(telemetry);
  const emittedAt = snapshot.endedAt ?? new Date().toISOString();
  if (summary) {
    log('meet.same_room_audio.telemetry', {
      event: 'meet.same_room_audio.telemetry',
      ...summary,
      endedAt: emittedAt,
    });
  }
  return {
    ...snapshot,
    sameRoomAudioTelemetry: {
      ...telemetry,
      emittedAt,
    },
  };
}
