import type {
  MeetRealtimePresence,
  MeetRealtimeServerMessage,
} from '@tuturuuu/realtime/meet';
import { describe, expect, it } from 'vitest';
import { INITIAL_CALL_STATE, reduceCallState } from './call-state';
import {
  canOpenPersonalActivities,
  canRunLiveEntry,
  canRunRoomActivities,
  canStartActivityKind,
  grantableParticipants,
  grantedStartIds,
  type LiveActivitiesView,
  liveHereCount,
  openableLiveIds,
  selectLiveActivities,
  unlistedParticipants,
} from './live-activities-state';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const HOST = id(1);
const COHOST = id(2);
const GRANTED = id(3);
const MEMBER = id(4);
const GUEST = id(5);
const OUTSIDER = id(6);

const person = (
  userId: string,
  name: string,
  extra: Partial<MeetRealtimePresence> = {}
): MeetRealtimePresence => ({
  userId,
  displayName: name,
  joinedAt: '2026-12-07T00:00:00.000Z',
  lastSeenAt: '2026-12-07T00:00:00.000Z',
  media: { audioEnabled: false, videoEnabled: false, screenEnabled: false },
  role: 'speaker',
  ...extra,
});

const participants = {
  [HOST]: person(HOST, 'Hana', {
    role: 'host',
    activeActivityId: 'tool:polls',
  }),
  [COHOST]: person(COHOST, 'Cao', { roomAdmin: true }),
  [GRANTED]: person(GRANTED, 'Giang', { activeActivityId: 'tool:polls' }),
  [MEMBER]: person(MEMBER, 'Minh'),
  [GUEST]: person(GUEST, 'Guest', { guest: true }),
  [OUTSIDER]: person(OUTSIDER, 'Out', { participantKind: 'guest' }),
};

const roomActivities = {
  live: [{ id: 'tool:polls', startedBy: HOST, startedAt: 1 }],
  grant: { 'tool:polls': { all: false, userIds: [GRANTED, GUEST, OUTSIDER] } },
};

const as = (
  selfUserId: string,
  extra: Partial<LiveActivitiesView> = {}
): LiveActivitiesView => ({
  settingsFeatures: ['liveActivities'],
  roomActivities,
  selfUserId,
  role: participants[selfUserId]?.role,
  classRole: participants[selfUserId]?.roomAdmin ? 'cohost' : 'participant',
  participants,
  settings: {},
  ...extra,
});

describe('who may start an activity for the room', () => {
  it.each([
    ['host', HOST, true, true],
    ['co-host', COHOST, true, true],
    ['granted participant', GRANTED, true, false],
    ['ungranted participant', MEMBER, false, false],
    ['anonymous guest, even when listed', GUEST, false, false],
    ['outside-workspace guest, even when listed', OUTSIDER, false, false],
  ])('%s', (_role, self, startsPolls, runs) => {
    expect(canStartActivityKind(as(self), 'tool:polls')).toBe(startsPolls);
    expect(canRunRoomActivities(as(self))).toBe(runs);
  });

  it('keeps a grant to the activity it names', () => {
    expect(canStartActivityKind(as(GRANTED), 'tool:timers')).toBe(false);
  });

  it('covers every signed-in participant with All, never a guest', () => {
    const all = {
      ...roomActivities,
      grant: { 'tool:polls': { all: true, userIds: [] } },
    };
    expect(
      canStartActivityKind(as(MEMBER, { roomActivities: all }), 'tool:polls')
    ).toBe(true);
    expect(
      canStartActivityKind(as(GUEST, { roomActivities: all }), 'tool:polls')
    ).toBe(false);
  });

  it('grants nothing in a room without live activities', () => {
    expect(
      canStartActivityKind(as(HOST, { settingsFeatures: [] }), 'tool:polls')
    ).toBe(false);
    expect(selectLiveActivities(as(HOST, { settingsFeatures: [] }))).toEqual(
      []
    );
  });
});

describe('running a live entry', () => {
  const entry = { id: 'tool:quiz', startedBy: GRANTED, startedAt: 2 };
  it('belongs to hosts, co-hosts and its signed-in starter', () => {
    expect(canRunLiveEntry(as(HOST), entry)).toBe(true);
    expect(canRunLiveEntry(as(COHOST), entry)).toBe(true);
    expect(canRunLiveEntry(as(GRANTED), entry)).toBe(true);
    expect(canRunLiveEntry(as(MEMBER), entry)).toBe(false);
    expect(canRunLiveEntry(as(GUEST), { ...entry, startedBy: GUEST })).toBe(
      false
    );
  });
});

