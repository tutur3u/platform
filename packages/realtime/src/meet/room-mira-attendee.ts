import { z } from 'zod';
import { MEET_ASSISTANT_USER_ID } from './assistant-mentions';
import { isMeetRoomAdmin, meetRoomAdminKey } from './room-admins';
import type { MeetRealtimeTokenPayload } from './primitives';
import type { MeetRoomSnapshot } from './room';
import {
  MIRA_ATTENDEE_RATE_WINDOW_MS,
  miraAttendeeLimitsInput,
  type MiraAttendeeLimitsSettings,
  resolveMiraAttendeeLimits,
} from './room-mira-attendee-limits';

import type { RoomServiceResult, RoomServiceState } from './room-service';

export const miraAttendeeCommand = z.discriminatedUnion('action', [
  z.object({ action: z.literal('mira.invite') }).strict(),
  z.object({ action: z.literal('mira.remove') }).strict(),
  z.object({ action: z.literal('mira.mute'), muted: z.boolean() }).strict(),
]);

export type MiraAttendee = {
  id: typeof MEET_ASSISTANT_USER_ID;
  kind: 'ai_agent';
  displayName: 'Mira';
  muted: boolean;
};

const ANSWER_WINDOW_MS = 120_000;

type AnswerAdmission = {
  startedAt?: number;
  miraDispatches?: Record<string, number>;
};

function hasLiveAnswerAdmission(request: AnswerAdmission, now: number) {
  return (
    (request.startedAt !== undefined &&
      request.startedAt + ANSWER_WINDOW_MS > now) ||
    Object.values(request.miraDispatches ?? {}).some(
      (startedAt) => startedAt + ANSWER_WINDOW_MS > now
    )
  );
}

const limitsAction = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('mira.attendee.limits.get') }),
  z.strictObject({
    action: z.literal('mira.attendee.limits.set'),
    settings: miraAttendeeLimitsInput,
  }),
]);

export type MiraAttendeeState = {
  revision: number;
  attendee: MiraAttendee | null;
  starts: number[];
  totalStarts?: number;
  limitsSettings?: MiraAttendeeLimitsSettings;
};

export function stopMiraAttendee(state: MeetRoomSnapshot) {
  const current = state.miraAttendee;
  return current?.attendee
    ? { ...current, attendee: null, revision: current.revision + 1 }
    : current;
}

export function miraAttendeeEvent(state: RoomServiceState, enabled: boolean) {
  return {
    type: 'mira.attendee' as const,
    attendee:
      enabled && !state.ended ? (state.miraAttendee?.attendee ?? null) : null,
  };
}

