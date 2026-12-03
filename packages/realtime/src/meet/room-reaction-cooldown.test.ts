import { describe, expect, it } from 'vitest';
import type { MeetRealtimeClientMessage } from './messages';
import { getMeetRealtimeScopesForRole } from './permissions';
import { meetRealtimeTokenPayloadSchema } from './primitives';
import {
  admitOrHold,
  applyMeetRoomCommand,
  createMeetRoomSnapshot,
  releaseParticipant,
} from './room';

const hostId = '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691';
const guestId = '4b320da6-6c8a-43fe-b1bf-09fbe77303f9';
const at = (ms: number) =>
  new Date(Date.UTC(2026, 8, 7, 14) + ms).toISOString();
const token = (role: 'host' | 'speaker') =>
  meetRealtimeTokenPayloadSchema.parse({
    role,
    admission: role === 'host' ? 'open' : 'lobby',
    userId: role === 'host' ? hostId : guestId,
    displayName: role,
    avatarUrl: 'https://example.com/avatar.png',
    roomId: 'test',
    meetingId: '5e5217de-9bb3-4e20-8d99-526ad3e7e34f',
    wsId: '0f1a64f7-780f-4d30-9d72-5530f204e95c',
    exp: 2_000_000_000,
    limits: {},
    scopes: getMeetRealtimeScopesForRole(role),
  });
const host = token('host');
const guest = token('speaker');
type State = ReturnType<typeof createMeetRoomSnapshot>;
const run = (
  state: State,
  message: MeetRealtimeClientMessage,
  as = host,
  now = at(0)
) =>
  applyMeetRoomCommand(state, { message, token: as, now, notesEligible: true });
const clap = { type: 'reaction.send', reaction: 'clap' } as const;
const unicorn = { type: 'reaction.emoji.send', emoji: '\u{1F984}' } as const;

function admitted() {
  const hosting = admitOrHold(createMeetRoomSnapshot(), host, at(0)).state;
  const waiting = admitOrHold(hosting, guest, at(0)).state;
  return run(waiting, {
    type: 'admission.decide',
    userId: guestId,
    admit: true,
  }).state;
}

