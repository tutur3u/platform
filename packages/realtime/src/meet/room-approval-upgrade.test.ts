import { describe, expect, it } from 'vitest';
import { meetRealtimeTokenPayloadSchema } from './primitives';
import { createMeetRoomSnapshot } from './room';
import { admitOrHold, decideRoomAdmission } from './room-admission';
import {
  approvalGrantsAccess,
  dropRevokedApprovals,
} from './room-admission-policy';
import { applyMeetRoomCommand } from './room-commands';
import { type RoomServiceState, roomService } from './room-service';

const t0 = '2026-12-04T00:00:00.000Z';
const t1 = '2026-12-04T00:05:00.000Z';
const t2 = '2026-12-04T00:10:00.000Z';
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
const memberService = meetRealtimeTokenPayloadSchema.parse({
  ...member,
  scopes: ['meet:server', 'meet:workspace-member'],
});
const accountId = member.accountId!;
const sessionId = '44444444-4444-4444-8444-444444444444';

function withRecording(state: RoomServiceState): RoomServiceState {
  return {
    ...state,
    settings: { shareNotes: false, ...state.settings, shareRecordings: true },
    recordings: [
      {
        sessionId,
        ownerAccountId: host.accountId!,
        ownerDeviceId: host.userId,
        startedAt: t0,
        status: 'ready',
        path: 'private-storage-path',
        storageWsId: base.wsId,
      },
    ],
  };
}

function live(): RoomServiceState {
  const state = admitOrHold(createMeetRoomSnapshot(), host, t0).state;
  return withRecording(admitOrHold(state, member, t0).state);
}

const end = (state: RoomServiceState): RoomServiceState => ({
  ...state,
  presence: {},
  ended: true,
});
const reload = (state: RoomServiceState) =>
  dropRevokedApprovals(JSON.parse(JSON.stringify(state)) as RoomServiceState);
const list = (state: RoomServiceState) =>
  roomService(state, memberService, { action: 'recording.list' }).status;
const read = (state: RoomServiceState) =>
  roomService(state, memberService, { action: 'recording.read', sessionId })
    .status;
const join = (state: RoomServiceState) => admitOrHold(state, member, t2).state;

function remove(state: RoomServiceState, now: string) {
  return applyMeetRoomCommand(state, {
    token: host,
    now,
    message: { type: 'participant.remove', userId: member.userId },
  }).state as RoomServiceState;
}

/**
 * A snapshot stored before admissions and denials carried times: the member
 * was removed, yet the room still remembers the member's earlier approval.
 */
function legacyRemoved(): RoomServiceState {
  const removed = remove(live(), t1);
  const { admittedAt: _admittedAt, ...approval } = live().approved![accountId]!;
  const { deniedAt: _deniedAt, ...rest } = removed;
  return { ...rest, approved: { ...removed.approved, [accountId]: approval } };
}

function expectRefused(state: RoomServiceState) {
  expect(approvalGrantsAccess(state, accountId)).toBe(false);
  expect(list(state)).toBe(403);
  expect(read(state)).toBe(403);
  expect(read(end(state))).toBe(403);
  const joined = join(state);
  expect(joined.presence[member.userId]).toBeUndefined();
  expect(joined.waiting[member.userId]).toBeDefined();
}

