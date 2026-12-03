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
// A second device signed in to the same member account.
const memberTablet = meetRealtimeTokenPayloadSchema.parse({
  ...member,
  userId: '55555555-5555-4555-8555-555555555555',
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

const decide = (state: RoomServiceState, userId: string, admit: boolean) =>
  decideRoomAdmission(
    state,
    { type: 'admission.decide', userId, admit },
    host,
    now
  ).state as RoomServiceState;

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

  it('holds an open-token rejoin of a removed member for the host', () => {
    const rejoined = admitOrHold(remove(live()), member, now).state;
    expect(rejoined.waiting[member.userId]).toBeDefined();
    expect(rejoined.presence[member.userId]).toBeUndefined();
    expect(rejoined.approved?.[member.accountId!]).toBeUndefined();
    expect(list(rejoined).status).toBe(403);
    expect(read(end(rejoined)).status).toBe(403);
    const readmitted = decide(rejoined, member.userId, true);
    expect(read(end(readmitted)).status).toBeUndefined();
  });

  it('removes every device of a removed member account', () => {
    const twoDevices = admitOrHold(live(), memberTablet, now).state;
    expect(twoDevices.presence[memberTablet.userId]).toBeDefined();
    const removed = remove(twoDevices);
    expect(removed.presence[memberTablet.userId]).toBeUndefined();
    expect(list(removed).status).toBe(403);
    expect(read(end(removed)).status).toBe(403);
  });

  it('revokes an approved device when another device is denied', () => {
    let state = withRecording(
      admitOrHold(createMeetRoomSnapshot(), host, now).state
    );
    state = admitOrHold(state, lobbyMember, now).state;
    state = admitOrHold(
      state,
      { ...memberTablet, admission: 'lobby' },
      now
    ).state;
    state = decide(state, member.userId, true);
    expect(state.presence[member.userId]).toBeDefined();
    const denied = decide(state, memberTablet.userId, false);
    expect(denied.presence[member.userId]).toBeUndefined();
    expect(denied.approved?.[member.accountId!]).toBeUndefined();
    expect(list(denied).status).toBe(403);
    expect(read(end(denied)).status).toBe(403);
  });

  it('sends managers the final approved list after a denial', () => {
    let state = withRecording(
      admitOrHold(createMeetRoomSnapshot(), host, now).state
    );
    state = admitOrHold(state, lobbyMember, now).state;
    state = admitOrHold(
      state,
      { ...memberTablet, admission: 'lobby' },
      now
    ).state;
    state = decide(state, member.userId, true);
    const denied = decideRoomAdmission(
      state,
      { type: 'admission.decide', userId: memberTablet.userId, admit: false },
      host,
      now
    );
    const approvedFrame = denied.toManagers.find(
      (frame) => frame.type === 'admission.approved'
    );
    expect(approvedFrame).toEqual({
      type: 'admission.approved',
      participants: [],
    });
  });

  it('counts every lobby device a bulk denial turns away', () => {
    let state = withRecording(
      admitOrHold(createMeetRoomSnapshot(), host, now).state
    );
    state = admitOrHold(state, lobbyMember, now).state;
    state = admitOrHold(
      state,
      { ...memberTablet, admission: 'lobby' },
      now
    ).state;
    const result = decideRoomAdmission(
      state,
      { type: 'admission.decideAll', admit: false, requestId: 'r1' },
      host,
      now
    );
    expect(result.reply).toContainEqual({
      type: 'admission.bulkResult',
      requestId: 'r1',
      admitted: 0,
      denied: 2,
      remaining: 0,
    });
    expect(
      result.toManagers.some((frame) => frame.type === 'admission.approved')
    ).toBe(true);
  });
});
