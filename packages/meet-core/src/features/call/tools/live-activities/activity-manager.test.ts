import { expect, it } from 'vitest';
import { roomActivityTools, runsRoomActivities } from './activity-manager';

it('matches the room: the host and co-hosts run activities', () => {
  expect(runsRoomActivities({ role: 'host', classRole: 'host' })).toBe(true);
  expect(runsRoomActivities({ role: 'speaker', classRole: 'cohost' })).toBe(
    true
  );
  // Managing participants alone is not a role: the room checks the co-host set.
  expect(
    runsRoomActivities({
      role: 'speaker',
      canManageParticipants: true,
      classRole: 'participant',
    } as Parameters<typeof runsRoomActivities>[0])
  ).toBe(false);
  expect(
    runsRoomActivities({ role: 'speaker', classRole: 'participant' })
  ).toBe(false);
  expect(runsRoomActivities({ role: 'viewer' })).toBe(false);
  expect(runsRoomActivities({})).toBe(false);
});

it('limits someone who only runs activities to the activities, pen board and Upskii presenter', () => {
  const ids = [
    'polls',
    'timers',
    'quiz',
    'live-qa',
    'live-assessment',
    'live-flashcards',
    'live-game',
    'live-icebreaker',
    'pen-whiteboard',
    'upskii',
  ];
  expect(
    roomActivityTools(ids.map((id) => ({ id }))).map(({ id }) => id)
  ).toEqual([
    'live-assessment',
    'live-flashcards',
    'live-game',
    'live-icebreaker',
    'pen-whiteboard',
    'upskii',
  ]);
});