export function applyMiraAttendee(
  state: RoomServiceState,
  token: MeetRealtimeTokenPayload,
  input: unknown,
  enabled: boolean,
  next: () => RoomServiceResult,
  now = Date.now()
): RoomServiceResult {
  const fail = (status: number, code: string): RoomServiceResult => ({
    state,
    status,
    body: { error: code, code },
  });
  const command = miraAttendeeCommand.safeParse(input);
  const current = state.miraAttendee;
  const trustedActor = token.scopes.includes('meet:server');
  const accountId = meetRoomAdminKey(token);
  const canManage = () =>
    trustedActor &&
    !token.guest &&
    token.participantKind !== 'guest' &&
    isMeetRoomAdmin({
      role: state.lifecycle?.ownerAccountId === accountId ? 'host' : 'speaker',
      roomAdmin: state.roomAdmins?.includes(accountId),
    }) &&
    Object.values(state.presence).some(
      (person) =>
        !person.guest &&
        !person.external &&
        meetRoomAdminKey(person) === accountId
    );
  const settings = current?.limitsSettings ?? resolveMiraAttendeeLimits();
  const staff = token.miraAttendeeStaff === true;
  const limitsCommand = limitsAction.safeParse(input);
  if (limitsCommand.success) {
    if (!enabled) return fail(403, 'MIRA_DEPLOYMENT_DISABLED');
    const admin = canManage();
    const admitted = Object.values(state.presence).some(
      (person) => meetRoomAdminKey(person) === accountId
    );
    if (!trustedActor || !admitted) return fail(403, 'MIRA_ATTENDEE_FORBIDDEN');
    const view = (values: MiraAttendeeLimitsSettings) => ({
      ...values,
      canRaise: admin && (values.preset !== 'event_staff' || staff),
      canUseStaffTier: admin && staff,
    });
    if (limitsCommand.data.action === 'mira.attendee.limits.get')
      return { state, body: view(settings) };
    if (state.ended) return fail(409, 'MIRA_ATTENDEE_ENDED');
    if (
      !admin ||
      (limitsCommand.data.settings.preset === 'event_staff' && !staff)
    )
      return fail(403, 'MIRA_ATTENDEE_FORBIDDEN');
    const limitsSettings = resolveMiraAttendeeLimits(
      limitsCommand.data.settings
    );
    return {
      state: {
        ...state,
        miraAttendee: {
          ...(current ?? { attendee: null, revision: 0, starts: [] }),
          limitsSettings,
        },
      },
      body: view(limitsSettings),
    };
  }
  if (command.success) {
    if (!enabled) return fail(403, 'MIRA_DEPLOYMENT_DISABLED');
    if (!canManage()) return fail(403, 'MIRA_ATTENDEE_FORBIDDEN');
    if (state.ended) return fail(409, 'MIRA_ATTENDEE_ENDED');
    const previous = current?.attendee ?? null;
    const action = command.data;
    let attendee = previous;
    if (action.action === 'mira.invite')
      attendee ??= {
        id: MEET_ASSISTANT_USER_ID,
        kind: 'ai_agent',
        displayName: 'Mira',
        muted: false,
      };
    if (action.action === 'mira.remove') attendee = null;
    if (action.action === 'mira.mute') {
      if (!previous) return fail(409, 'MIRA_ATTENDEE_ABSENT');
      if (previous.muted !== action.muted)
        attendee = { ...previous, muted: action.muted };
    }
    if (attendee === previous) return { state, body: { attendee } };
    const updated = {
      ...state,
      miraAttendee: {
        ...current,
        attendee,
        revision: (current?.revision ?? 0) + 1,
        starts: current?.starts ?? [],
      },
    };
    return {
      state: updated,
      body: { attendee },
      messages: [miraAttendeeEvent(updated, enabled)],
    };
  }

  const request = input as {
    action?: string;
    messageId?: string;
    attendee?: boolean;
    body?: string;
  } | null;
  if (
    request?.action === 'ai.reserve' &&
    current?.attendee &&
    request.attendee !== true
  )
    return fail(409, 'MIRA_ATTENDEE_REQUEST_REQUIRED');
  if (request?.action === 'ai.finish' && request.body && request.messageId) {
    const pending = state.aiRequests?.[request.messageId];
    if (
      pending &&
      (!miraRoomTurnCurrent(state, pending, now) ||
        (!enabled && pending.miraAttendeeRevision !== undefined))
    )
      return fail(409, 'MIRA_ATTENDEE_STOPPED');
  }
  if (
    request?.action !== 'ai.reserve' ||
    request.attendee !== true ||
    typeof request.messageId !== 'string'
  )
    return next();
  if (!enabled) return fail(403, 'MIRA_DEPLOYMENT_DISABLED');
  if (state.ended) return fail(409, 'MIRA_ATTENDEE_ENDED');
  if (token.eventRoom && !token.eventRoom.mira)
    return fail(403, 'MIRA_DEPLOYMENT_DISABLED');
  if (!current?.attendee) return fail(409, 'MIRA_ATTENDEE_ABSENT');
  if (current.attendee.muted) return fail(409, 'MIRA_ATTENDEE_MUTED');
  const totalStarts = current.totalStarts ?? current.starts.length;
  const recentStarts = current.starts.filter(
    (start) => now - start < MIRA_ATTENDEE_RATE_WINDOW_MS
  );
  const limitReached = (
    limit: 'per_person' | 'per_minute' | 'per_meeting'
  ): RoomServiceResult => ({
    state,
    status: 429,
    body: {
      error: 'Mira attendee limit reached',
      code: 'mira_attendee_limit_reached',
      limit,
      canRaise: canManage() && (settings.preset !== 'event_staff' || staff),
    },
  });
  const { perPerson, perMinute, perMeeting } = settings.limits;
  if (perMeeting !== null && totalStarts >= perMeeting)
    return limitReached('per_meeting');
  const attendeeRequests = Object.values(state.aiRequests ?? {}).filter(
    (pending) => pending.miraAttendeeRevision !== undefined
  );
  const recentAskerStarts = attendeeRequests.filter(
    (pending) =>
      pending.userId === accountId &&
      pending.startedAt !== undefined &&
      now - pending.startedAt < MIRA_ATTENDEE_RATE_WINDOW_MS
  );
  if (perMinute !== null && recentStarts.length >= perMinute)
    return limitReached('per_minute');
  if (perPerson !== null && recentAskerStarts.length >= perPerson)
    return limitReached('per_person');
  if (
    attendeeRequests.some(
      (pending) =>
        pending.status === 'pending' && hasLiveAnswerAdmission(pending, now)
    )
  )
    return fail(429, 'MIRA_ATTENDEE_RATE_LIMITED');
  const result = next();
  const pending = result.state.aiRequests?.[request.messageId];
  if (result.status || !pending) return result;
  return {
    ...result,
    state: {
      ...result.state,
      miraAttendee: {
        ...current,
        starts: [...recentStarts, now],
        totalStarts: totalStarts + 1,
      },
      aiRequests: {
        ...result.state.aiRequests,
        [request.messageId]: {
          ...pending,
          miraAttendeeRevision: current.revision,
          startedAt: now,
        },
      },
    },
  };
}

export function miraRoomTurnCurrent(
  state: RoomServiceState,
  request: {
    miraAttendeeRevision?: number;
    miraRoomModeRevision?: number;
    startedAt?: number;
  },
  now = Date.now()
) {
  const current = state.miraAttendee;
  const revision = request.miraRoomModeRevision;
  if (state.ended || (current?.revision ?? 0) !== revision) return false;
  if (request.miraAttendeeRevision === undefined) return !current?.attendee;
  return (
    !!current?.attendee &&
    !current.attendee.muted &&
    request.startedAt !== undefined &&
    now - request.startedAt < ANSWER_WINDOW_MS
  );
}

export function retainMiraAnswerAdmissions(
  state: RoomServiceState,
  now: number
) {
  const requests = state.aiRequests ?? {};
  if (Object.keys(requests).length < 1_000) return requests;
  const liveMessages = new Set(state.chat?.map(({ id }) => id));
  return Object.fromEntries(
    Object.entries(requests).filter(([id, request]) => {
      if (request.miraAttendeeRevision === undefined) return true;
      if (request.status === 'pending')
        return hasLiveAnswerAdmission(request, now);
      return (
        liveMessages.has(id) ||
        (request.startedAt !== undefined &&
          now - request.startedAt < MIRA_ATTENDEE_RATE_WINDOW_MS)
      );
    })
  );
}
