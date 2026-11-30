import { expect, it } from 'vitest';
import {
  admitOrHold,
  createMeetRoomSnapshot,
  meetRealtimeTokenPayloadSchema,
} from './index';
import { applyMiraAttendee, miraRoomTurnCurrent } from './room-mira-attendee';
import { withMeetRoomAdmin } from './room-admins';
import { observeRoomConnections } from './room-lifecycle';
import { liveRoomAnnouncements } from './room-live';
import { endMeetRoom } from './room-ending';
import { fenceMiraRoomRequest } from './room-mira-dispatch';
import { type RoomServiceState, roomService } from './room-service';

const attendee = meetRealtimeTokenPayloadSchema.parse({
  exp: 2_000_000_000,
  limits: {},
  roomId: 'room',
  mode: 'call',
  role: 'speaker',
  userId: '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691',
  meetingId: '5e5217de-9bb3-4e20-8d99-526ad3e7e34f',
  wsId: '0f1a64f7-780f-4d30-9d72-5530f204e95c',
  scopes: ['meet:server'],
});
const host = {
  ...attendee,
  role: 'host' as const,
  userId: '8b5c036d-d38d-4c12-b8e8-2e0b2b4a2691',
};
const initial = () => {
  const joinedAt = new Date().toISOString();
  const state = admitOrHold(createMeetRoomSnapshot(), host, joinedAt).state;
  return observeRoomConnections(
    admitOrHold(state, attendee, joinedAt).state,
    new Set([host.userId, attendee.userId]),
    Date.parse(joinedAt),
    host
  );
};
const assigned = withMeetRoomAdmin({ roomAdmins: [attendee.userId] }, attendee);

it.each([
  [host, [], undefined],
  [attendee, [attendee.userId], undefined],
  [assigned, [], 403],
  [{ ...attendee, role: 'host' as const }, [], 403],
  [{ ...attendee, guest: true as const }, [attendee.userId], 403],
  [{ ...attendee, participantKind: 'guest' as const }, [attendee.userId], 403],
  [{ ...attendee, scopes: ['meet:server', 'participants:manage'] }, [], 403],
  [attendee, [], 403],
  [{ ...host, scopes: [] }, [], 403],
] as const)(
  'checks current control authority for %j',
  (actor, admins, status) => {
    const state = { ...initial(), roomAdmins: [...admins] };
    const token = { ...actor, scopes: [...actor.scopes] };
    for (const action of ['mira.invite', 'mira.remove', 'mira.mute']) {
      const invited = applyMiraAttendee(
        state,
        host,
        { action: 'mira.invite' },
        true,
        () => {
          throw new Error('Unexpected fallthrough');
        }
      ).state;
      const command =
        action === 'mira.mute' ? { action, muted: true } : { action };
      expect(
        applyMiraAttendee(invited, token, command, true, () => {
          throw new Error('Unexpected fallthrough');
        }).status
      ).toBe(status);
    }
  }
);

it('charges admission against durable room limits and fences stopped revisions', () => {
  let state: RoomServiceState = initial();
  const run = (command: unknown, now = 0, actor = host as typeof attendee) => {
    const result = applyMiraAttendee(
      state,
      actor,
      command,
      true,
      () => roomService(state, actor, command),
      now
    );
    state = result.state;
    return result;
  };
  run({ action: 'mira.invite' });
  const actorFor = (index: number) => (index % 4 < 2 ? host : attendee);
  state.chat = Array.from({ length: 31 }, (_, index) => ({
    type: 'chat.message',
    id: String(index),
    userId: actorFor(index).userId,
    displayName: 'Participant',
    body: '@Mira question',
    createdAt: new Date().toISOString(),
  }));
  const reserve = (index: number, now = 0, actor = actorFor(index)) =>
    run(
      { action: 'ai.reserve', attendee: true, messageId: String(index) },
      now,
      actor
    );
  const finish = (index: number) =>
    run(
      { action: 'ai.finish', messageId: String(index), costUsd: 0 },
      0,
      actorFor(index)
    );
  expect(reserve(0).status).toBeUndefined();
  expect(reserve(1).status).toBe(429);
  const ended = endMeetRoom(state, new Date().toISOString());
  expect(ended.miraAttendee?.attendee).toBeNull();
  expect(ended.miraAttendee?.starts).toEqual([0]);
  const request = state.aiRequests?.['0'];
  expect(request?.miraAttendeeRevision).toBeDefined();
  expect(miraRoomTurnCurrent({ ...state, ended: true }, request!, 0)).toBe(
    false
  );
  run({ action: 'mira.remove' });
  run({ action: 'mira.invite' });
  expect(
    run({ action: 'ai.finish', messageId: '0', body: 'Late answer' }).status
  ).toBe(409);
  finish(0);
  expect(reserve(0).status).toBe(409);
  for (let index = 1; index < 30; index++) {
    if (index === 2) {
      const reconnectedHost = {
        ...host,
        accountId: host.userId,
        userId: '7b5c036d-d38d-4c12-b8e8-2e0b2b4a2691',
      };
      expect(reserve(index, 0, reconnectedHost).body).toMatchObject({
        code: 'mira_attendee_limit_reached',
        limit: 'per_person',
        canRaise: true,
      });
    }
    if (index === 4)
      expect(reserve(index).body).toMatchObject({
        code: 'mira_attendee_limit_reached',
        limit: 'per_minute',
      });
    expect(
      reserve(index, Math.floor(index / 4) * 60_000).status
    ).toBeUndefined();
    finish(index);
  }
  expect(reserve(30, 600_000).body).toMatchObject({
    code: 'mira_attendee_limit_reached',
    limit: 'per_meeting',
  });
});

