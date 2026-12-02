import { describe, expect, it } from 'vitest';
import type { MeetRealtimeClientMessage } from './messages';
import { getMeetRealtimeScopesForRole } from './permissions';
import { meetRealtimeTokenPayloadSchema } from './primitives';
import {
  admitOrHold,
  applyMeetRoomCommand,
  createMeetRoomSnapshot,
  type MeetRoomSnapshot,
} from './room';

const now = '2026-12-02T09:00:00.000Z';
const id = (n: number) =>
  `3c8e1f2a-6b7d-4e9f-a1b2-${String(n).padStart(12, '0')}`;
const token = (n: number, overrides: Record<string, unknown> = {}) => {
  const role = n === 1 ? 'host' : 'speaker';
  return meetRealtimeTokenPayloadSchema.parse({
    role,
    admission: role === 'host' ? 'open' : 'lobby',
    userId: id(n),
    accountId: id(n),
    displayName: `person ${n}`,
    roomId: 'venue',
    meetingId: '5e5217de-9bb3-4e20-8d99-526ad3e7e34f',
    wsId: '0f1a64f7-780f-4d30-9d72-5530f204e95c',
    exp: 2_000_000_000,
    limits: { maxRoomDurationSeconds: 8 * 60 * 60 },
    scopes: getMeetRealtimeScopesForRole(role),
    ...overrides,
  });
};
const host = token(1, { eventHost: true });
const unverified = token(2, { guest: true });
const run = (state: MeetRoomSnapshot, message: MeetRealtimeClientMessage) =>
  applyMeetRoomCommand(state, {
    message,
    token: host,
    now,
    notesEligible: true,
  });
const admitEveryone = {
  type: 'room.settings.update',
  settings: { allowAnonymousGuests: true, skipLobby: true },
} satisfies MeetRealtimeClientMessage;
const hosted = () => admitOrHold(createMeetRoomSnapshot(), host, now).state;

describe('a guest without any passed check', () => {
  it('waits, flagged unverified, even while the room admits everyone', () => {
    const room = run(hosted(), admitEveryone).state;
    const joined = admitOrHold(room, unverified, now);
    expect(joined.state.presence[unverified.userId]).toBeUndefined();
    expect(joined.state.waiting[unverified.userId]).toMatchObject({
      guest: true,
      unverified: true,
    });
    expect(joined.state.waiting[unverified.userId]?.verified).toBeUndefined();
    // Turning automatic admission on again never seats it either.
    const toggled = run(
      run(joined.state, {
        type: 'room.settings.update',
        settings: { skipLobby: false },
      }).state,
      admitEveryone
    ).state;
    expect(toggled.presence[unverified.userId]).toBeUndefined();
    expect(toggled.waiting[unverified.userId]).toBeDefined();
  });

  it('is skipped by Admit all in an ordinary room, which seats verified guests and members', () => {
    const room = run(hosted(), {
      type: 'room.settings.update',
      settings: { allowAnonymousGuests: true },
    }).state;
    const checked = token(3, { guest: true, guestTurnstileVerified: true });
    const member = token(4);
    let state = room;
    for (const person of [unverified, checked, member])
      state = admitOrHold(state, person, now).state;
    expect(Object.keys(state.waiting)).toHaveLength(3);

    const bulk = run(state, { type: 'admission.decideAll', admit: true });
    expect(bulk.state.presence[checked.userId]).toBeDefined();
    expect(bulk.state.presence[member.userId]).toBeDefined();
    expect(bulk.state.presence[unverified.userId]).toBeUndefined();
    expect(bulk.state.waiting[unverified.userId]).toMatchObject({
      unverified: true,
    });
    expect(bulk.disconnect).not.toContain(unverified.userId);
    expect(bulk.reply).toContainEqual(
      expect.objectContaining({
        type: 'admission.bulkResult',
        admitted: 2,
        remaining: 1,
      })
    );

    const decided = run(bulk.state, {
      type: 'admission.decide',
      userId: unverified.userId,
      admit: true,
    });
    expect(decided.state.presence[unverified.userId]).toBeDefined();
    expect(decided.state.waiting[unverified.userId]).toBeUndefined();
  });

  it('still leaves with Deny all in an ordinary room', () => {
    let state = hosted();
    state = admitOrHold(state, unverified, now).state;
    const denied = run(state, { type: 'admission.decideAll', admit: false });
    expect(denied.state.waiting[unverified.userId]).toBeUndefined();
    expect(denied.disconnect).toContain(unverified.userId);
  });

  describe('in an event room', () => {
    const eventRoom = () => {
      const room = run(hosted(), {
        type: 'room.settings.update',
        settings: { eventMode: true },
      }).state;
      return run(room, admitEveryone).state;
    };

    it('waits for the host instead of being turned away', () => {
      const joined = admitOrHold(eventRoom(), unverified, now);
      expect(joined.disconnect).not.toContain(unverified.userId);
      expect(joined.state.waiting[unverified.userId]).toMatchObject({
        unverified: true,
      });
      expect(joined.toManagers.length).toBeGreaterThan(0);
    });

    it('is skipped by bulk event admission and seated by an individual decision', () => {
      const room = eventRoom();
      const event = room.settings?.eventModeExpiresAt;
      const proven = token(3, { guest: true, guestEventProof: event });
      let state = admitOrHold(room, unverified, now).state;
      state = admitOrHold(state, proven, now).state;
      const bulk = run(state, {
        type: 'admission.decideAll',
        admit: true,
        confirmedEventExpiresAt: event,
      });
      expect(bulk.state.presence[proven.userId]).toBeDefined();
      expect(bulk.state.presence[unverified.userId]).toBeUndefined();
      expect(bulk.state.waiting[unverified.userId]).toBeDefined();
      expect(bulk.disconnect).not.toContain(unverified.userId);
      expect(bulk.reply).toContainEqual(
        expect.objectContaining({
          type: 'admission.bulkResult',
          admitted: 1,
          remaining: 1,
        })
      );

      const decided = run(bulk.state, {
        type: 'admission.decide',
        userId: unverified.userId,
        admit: true,
      });
      expect(decided.state.presence[unverified.userId]).toBeDefined();
      expect(decided.state.waiting[unverified.userId]).toBeUndefined();
      // The individual approval survives a reconnect during the event.
      const rejoined = admitOrHold(decided.state, unverified, now);
      expect(rejoined.state.presence[unverified.userId]).toBeDefined();
      expect(rejoined.state.waiting[unverified.userId]).toBeUndefined();
    });
  });
});
