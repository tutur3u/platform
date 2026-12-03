import type { MeetRealtimePresence } from '@tuturuuu/realtime/meet';
import { describe, expect, it } from 'vitest';
import {
  CUE_MIN_GAP_MS,
  type CallSoundPrefs,
  collectSoundCues,
  DEFAULT_CALL_SOUND_PREFS,
  filterSoundCues,
  INITIAL_CUE_THROTTLE,
  LARGE_ROOM_PARTICIPANTS,
  PRESENCE_CUE_WINDOW_MS,
  parseCallSoundPrefs,
  pickSoundCue,
} from './call-sounds';
import { type CallState, INITIAL_CALL_STATE } from './call-state';

const person = (userId: string) =>
  ({ userId, displayName: userId }) as MeetRealtimePresence;
const room = (overrides: Partial<CallState> = {}): CallState => ({
  ...INITIAL_CALL_STATE,
  admission: 'admitted',
  role: 'participant',
  selfUserId: 'self',
  participants: { self: person('self'), ann: person('ann') },
  ...overrides,
});
const chat = (id: string, userId: string, replayed = false) => ({
  id,
  userId,
  body: 'hi',
  displayName: userId,
  createdAt: '2026-12-04T00:00:00Z',
  replayed,
});

describe('collectSoundCues', () => {
  const base = room();

  it('maps each room change to its cue', () => {
    expect(
      collectSoundCues(
        base,
        room({ participants: { ...base.participants, bo: person('bo') } }),
        { chatOpen: false }
      )
    ).toEqual(['join']);
    expect(
      collectSoundCues(base, room({ participants: { self: person('self') } }), {
        chatOpen: false,
      })
    ).toEqual(['leave']);
    expect(
      collectSoundCues(
        base,
        room({ stage: { ...base.stage, raisedHandUserIds: ['ann'] } }),
        { chatOpen: false }
      )
    ).toEqual(['hand']);
    expect(
      collectSoundCues(base, room({ chat: [chat('m1', 'ann')] }), {
        chatOpen: false,
      })
    ).toEqual(['chat']);
    expect(
      collectSoundCues(
        room({ role: 'host' }),
        room({
          role: 'host',
          waiting: [{ userId: 'w', displayName: 'W' } as never],
        }),
        { chatOpen: false }
      )
    ).toEqual(['waiting']);
    expect(
      collectSoundCues(
        base,
        room({
          recording: {
            sessionId: 'r',
            state: 'recording',
            ownerDeviceId: 'ann',
          },
        }),
        { chatOpen: false }
      )
    ).toEqual(['recording']);
    expect(
      collectSoundCues(room({ admission: 'waiting' }), base, {
        chatOpen: false,
      })
    ).toEqual(['admitted']);
  });

  it('stays silent for our own actions', () => {
    const next = room({
      stage: { ...base.stage, raisedHandUserIds: ['self'] },
      chat: [chat('m1', 'self')],
      recording: { sessionId: 'r', state: 'recording', ownerDeviceId: 'self' },
    });
    expect(collectSoundCues(base, next, { chatOpen: false })).toEqual([]);
    expect(
      collectSoundCues(room({ participants: {} }), base, { chatOpen: false })
    ).toEqual(['join']);
  });

  it('ignores the initial roster, replays, open chat, lowered hands and non-host lobbies', () => {
    expect(
      collectSoundCues(
        room({ admission: 'connecting', participants: {} }),
        base,
        {
          chatOpen: false,
        }
      )
    ).toEqual([]);
    expect(
      collectSoundCues(base, room({ chat: [chat('m1', 'ann', true)] }), {
        chatOpen: false,
      })
    ).toEqual([]);
    expect(
      collectSoundCues(base, room({ chat: [chat('m1', 'ann')] }), {
        chatOpen: true,
      })
    ).toEqual([]);
    expect(
      collectSoundCues(
        room({ stage: { ...base.stage, raisedHandUserIds: ['ann'] } }),
        base,
        { chatOpen: false }
      )
    ).toEqual([]);
    expect(
      collectSoundCues(
        base,
        room({ waiting: [{ userId: 'w', displayName: 'W' } as never] }),
        { chatOpen: false }
      )
    ).toEqual([]);
    expect(
      collectSoundCues(base, room({ ended: true, participants: {} }), {
        chatOpen: false,
      })
    ).toEqual([]);
  });
});