it('does not reserve an answer or spend the room budget without room consent', () => {
  const state = applyMiraAttendee(
    initial(),
    host,
    { action: 'mira.invite' },
    true,
    () => {
      throw new Error('Unexpected fallthrough');
    }
  ).state;
  const input = { action: 'ai.reserve', attendee: true, messageId: 'question' };
  const result = applyMiraAttendee(state, host, input, true, () =>
    fenceMiraRoomRequest(state, host, input, () =>
      roomService(state, host, input)
    )
  );
  expect(result.body).toMatchObject({ code: 'MIRA_ROOM_CONSENT_REQUIRED' });
  expect(result.state.miraAttendee?.starts).toEqual([]);
  expect(result.state.aiRequests).toBeUndefined();
});

it('announces the attendee on reconnect only when the flag is enabled', () => {
  const state = applyMiraAttendee(
    initial(),
    host,
    { action: 'mira.invite' },
    true,
    () => {
      throw new Error('Unexpected fallthrough');
    }
  ).state;
  expect(liveRoomAnnouncements(state)).toEqual([]);
  expect(liveRoomAnnouncements(state, true)).toEqual([
    {
      type: 'mira.attendee',
      attendee: expect.objectContaining({ kind: 'ai_agent', muted: false }),
    },
  ]);
});

it('lets room admins configure standard limits and only verified staff set unlimited limits', () => {
  const state = initial();
  const set = (actor: typeof attendee, settings: unknown) =>
    applyMiraAttendee(
      state,
      actor,
      { action: 'mira.attendee.limits.set', settings },
      true,
      () => ({ state, body: {}, status: 400 })
    );
  const custom = {
    preset: 'custom',
    limits: { perPerson: 8, perMinute: 16, perMeeting: 300 },
  };
  expect(set(attendee, custom).status).toBe(403);
  expect(set({ ...attendee, miraAttendeeStaff: true }, custom).status).toBe(
    403
  );
  expect(set(host, custom).body).toMatchObject({
    ...custom,
    canRaise: true,
    canUseStaffTier: false,
  });
  const staff = {
    preset: 'event_staff',
    limits: { perPerson: null, perMinute: null, perMeeting: null },
  };
  expect(set(host, staff).status).toBe(403);
  const configured = set({ ...host, miraAttendeeStaff: true }, staff);
  expect(configured.body).toMatchObject({ ...staff, canUseStaffTier: true });
  const memberView = applyMiraAttendee(
    configured.state,
    attendee,
    { action: 'mira.attendee.limits.get' },
    true,
    () => {
      throw new Error('Unexpected fallthrough');
    }
  );
  expect(memberView.body).toMatchObject({
    ...staff,
    canRaise: false,
    canUseStaffTier: false,
  });
});

it('admits a fresh attendee turn after stranded requests expire', () => {
  const now = Date.now();
  const invited = applyMiraAttendee(
    initial(),
    host,
    { action: 'mira.invite' },
    true,
    () => {
      throw new Error('Unexpected fallthrough');
    },
    now
  ).state;
  const chat = ['stranded-0', 'fresh'].map((id) => ({
    type: 'chat.message' as const,
    id,
    userId: host.userId,
    displayName: 'Participant',
    body: '@Mira question',
    createdAt: new Date(now).toISOString(),
  }));
  const state: RoomServiceState = {
    ...invited,
    chat,
    aiRequests: Object.fromEntries(
      Array.from({ length: 1_000 }, (_, index) => [
        `stranded-${index}`,
        {
          userId: host.userId,
          status: 'pending',
          startedAt: now - 120_001,
          miraAttendeeRevision: invited.miraAttendee!.revision,
        },
      ])
    ),
  };

  const input = { action: 'ai.reserve', attendee: true, messageId: 'fresh' };
  const active: RoomServiceState = {
    ...state,
    aiRequests: {
      ...state.aiRequests,
      'stranded-0': {
        ...state.aiRequests!['stranded-0']!,
        miraDispatches: { lease: now - 1 },
      },
    },
  };
  expect(
    applyMiraAttendee(
      active,
      host,
      input,
      true,
      () => roomService(active, host, input),
      now
    )
  ).toMatchObject({ status: 429 });

  const result = applyMiraAttendee(
    state,
    host,
    input,
    true,
    () => roomService(state, host, input),
    now
  );
  expect(result.status).toBeUndefined();
  expect(Object.keys(result.state.aiRequests ?? {})).toEqual(['fresh']);
  expect(result.state.aiRequests?.fresh?.status).toBe('pending');
});