describe('just for me', () => {
  it('is open unless the room turns it off, and hosts keep it', () => {
    expect(canOpenPersonalActivities(as(MEMBER))).toBe(true);
    const off = { settings: { personalActivities: false } };
    expect(canOpenPersonalActivities(as(MEMBER, off))).toBe(false);
    expect(canOpenPersonalActivities(as(GUEST, off))).toBe(false);
    expect(canOpenPersonalActivities(as(HOST, off))).toBe(true);
    expect(canOpenPersonalActivities(as(COHOST, off))).toBe(true);
    // A room without live activities ignores the switch, as the room does.
    expect(
      canOpenPersonalActivities(as(MEMBER, { ...off, settingsFeatures: [] }))
    ).toBe(true);
  });
});

describe('grantable people', () => {
  it('lists signed-in participants only, never guests or leads', () => {
    expect(grantableParticipants(as(HOST)).map((p) => p.userId)).toEqual([
      GRANTED,
      MEMBER,
    ]);
  });

  it('gives a reason for everyone else but the viewer', () => {
    const reasons = (self: string) =>
      Object.fromEntries(
        unlistedParticipants(as(self)).map((p) => [p.userId, p.reason])
      );
    expect(reasons(HOST)).toEqual({
      [COHOST]: 'leads',
      [GUEST]: 'guest',
      [OUTSIDER]: 'outside',
    });
    expect(reasons(COHOST)).toEqual({
      [HOST]: 'leads',
      [GUEST]: 'guest',
      [OUTSIDER]: 'outside',
    });
    for (const self of [HOST, COHOST])
      expect(
        grantableParticipants(as(self)).length +
          unlistedParticipants(as(self)).length
      ).toBe(Object.keys(participants).length - 1);
  });
});

describe('room.activities in call state', () => {
  const frame = (live: unknown[]) =>
    ({
      type: 'room.activities',
      live,
      grant: {},
      serverNow: '2026-12-07T00:00:00.000Z',
    }) as MeetRealtimeServerMessage;

  it('replaces the list on every frame, so a close removes the entry', () => {
    const started = reduceCallState(
      INITIAL_CALL_STATE,
      frame(roomActivities.live)
    );
    expect(started.roomActivities?.live).toHaveLength(1);
    const closed = reduceCallState(started, frame([]));
    expect(closed.roomActivities?.live).toEqual([]);
  });

  it('counts who is here out of everyone admitted', () => {
    expect(liveHereCount(as(HOST), 'tool:polls')).toEqual({
      count: 2,
      total: 6,
    });
  });
});

describe('openableLiveIds and grantedStartIds', () => {
  const live = (ids: string[]) =>
    ids.map((id, index) => ({ id, startedBy: 'host', startedAt: index + 1 }));
  const view = (
    self: string | null,
    people: Record<string, Partial<MeetRealtimePresence>>,
    extra: Partial<LiveActivitiesView> = {}
  ): LiveActivitiesView => ({
    settingsFeatures: ['liveActivities'],
    roomActivities: { live: live(['board', 'tool:live-qa']), grant: {} },
    selfUserId: self,
    classRole: 'participant',
    participants: Object.fromEntries(
      Object.entries(people).map(([id, extra]) => [
        id,
        {
          userId: id,
          displayName: id,
          joinedAt: '2026-12-07T00:00:00.000Z',
          lastSeenAt: '2026-12-07T00:00:00.000Z',
          media: {
            audioEnabled: false,
            videoEnabled: false,
            screenEnabled: false,
          },
          role: 'speaker',
          ...extra,
        } as MeetRealtimePresence,
      ])
    ),
    settings: {},
    ...extra,
  });

  it('lists the live board only for a signed-in member', () => {
    expect(openableLiveIds(view('m', { m: {} }))).toEqual([
      'board',
      'tool:live-qa',
    ]);
    for (const outside of [{ guest: true }, { external: true }] as const)
      expect(openableLiveIds(view('o', { o: outside }))).toEqual([
        'tool:live-qa',
      ]);
  });

  it('holds the live board back while this person is not in the room yet', () => {
    expect(openableLiveIds(view('m', {}))).toEqual(['tool:live-qa']);
    expect(openableLiveIds(view(null, {}))).toEqual(['tool:live-qa']);
  });

  it('lists nothing without the feature', () => {
    expect(
      openableLiveIds(view('m', { m: {} }, { settingsFeatures: [] }))
    ).toEqual([]);
  });

  it('lists the granted kinds of a participant, never of a guest or a host', () => {
    const grant = {
      'tool:live-qa': { all: true, userIds: [] },
      breakouts: { all: true, userIds: [] },
    };
    const roomActivities = { live: [], grant };
    expect(grantedStartIds(view('m', { m: {} }, { roomActivities }))).toEqual([
      'tool:live-qa',
    ]);
    expect(
      grantedStartIds(view('g', { g: { guest: true } }, { roomActivities }))
    ).toEqual([]);
    expect(
      grantedStartIds(
        view('h', { h: { role: 'host' } }, { roomActivities, role: 'host' })
      )
    ).toEqual([]);
  });
});
