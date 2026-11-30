import { z } from 'zod';
import { MEET_ASSISTANT_USER_ID } from './assistant-mentions';
import { isMeetRoomAdmin, meetRoomAdminKey } from './room-admins';
import type { MeetRealtimeTokenPayload } from './primitives';
import type { MeetRoomSnapshot } from './room';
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
const RATE_WINDOW_MS = 60_000;
const MAX_ASKER_STARTS_PER_WINDOW = 2;

export type MiraAttendeeState = {
  revision: number;
  attendee: MiraAttendee | null;
  starts: number[];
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
  if (command.success) {
    if (!enabled) return fail(403, 'MIRA_DEPLOYMENT_DISABLED');
    const accountId = meetRoomAdminKey(token);
    if (
      !token.scopes.includes('meet:server') ||
      token.guest ||
      token.participantKind === 'guest' ||
      !isMeetRoomAdmin({
        role:
          state.lifecycle?.ownerAccountId === accountId ? 'host' : 'speaker',
        roomAdmin: state.roomAdmins?.includes(accountId),
      }) ||
      !Object.values(state.presence).some(
        (person) =>
          !person.guest &&
          !person.external &&
          meetRoomAdminKey(person) === accountId
      )
    )
      return fail(403, 'MIRA_ATTENDEE_FORBIDDEN');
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
  if (current.starts.length >= 30) return fail(429, 'MIRA_ATTENDEE_BUDGET');
  const accountId = meetRoomAdminKey(token);
  const attendeeRequests = Object.values(state.aiRequests ?? {}).filter(
    (pending) => pending.miraAttendeeRevision !== undefined
  );
  const recentAskerStarts = attendeeRequests.filter(
    (pending) =>
      pending.userId === accountId &&
      pending.startedAt !== undefined &&
      now - pending.startedAt < RATE_WINDOW_MS
  );
  if (
    recentAskerStarts.length >= MAX_ASKER_STARTS_PER_WINDOW ||
    current.starts.filter((start) => now - start < RATE_WINDOW_MS).length >=
      4 ||
    attendeeRequests.some(
      (pending) =>
        pending.status === 'pending' &&
        ((pending.startedAt ?? now) + ANSWER_WINDOW_MS > now ||
          Object.values(pending.miraDispatches ?? {}).some(
            (startedAt) => startedAt + ANSWER_WINDOW_MS > now
          ))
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
      miraAttendee: { ...current, starts: [...current.starts, now] },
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
