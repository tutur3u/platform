import type { MeetRealtimePresence } from '@tuturuuu/realtime/meet';
import { INITIAL_CALL_STATE, reduceCallState } from './call-state';
import { describe, expect, it } from 'vitest';
import {
  foldSearchText,
  groupParticipants,
  participantGroupOf,
} from './participant-groups';

const person = (
  userId: string,
  displayName: string,
  patch: Partial<MeetRealtimePresence> = {}
) =>
  ({
    userId,
    displayName,
    role: 'speaker',
    joinedAt: '',
    lastSeenAt: '',
    media: { audioEnabled: false, videoEnabled: false, screenEnabled: false },
    ...patch,
  }) as MeetRealtimePresence;

describe('participant groups', () => {
  const host = person('h', 'Thanh', { role: 'host' });
  const cohost = person('c', 'Lan', { canManageParticipants: true });
  const minh = person('m', 'Minh');
  const an = person('a', 'Ân Lê');
  const viewer = person('v', 'Nguyễn Hà', { role: 'viewer' });

  it('groups hosts and co-hosts, speakers and attendees in a fixed order', () => {
    expect(participantGroupOf(host)).toBe('hosts');
    expect(participantGroupOf(cohost)).toBe('hosts');
    expect(participantGroupOf(minh)).toBe('speakers');
    expect(participantGroupOf(viewer)).toBe('attendees');
    // A room-admin grant moves a speaker or viewer into Admins, and a
    // revocation moves them back.
    expect(participantGroupOf({ ...minh, roomAdmin: true })).toBe('hosts');
    expect(participantGroupOf({ ...viewer, roomAdmin: true })).toBe('hosts');
    expect(participantGroupOf({ ...viewer, roomAdmin: false })).toBe(
      'attendees'
    );
    const groups = groupParticipants({
      participants: [viewer, minh, cohost, an, host],
    });
    expect(groups.map((g) => g.key)).toEqual([
      'hosts',
      'speakers',
      'attendees',
    ]);
    expect(groups[0]?.people.map((p) => p.userId)).toEqual(['h', 'c']);
  });

  it('drops empty groups and orders raised hands, then self, then by name', () => {
    const groups = groupParticipants({
      participants: [minh, an, person('z', 'Zed'), person('b', 'Bao')],
      raisedHandUserIds: ['z', 'm'],
      selfUserId: 'b',
    });
    expect(groups.map((g) => g.key)).toEqual(['speakers']);
    expect(groups[0]?.people.map((p) => p.userId)).toEqual([
      'z',
      'm',
      'b',
      'a',
    ]);
  });

  it('searches without case or Vietnamese diacritics', () => {
    expect(foldSearchText('  Nguyễn Đức ')).toBe('nguyen duc');
    const search = (query: string) =>
      groupParticipants({ participants: [host, minh, an, viewer], query })
        .flatMap((g) => g.people)
        .map((p) => p.userId);
    expect(search('nguyen')).toEqual(['v']);
    expect(search('AN')).toEqual(['h', 'a']);
    expect(search('')).toHaveLength(4);
    expect(search('nobody')).toEqual([]);
  });
});

it('updates the roster and the local admin role from presence on every device', () => {
  const roomId = 'room';
  const attendeeId = 'self';
  const person: MeetRealtimePresence = {
    userId: attendeeId,
    accountId: 'external-account',
    displayName: 'Attendee',
    role: 'speaker',
    participantKind: 'guest',
    joinedAt: '',
    lastSeenAt: '',
    media: { audioEnabled: false, videoEnabled: false, screenEnabled: false },
  };
  const promoted = reduceCallState(
    {
      ...INITIAL_CALL_STATE,
      admission: 'admitted',
      selfUserId: attendeeId,
      roomId,
    },
    {
      type: 'presence',
      roomId,
      seq: 1,
      presence: [{ ...person, roomAdmin: true }],
    }
  );
  expect(promoted.classRole).toBe('cohost');
  expect(participantGroupOf(promoted.participants[attendeeId]!)).toBe('hosts');
  const demoted = reduceCallState(promoted, {
    type: 'presence.delta',
    roomId,
    seq: 2,
    upserted: [person],
    removed: [],
  });
  expect(demoted.classRole).toBe('participant');
  expect(participantGroupOf(demoted.participants[attendeeId]!)).toBe(
    'speakers'
  );
});