describe('reaction limit across leaving and rejoining', () => {
  it('keeps the one-second limit when a person leaves and rejoins inside it', () => {
    for (const reaction of [clap, unicorn]) {
      const reacted = run(admitted(), reaction, guest, at(100));
      expect(reacted.broadcast).toHaveLength(1);
      const left = releaseParticipant(reacted.state, guestId, 'test', at(200));
      const back = admitOrHold(left.state, guest, at(300)).state;
      expect(back.presence[guestId]).toBeTruthy();
      // Built-in and custom reactions share the limit.
      expect(run(back, clap, guest, at(600)).broadcast).toEqual([]);
      expect(run(back, unicorn, guest, at(1099)).broadcast).toEqual([]);
      expect(run(back, unicorn, guest, at(1100)).broadcast).toHaveLength(1);
    }
  });

  it('drops a spent limit when its owner leaves, and others’ spent limits once they are gone', () => {
    const both = run(admitted(), clap, host, at(0)).state;
    const reacted = run(both, clap, guest, at(100)).state;
    // The guest leaves inside their window: the limit stays.
    const guestLeft = releaseParticipant(reacted, guestId, 'test', at(500));
    expect(guestLeft.state.lastReactionAt).toEqual({
      [hostId]: Date.parse(at(0)),
      [guestId]: Date.parse(at(100)),
    });
    // The host leaves after both windows: nothing is kept for absent people.
    const hostLeft = releaseParticipant(
      guestLeft.state,
      hostId,
      'test',
      at(2000)
    );
    expect(hostLeft.state.lastReactionAt).toEqual({});
  });

  const accountId = '7d7c8a52-0b52-4b8f-9d0e-3f7b4c1f2a10';
  const device = (userId: string, extra: Record<string, unknown> = {}) =>
    meetRealtimeTokenPayloadSchema.parse({
      ...guest,
      userId,
      accountId,
      admission: 'open',
      ...extra,
    });
  const phone = device('1f0e7b1c-55a4-4c55-9a4e-0c1f6c8e9b01');
  const laptop = device('2a6d3c9e-7b1f-4e2a-8c5d-9f0a1b2c3d02');

  it('shares one limit between two devices of the same account', () => {
    let state = admitOrHold(createMeetRoomSnapshot(), host, at(0)).state;
    state = admitOrHold(state, phone, at(0)).state;
    state = admitOrHold(state, laptop, at(0)).state;
    expect(state.presence[phone.userId]).toBeTruthy();
    expect(state.presence[laptop.userId]).toBeTruthy();
    const first = run(state, clap, phone, at(100));
    expect(first.broadcast).toHaveLength(1);
    expect(run(first.state, unicorn, laptop, at(500)).broadcast).toEqual([]);
    expect(run(first.state, clap, laptop, at(1100)).broadcast).toHaveLength(1);
  });

  it('keeps the limit when the account rejoins under a new device id', () => {
    let state = admitOrHold(createMeetRoomSnapshot(), host, at(0)).state;
    state = admitOrHold(state, phone, at(0)).state;
    const reacted = run(state, unicorn, phone, at(100)).state;
    const left = releaseParticipant(reacted, phone.userId, 'test', at(200));
    const fresh = device('3b7e4d0f-8c2a-4f3b-9d6e-0a1b2c3d4e03');
    const back = admitOrHold(left.state, fresh, at(300)).state;
    expect(back.presence[fresh.userId]).toBeTruthy();
    expect(run(back, clap, fresh, at(600)).broadcast).toEqual([]);
    expect(run(back, clap, fresh, at(1100)).broadcast).toHaveLength(1);
  });

  it('shares one limit between two devices of the same guest session', () => {
    const otherGuest = meetRealtimeTokenPayloadSchema.parse({
      ...guest,
      userId: '4c8f5e1a-9d3b-4a4c-8e7f-1b2c3d4e5f04',
      guest: true,
      accountId,
      admission: 'open',
    });
    const anotherGuest = meetRealtimeTokenPayloadSchema.parse({
      ...otherGuest,
      userId: '5d9a6f2b-0e4c-4b5d-9f8a-2c3d4e5f6a05',
    });
    let state = admitOrHold(createMeetRoomSnapshot(), host, at(0)).state;
    state = admitOrHold(state, otherGuest, at(0)).state;
    state = admitOrHold(state, anotherGuest, at(0)).state;
    for (const id of [otherGuest.userId, anotherGuest.userId])
      state = run(state, {
        type: 'admission.decide',
        userId: id,
        admit: true,
      }).state;
    expect(state.presence[otherGuest.userId]).toBeTruthy();
    const first = run(state, clap, otherGuest, at(100));
    expect(first.broadcast).toHaveLength(1);
    expect(first.state.presence[anotherGuest.userId]).toBeTruthy();
    expect(run(first.state, unicorn, anotherGuest, at(200)).broadcast).toEqual(
      []
    );
    expect(
      run(first.state, clap, anotherGuest, at(1100)).broadcast
    ).toHaveLength(1);
  });

  it('charges only the signed session, never an account named by the client', () => {
    const guestA = meetRealtimeTokenPayloadSchema.parse({
      ...guest,
      guest: true,
      accountId,
      admission: 'open',
    });
    const guestB = meetRealtimeTokenPayloadSchema.parse({
      ...guestA,
      userId: '6e0b7a3c-1f5d-4c6e-8a9b-3d4e5f6a7b06',
      accountId: '8f1c2d3e-4a5b-4c6d-9e7f-0a1b2c3d4e07',
    });
    let state = admitOrHold(createMeetRoomSnapshot(), host, at(0)).state;
    for (const person of [guestA, guestB]) {
      state = admitOrHold(state, person, at(0)).state;
      state = run(state, {
        type: 'admission.decide',
        userId: person.userId,
        admit: true,
      }).state;
    }
    // A client may add fields to its message; only the signed token counts.
    const spoofed = {
      ...unicorn,
      accountId: guestB.accountId,
      userId: guestB.userId,
      deviceId: guestB.userId,
    } as unknown as MeetRealtimeClientMessage;
    const first = run(state, spoofed, guestA, at(100));
    expect(first.broadcast).toHaveLength(1);
    expect(Object.keys(first.state.lastReactionAt ?? {})).toEqual([accountId]);
    // Guest B's own limit is untouched, and A's cannot be reset by naming B.
    expect(run(first.state, clap, guestB, at(200)).broadcast).toHaveLength(1);
    expect(run(first.state, spoofed, guestA, at(300)).broadcast).toEqual([]);
  });
});