describe('approvals stored before a removal or denial', () => {
  it('records when an account was admitted and when it was removed', () => {
    const removed = remove(live(), t1);
    expect(live().approved?.[accountId]?.admittedAt).toBe(Date.parse(t0));
    expect(removed.deniedAt?.[accountId]).toBe(Date.parse(t1));
  });

  it('refuses a pre-upgrade approval kept beside the removal', () => {
    const legacy = legacyRemoved();
    expect(legacy.approved?.[accountId]).toBeDefined();
    expectRefused(legacy);
    const reloaded = reload(legacy);
    expect(reloaded.approved?.[accountId]).toBeUndefined();
    expectRefused(reloaded);
    const ended = end(reloaded);
    expect(list(ended)).toBe(403);
    expect(read(ended)).toBe(403);
    expect(join(ended).presence[member.userId]).toBeUndefined();
  });

  it('refuses a stamped approval older than a timed removal', () => {
    const removed = remove(live(), t1);
    const stale = {
      ...removed,
      approved: {
        ...removed.approved,
        [accountId]: live().approved![accountId]!,
      },
    };
    expect(approvalGrantsAccess(stale, accountId)).toBe(false);
    expectRefused(stale);
    expect(reload(stale).approved?.[accountId]).toBeUndefined();
  });

  it('refuses a stamped approval when the denial has no time', () => {
    const { deniedAt: _deniedAt, ...untimed } = remove(live(), t1);
    const state = {
      ...untimed,
      approved: {
        [accountId]: {
          userId: accountId,
          displayName: 'M',
          admittedAt: Date.parse(t2),
        },
      },
    };
    expect(approvalGrantsAccess(state, accountId)).toBe(false);
  });

  it('keeps serving an explicit re-admission after the removal', () => {
    const waiting = join(legacyRemoved());
    const readmitted = decideRoomAdmission(
      waiting,
      { type: 'admission.decide', userId: member.userId, admit: true },
      host,
      t2
    ).state as RoomServiceState;
    expect(readmitted.approved?.[accountId]?.admittedAt).toBe(Date.parse(t2));
    expect(readmitted.deniedAt?.[accountId]).toBe(Date.parse(t2));
    const reloaded = reload(readmitted);
    expect(reloaded.approved?.[accountId]).toBeDefined();
    expect(list(end(reloaded))).toBeUndefined();
    expect(read(end(reloaded))).toBeUndefined();
    const left = {
      ...reloaded,
      presence: { [host.userId]: reloaded.presence[host.userId]! },
    };
    expect(join(left).presence[member.userId]).toBeDefined();
  });

  it('serves an admission timed after a timed removal', () => {
    const removed = remove(live(), t1);
    const readmitted = decideRoomAdmission(
      join(removed),
      { type: 'admission.decide', userId: member.userId, admit: true },
      host,
      t2
    ).state as RoomServiceState;
    expect(readmitted.deniedAt?.[accountId]).toBe(Date.parse(t1));
    expect(read(end(reload(readmitted)))).toBeUndefined();
  });

  it('trusts only timed approvals once the block list is full', () => {
    const room = end(live());
    const full = {
      ...room,
      deniedAutoAdmission: Array.from(
        { length: 256 },
        (_, i) => `blocked-${i}`
      ),
    };
    expect(read(full)).toBeUndefined();
    const { admittedAt: _admittedAt, ...untimed } = room.approved![accountId]!;
    const legacy = { ...full, approved: { [accountId]: untimed } };
    expect(read(legacy)).toBe(403);
    expect(reload(legacy).approved?.[accountId]).toBeUndefined();
  });

  it('refuses and unseats a denied device a pre-upgrade snapshot kept seated', () => {
    const room = live();
    const { admittedAt: _admittedAt, ...approval } = room.approved![accountId]!;
    const legacy: RoomServiceState = {
      ...room,
      deniedAutoAdmission: [accountId],
      approved: { ...room.approved, [accountId]: approval },
    };
    expect(legacy.presence[member.userId]).toBeDefined();
    expect(list(legacy)).toBe(403);
    expect(read(legacy)).toBe(403);
    const reloaded = reload(legacy);
    expect(reloaded.presence[member.userId]).toBeUndefined();
    expect(reloaded.presence[host.userId]).toBeDefined();
    expect(reloaded.approved?.[accountId]).toBeUndefined();
    expectRefused(reloaded);
  });

  it('keeps an approval for an account nobody removed', () => {
    const state = end(live());
    expect(reload(state).approved?.[accountId]).toBeDefined();
    expect(read(state)).toBeUndefined();
  });
});
