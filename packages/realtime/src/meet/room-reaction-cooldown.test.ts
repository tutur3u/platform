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
});
