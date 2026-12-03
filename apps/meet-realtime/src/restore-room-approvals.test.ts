import assert from 'node:assert/strict';
import { test } from 'bun:test';
import {
  createMeetRoomSnapshot,
  meetRealtimeTokenPayloadSchema,
} from '../../../packages/realtime/src/meet';
import { admitOrHold } from '../../../packages/realtime/src/meet/room-admission';
import { roomService } from '../../../packages/realtime/src/meet/room-service';
import { restoreRoomSnapshot } from './restore-room-snapshot';
import type { RoomServiceState } from './room-service';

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
  scopes: ['meet:server', 'meet:workspace-member'],
  userId: '33333333-3333-4333-8333-333333333333',
  accountId: '33333333-3333-4333-8333-333333333333',
});
const sessionId = '44444444-4444-4444-8444-444444444444';

// Stored before approvals and denials carried times: the member was removed,
// yet the snapshot still holds the member's earlier approval.
function legacySnapshot(ended: boolean): RoomServiceState {
  const room = admitOrHold(createMeetRoomSnapshot(), host, now).state;
  return {
    ...room,
    ended,
    settings: { shareNotes: false, ...room.settings, shareRecordings: true },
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
    deniedAutoAdmission: [member.accountId!],
    approved: {
      [member.accountId!]: { userId: member.accountId!, displayName: 'Member' },
    },
  } as RoomServiceState;
}

for (const ended of [false, true]) {
  test(`reloading a ${ended ? 'ended' : 'live'} room drops an approval its removal overrides`, () => {
    const restored = restoreRoomSnapshot(legacySnapshot(ended), [], () => null);
    assert.equal(restored.migrated, true);
    assert.equal(restored.snapshot.approved?.[member.accountId!], undefined);
    const read = roomService(restored.snapshot, member, {
      action: 'recording.read',
      sessionId,
    });
    assert.equal(read.status, 403);
    if (!ended) {
      const joined = admitOrHold(restored.snapshot, member, now).state;
      assert.equal(joined.presence[member.userId], undefined);
      assert.ok(joined.waiting[member.userId]);
    }
  });
}
