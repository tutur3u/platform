import type {
  MeetApprovedParticipant,
  MeetRealtimePresence,
  MeetRealtimeWaitingParticipant,
} from '@tuturuuu/realtime/meet';
import { describe, expect, it } from 'vitest';
import {
  ATTENDEES_SEARCH_FROM,
  attendeesView,
  trustedAttendees,
} from './trusted-attendees';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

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

const approved = (
  userId: string,
  displayName: string
): MeetApprovedParticipant => ({ userId, displayName });

const waiting = (
  userId: string,
  displayName: string
): MeetRealtimeWaitingParticipant =>
  ({
    userId,
    displayName,
    requestedAt: '2026-03-10T12:00:00.000Z',
  }) as MeetRealtimeWaitingParticipant;

const rosterIds = (view: ReturnType<typeof attendeesView>): string[] =>
  view.groups.flatMap((group) => group.people.map((entry) => entry.userId));

describe('trusted attendees', () => {
  it('matches a present person by account and does not also list them as away', () => {
    const accountId = id(1);
    const callId = id(2);
    const lan = person(callId, 'Lan', { accountId });
    const trust = trustedAttendees([approved(accountId, 'Lan')], [lan]);

    expect(trust.isTrusted(lan)).toBe(true);
    expect(trust.entryFor(lan)?.userId).toBe(accountId);
    expect(trust.away).toEqual([]);
  });

  it('matches a guest by call id when the trusted entry has no account', () => {
    const callId = id(3);
    const guest = person(callId, 'Guest');
    const trust = trustedAttendees([approved(callId, 'Guest')], [guest]);

    expect(trust.isTrusted(guest)).toBe(true);
    expect(trust.entryFor(guest)?.userId).toBe(callId);
    expect(trust.away).toEqual([]);
  });

  it('lists a trusted account that is not in the call as away', () => {
    const away = approved(id(4), 'Minh');
    const trust = trustedAttendees([away], [person(id(5), 'Lan')]);

    expect(trust.isTrusted(person(id(5), 'Lan'))).toBe(false);
    expect(trust.away).toEqual([away]);
  });

  it('does not treat a call id as the account when presence omitted the account', () => {
    const accountId = id(6);
    const callId = id(7);
    const lan = person(callId, 'Lan');
    const entry = approved(accountId, 'Lan');
    const trust = trustedAttendees([entry], [lan]);

    expect(trust.isTrusted(lan)).toBe(false);
    expect(trust.away).toEqual([entry]);
  });
});

describe('attendees view', () => {
  const accountId = id(1);
  const callId = id(2);
  const lan = person(callId, 'Lan', { accountId });
  const minh = person(id(8), 'Minh');
  const an = person(id(9), 'Ân Lê');
  const ha = person(id(10), 'Hà');
  const bao = person(id(11), 'Bảo');
  const awayEntry = approved(id(12), 'Nguyễn');
  const waitingLan = waiting(id(13), 'Lan Que');
  const waitingMinh = waiting(id(14), 'Minh Que');

  const view = (patch: Partial<Parameters<typeof attendeesView>[0]> = {}) =>
    attendeesView({
      approved: [approved(accountId, 'Lan'), awayEntry],
      participants: [lan, minh, an, ha],
      waiting: [waitingLan],
      raisedHandUserIds: [],
      selfUserId: null,
      isHost: true,
      canManage: true,
      filter: 'all',
      search: '',
      ...patch,
    });

  it('keeps trust, filters and the away list on the host', () => {
    const host = view();
    expect(host.trust?.isTrusted(lan)).toBe(true);
    expect(host.filter).toBe('all');
    expect(host.away.map((entry) => entry.userId)).toEqual([awayEntry.userId]);
    expect(host.counts).toEqual({
      all: 5,
      in_call: 4,
      trusted: 2,
    });
    expect(rosterIds(host).sort()).toEqual(
      [lan.userId, minh.userId, an.userId, ha.userId].sort()
    );
    expect(host.miraMatches).toBe(true);
  });

  it('hides the trust list from everyone who is not the host', () => {
    const guest = view({
      isHost: false,
      filter: 'trusted',
      search: 'nobody',
    });

    expect(guest.trust).toBeNull();
    expect(guest.filter).toBe('all');
    expect(guest.counts).toBeUndefined();
    expect(guest.away).toEqual([]);
    expect(guest.searchable).toBe(true);
    expect(rosterIds(guest)).toEqual([]);
    expect(guest.waiting).toEqual([]);
    expect(guest.miraMatches).toBe(false);
  });

  it('ignores a search until the room is large enough to need one', () => {
    expect(ATTENDEES_SEARCH_FROM).toBe(5);
    const small = view({
      approved: [],
      participants: [lan, minh, an, ha],
      waiting: [],
      search: 'Lan',
    });

    expect(small.searchable).toBe(false);
    expect(small.query).toBe('');
    expect(rosterIds(small).sort()).toEqual(
      [lan.userId, minh.userId, an.userId, ha.userId].sort()
    );
    expect(small.miraMatches).toBe(true);
  });

  it('filters the roster, the queue and people who are away once search is on', () => {
    const searched = view({
      participants: [lan, minh, an, ha, bao],
      waiting: [waitingLan, waitingMinh],
      search: 'nguyen',
    });

    expect(searched.searchable).toBe(true);
    expect(rosterIds(searched)).toEqual([]);
    expect(searched.waiting).toEqual([]);
    expect(searched.away).toEqual([awayEntry]);
    expect(searched.miraMatches).toBe(false);

    const lanSearch = view({
      participants: [lan, minh, an, ha, bao],
      waiting: [waitingLan, waitingMinh],
      search: 'LAN',
    });
    expect(rosterIds(lanSearch)).toEqual([lan.userId]);
    expect(lanSearch.waiting).toEqual([waitingLan]);
    expect(lanSearch.away).toEqual([]);
  });

  it('keeps the waiting queue on every host filter and drops it without manage rights', () => {
    const trusted = view({ filter: 'trusted' });
    expect(rosterIds(trusted)).toEqual([lan.userId]);
    expect(trusted.waiting).toEqual([waitingLan]);
    expect(trusted.away).toEqual([awayEntry]);
    expect(trusted.miraMatches).toBe(false);

    const inCall = view({ filter: 'in_call' });
    expect(rosterIds(inCall)).toContain(minh.userId);
    expect(inCall.away).toEqual([]);
    expect(inCall.waiting).toEqual([waitingLan]);
    expect(inCall.miraMatches).toBe(true);

    const unmanaged = view({ canManage: false, filter: 'trusted' });
    expect(unmanaged.waiting).toEqual([]);
    expect(rosterIds(unmanaged)).toEqual([lan.userId]);
  });

  it('keeps an empty trusted filter visible after the last trusted person is removed', () => {
    const sticky = view({
      approved: [],
      participants: [minh],
      waiting: [],
      filter: 'trusted',
    });

    expect(sticky.filter).toBe('trusted');
    expect(sticky.counts).toEqual({ all: 1, in_call: 1, trusted: 0 });
    expect(rosterIds(sticky)).toEqual([]);
    expect(sticky.away).toEqual([]);
    expect(sticky.miraMatches).toBe(false);
  });
});