describe('filterSoundCues', () => {
  const small = {
    participantCount: 4,
    role: 'participant' as const,
    hidden: false,
  };
  const large = {
    participantCount: LARGE_ROOM_PARTICIPANTS + 1,
    role: 'participant' as const,
    hidden: false,
  };

  it('keeps join and leave quiet in large rooms by default', () => {
    expect(
      filterSoundCues(
        ['join', 'leave', 'chat'],
        DEFAULT_CALL_SOUND_PREFS,
        small
      )
    ).toEqual(['join', 'leave', 'chat']);
    expect(
      filterSoundCues(['join', 'leave', 'chat'], DEFAULT_CALL_SOUND_PREFS, {
        ...large,
        participantCount: LARGE_ROOM_PARTICIPANTS,
      })
    ).toEqual(['join', 'leave', 'chat']);
    expect(
      filterSoundCues(
        ['join', 'leave', 'chat'],
        DEFAULT_CALL_SOUND_PREFS,
        large
      )
    ).toEqual(['chat']);
    expect(
      filterSoundCues(
        ['join'],
        { ...DEFAULT_CALL_SOUND_PREFS, largeRoomPresence: true },
        large
      )
    ).toEqual(['join']);
  });

  it('plays hand raises in large rooms only for hosts', () => {
    expect(filterSoundCues(['hand'], DEFAULT_CALL_SOUND_PREFS, large)).toEqual(
      []
    );
    expect(
      filterSoundCues(['hand'], DEFAULT_CALL_SOUND_PREFS, {
        ...large,
        role: 'host',
      })
    ).toEqual(['hand']);
  });

  it('honours the master and per-event toggles', () => {
    const off: CallSoundPrefs = { ...DEFAULT_CALL_SOUND_PREFS, enabled: false };
    expect(filterSoundCues(['hand', 'chat'], off, small)).toEqual([]);
    const noChat: CallSoundPrefs = {
      ...DEFAULT_CALL_SOUND_PREFS,
      cues: { ...DEFAULT_CALL_SOUND_PREFS.cues, chat: false },
    };
    expect(filterSoundCues(['hand', 'chat'], noChat, small)).toEqual(['hand']);
  });

  it('drops presence cues while the tab is in the background', () => {
    expect(
      filterSoundCues(['join', 'hand'], DEFAULT_CALL_SOUND_PREFS, {
        ...small,
        hidden: true,
      })
    ).toEqual(['hand']);
  });
});

describe('pickSoundCue', () => {
  it('plays one cue per update, most important first', () => {
    expect(
      pickSoundCue(['join', 'chat', 'hand'], INITIAL_CUE_THROTTLE, 0).cue
    ).toBe('hand');
  });

  it('collapses join and leave bursts into one cue per window', () => {
    let throttle = INITIAL_CUE_THROTTLE;
    const played: Array<string | null> = [];
    for (const at of [0, 500, 1000, 1500, 2000, PRESENCE_CUE_WINDOW_MS]) {
      const picked = pickSoundCue(['join'], throttle, at);
      throttle = picked.throttle;
      played.push(picked.cue);
    }
    expect(played).toEqual(['join', null, null, null, null, 'join']);
  });

  it('lets other cues through a presence window but never overlaps cues', () => {
    const first = pickSoundCue(['leave'], INITIAL_CUE_THROTTLE, 0);
    expect(pickSoundCue(['hand'], first.throttle, CUE_MIN_GAP_MS - 1).cue).toBe(
      null
    );
    const hand = pickSoundCue(['hand', 'join'], first.throttle, CUE_MIN_GAP_MS);
    expect(hand.cue).toBe('hand');
    expect(hand.throttle.lastPresenceAt).toBe(0);
  });

  it('plays a lobby knock or admission inside the gap, without stacking them', () => {
    const join = pickSoundCue(['join'], INITIAL_CUE_THROTTLE, 0);
    const knock = pickSoundCue(['chat', 'waiting'], join.throttle, 300);
    expect(knock.cue).toBe('waiting');
    expect(knock.throttle.lastPresenceAt).toBe(0);
    expect(pickSoundCue(['admitted'], join.throttle, 300).cue).toBe('admitted');
    expect(pickSoundCue(['recording'], join.throttle, 300).cue).toBeNull();
    expect(pickSoundCue(['waiting'], knock.throttle, 350).cue).toBeNull();
    expect(
      pickSoundCue(['waiting'], knock.throttle, 300 + CUE_MIN_GAP_MS).cue
    ).toBe('waiting');
  });
});

describe('parseCallSoundPrefs', () => {
  it('falls back to defaults for missing or malformed values', () => {
    expect(parseCallSoundPrefs(null)).toEqual(DEFAULT_CALL_SOUND_PREFS);
    expect(parseCallSoundPrefs('{oops')).toEqual(DEFAULT_CALL_SOUND_PREFS);
    expect(
      parseCallSoundPrefs(
        JSON.stringify({ enabled: false, cues: { chat: false, join: 'no' } })
      )
    ).toEqual({
      ...DEFAULT_CALL_SOUND_PREFS,
      enabled: false,
      cues: { ...DEFAULT_CALL_SOUND_PREFS.cues, chat: false },
    });
  });
});
