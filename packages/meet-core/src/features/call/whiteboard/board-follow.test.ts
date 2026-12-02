import type { MeetRealtimePresence } from '@tuturuuu/realtime/meet';
import { expect, it } from 'vitest';
import { boardForKey, leadBoardKey } from './board-follow';

const person = (
  userId: string,
  over: Partial<MeetRealtimePresence> = {}
): MeetRealtimePresence => ({
  userId,
  displayName: userId,
  joinedAt: '2026-12-03T00:00:00.000Z',
  lastSeenAt: '2026-12-03T00:00:00.000Z',
  media: { audioEnabled: false, videoEnabled: false, screenEnabled: false },
  role: 'speaker',
  ...over,
});
const now = 1_800_000_000;
const on = (activeBoardKey: string, over: Partial<MeetRealtimePresence> = {}) =>
  ({
    activeActivityId: 'board',
    activeBoardKey,
    activeBoardExpiresAt: now + 600,
    ...over,
  }) as const;
const room = (...people: MeetRealtimePresence[]) =>
  Object.fromEntries(people.map((p) => [p.userId, p]));

it('follows the host before a co-host and the crowd', () => {
  expect(
    leadBoardKey(
      room(
        person('a', on('crowd')),
        person('b', on('crowd')),
        person('admin', on('admin', { roomAdmin: true })),
        person('host', on('host', { role: 'host' }))
      ),
      'me',
      now
    )
  ).toBe('host');
});

it('follows a room admin or co-host when the host has no board open', () => {
  expect(
    leadBoardKey(
      room(
        person('host', { role: 'host', activeActivityId: 'document' }),
        person('co', on('co', { canManageParticipants: true })),
        person('a', on('crowd'))
      ),
      'me',
      now
    )
  ).toBe('co');
});

it('falls back to the board most others have open', () => {
  expect(
    leadBoardKey(
      room(
        person('a', on('one')),
        person('b', on('two')),
        person('c', on('two'))
      ),
      'me',
      now
    )
  ).toBe('two');
});

it('ignores this person, stale boards outside the board pane and empty rooms', () => {
  expect(
    leadBoardKey(
      room(
        person('me', on('mine', { role: 'host' })),
        person('a', { activeActivityId: 'document', activeBoardKey: 'old' })
      ),
      'me',
      now
    )
  ).toBeNull();
  expect(leadBoardKey({}, 'me', now)).toBeNull();
});

it('ignores a board whose claim has lapsed', () => {
  const people = room(
    person('host', on('host', { role: 'host', activeBoardExpiresAt: now })),
    person('a', on('crowd'))
  );
  expect(leadBoardKey(people, 'me', now)).toBe('crowd');
  expect(leadBoardKey(people, 'me', now + 600)).toBeNull();
});

it('maps a key to a listed board only when exactly one board carries it', () => {
  const links = [
    { boardId: 'one', presenceKey: 'k1' },
    { boardId: 'two', presenceKey: 'k2' },
    { boardId: 'three', presenceKey: 'k2' },
    { boardId: 'four' },
  ];
  expect(boardForKey(links, 'k1')).toBe('one');
  expect(boardForKey(links, 'k2')).toBeNull();
  expect(boardForKey(links, 'missing')).toBeNull();
  expect(boardForKey(links, null)).toBeNull();
});
