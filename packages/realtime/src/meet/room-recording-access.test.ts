import { describe, expect, it } from 'vitest';
import { meetRealtimeTokenPayloadSchema } from './primitives';
import { createMeetRoomSnapshot } from './room';
import { admitOrHold, decideRoomAdmission } from './room-admission';
import { applyMeetRoomCommand } from './room-commands';
import { type RoomServiceState, roomService } from './room-service';

const now = '2026-12-04T00:00:00.000Z';
const base = {
  exp: 2_000_000_000,
  limits: {},
  meetingId: '7f2a528e-3bff-40ee-bfda-5b944ad03ed8',
  mode: 'call',
  roomId: 'room',
  wsId: '22222222-2222-4222-8222-222222222222',
};
const host = meetRealtimeTokenPayloadSchema.parse({
  ...base,
  admission: 'open',
  role: 'host',
  scopes: [],
  userId: '11111111-1111-4111-8111-111111111111',
  accountId: '11111111-1111-4111-8111-111111111111',
});
const member = meetRealtimeTokenPayloadSchema.parse({
  ...base,
  admission: 'open',
  role: 'speaker',
  scopes: [],
  userId: '33333333-3333-4333-8333-333333333333',
  accountId: '33333333-3333-4333-8333-333333333333',
});
const lobbyMember = meetRealtimeTokenPayloadSchema.parse({
  ...member,
  admission: 'lobby',
});
// The server's room-state token for a signed-in workspace MEMBER.
const memberService = meetRealtimeTokenPayloadSchema.parse({
  ...member,
  scopes: ['meet:server', 'meet:workspace-member'],
});
const sessionId = '44444444-4444-4444-8444-444444444444';

function live(): RoomServiceState {
  let state = admitOrHold(createMeetRoomSnapshot(), host, now).state;
  state = admitOrHold(state, member, now).state;
  return withRecording(state);
}

function withRecording(state: RoomServiceState): RoomServiceState {
  return {
    ...state,
    settings: { shareNotes: false, ...state.settings, shareRecordings: true },
    recordings: [
      {
        sessionId,
        ownerAccountId: host.accountId!,
        ownerDeviceId: host.userId,
        startedAt: now,
        status: 'ready',
        path: 'private-storage-path',
        storageWsId: base.wsId,
      },
    ],
  };
}

const end = (state: RoomServiceState): RoomServiceState => ({
  ...state,
  presence: {},
  ended: true,
});
const list = (state: RoomServiceState) =>
  roomService(state, memberService, { action: 'recording.list' });
const read = (state: RoomServiceState) =>
  roomService(state, memberService, { action: 'recording.read', sessionId });

function remove(state: RoomServiceState) {
  return applyMeetRoomCommand(state, {
    token: host,
    now,
    message: { type: 'participant.remove', userId: member.userId },
  }).state as RoomServiceState;
}

describe('shared recordings for workspace members', () => {
  it('serves a member who stayed until the end', () => {
    const ended = end(live());
    expect(list(ended).status).toBeUndefined();
    expect(read(ended).body).toMatchObject({ path: 'private-storage-path' });
  });

  it('refuses a member the host removed before ending the room', () => {
    const ended = end(remove(live()));
    expect(list(ended).status).toBe(403);
    expect(read(ended).status).toBe(403);
  });

  it('refuses a member the host denied in the lobby', () => {
    const waiting = admitOrHold(
      withRecording(admitOrHold(createMeetRoomSnapshot(), host, now).state),
      lobbyMember,
      now
    ).state;
    const denied = decideRoomAdmission(
      waiting,
      { type: 'admission.decide', userId: member.userId, admit: false },
      host,
      now
    ).state as RoomServiceState;
    expect(list(end(denied)).status).toBe(403);
    expect(read(end(denied)).status).toBe(403);
  });

  it('serves a removed member again once the host re-admits them', () => {
    const removed = remove(live());
    const waiting = admitOrHold(removed, lobbyMember, now).state;
    expect(waiting.waiting[member.userId]).toBeDefined();
    const readmitted = decideRoomAdmission(
      waiting,
      { type: 'admission.decide', userId: member.userId, admit: true },
      host,
      now
    ).state as RoomServiceState;
    expect(list(end(readmitted)).status).toBeUndefined();
    expect(read(end(readmitted)).status).toBeUndefined();
  });

  it('serves a member through membership alone, without an approval', () => {
    const memberOnly = { ...end(live()), approved: {} };
    expect(list(memberOnly).status).toBeUndefined();
    expect(read(memberOnly).status).toBeUndefined();
  });

  it('fails closed once the room stops recording new blocks', () => {
    const full = {
      ...end(live()),
      approved: {},
      deniedAutoAdmission: Array.from(
        { length: 256 },
        (_, i) => `blocked-${i}`
      ),
    };
    expect(list(full).status).toBe(403);
    expect(read(full).status).toBe(403);
  });
});
