import { expect, it } from 'vitest';
import {
  admitOrHold,
  createMeetRoomSnapshot,
  meetRealtimeTokenPayloadSchema,
} from './index';
import {
  applyMiraAttendee,
  miraAttendeeRequestCurrent,
} from './room-mira-attendee';
import { fenceMiraRoomRequest } from './room-mira-dispatch';
import { type RoomServiceState, roomService } from './room-service';

const attendee = meetRealtimeTokenPayloadSchema.parse({
  exp: 2_000_000_000,
  limits: {},
  roomId: 'room',
  mode: 'call',
  role: 'speaker',
  userId: 'participant',
  scopes: ['meet:server'],
});
const host = { ...attendee, role: 'host' as const };
const initial = () =>
  admitOrHold(createMeetRoomSnapshot(), attendee, new Date().toISOString())
    .state;

it.each([
  [host, undefined],
  [{ ...attendee, scopes: ['meet:server', 'class:cohost'] }, undefined],
  [{ ...attendee, scopes: ['meet:server', 'participants:manage'] }, undefined],
  [attendee, 403],
  [{ ...host, scopes: [] }, 403],
] as const)('checks control authority for %j', (actor, status) => {
  const state = initial();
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
});

it('charges admission against durable room limits and fences stopped revisions', () => {
  let state: RoomServiceState = initial();
  const run = (command: unknown, now = 0) => {
    const result = applyMiraAttendee(
      state,
      host,
      command,
      true,
      () => roomService(state, host, command),
      now
    );
    state = result.state;
    return result;
  };
  run({ action: 'mira.invite' });
  state.chat = Array.from({ length: 31 }, (_, index) => ({
    type: 'chat.message',
    id: String(index),
    userId: host.userId,
    displayName: 'Participant',
    body: '@Mira question',
    createdAt: new Date().toISOString(),
  }));
  const reserve = (index: number, now = 0) =>
    run(
      { action: 'ai.reserve', attendee: true, messageId: String(index) },
      now
    );
  const finish = (index: number) =>
    run({ action: 'ai.finish', messageId: String(index), costUsd: 0 });
  expect(reserve(0).status).toBeUndefined();
  expect(reserve(1).status).toBe(429);
  const request = state.aiRequests?.['0'];
  expect(request?.miraAttendeeRevision).toBeDefined();
  expect(
    miraAttendeeRequestCurrent({ ...state, ended: true }, request!, 0)
  ).toBe(false);
  run({ action: 'mira.remove' });
  run({ action: 'mira.invite' });
  expect(
    run({ action: 'ai.finish', messageId: '0', body: 'Late answer' }).status
  ).toBe(409);
  finish(0);
  expect(reserve(0).status).toBe(409);
  for (let index = 1; index < 30; index++) {
    if (index === 4) expect(reserve(index).status).toBe(429);
    expect(
      reserve(index, Math.floor(index / 4) * 60_000).status
    ).toBeUndefined();
    finish(index);
  }
  expect(reserve(30, 600_000).body).toMatchObject({
    code: 'MIRA_ATTENDEE_BUDGET',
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
