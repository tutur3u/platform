import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { describeCancelledDays } from './session-cancelled-days';
import {
  createUserGroupSession,
  reconcileDetachedUserGroupSession,
} from './session-schedule';
import { groupId, slot, weekendClass, zone } from './session-schedule-fixture';

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-23T09:00:00Z'), toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

type Class = Awaited<ReturnType<typeof weekendClass>>;
const answer = (db: Class) =>
  describeCancelledDays({
    ...db.call,
    isNewSchedule: false,
    seriesId: db.on('2026-12-26').series_id ?? '',
  });

describe('a session that staff changed on its own', () => {
  it.each([
    ['to another day', '2027-01-04', '01-04 08:00'],
    ['on the same day', '2027-01-02', '01-02 08:00'],
  ])(
    'stays when it was moved %s, gets no second one and is named',
    async (_, to, held) => {
      const db = await weekendClass();
      await db.moveOnce('2027-01-02', '08:00', to);
      const stored = db.sessions().length;

      // Changing the schedule again does not create one either.
      for (const time of ['17:15', '17:45']) {
        await db.move('2026-12-26', '2026-12-26', time);
        expect(db.held()).toHaveLength(8);
        expect(db.held()).toEqual(
          expect.arrayContaining([
            held,
            ...['12-26', '12-27', '01-03', '01-09', '01-10'].map(
              (day) => `${day} ${time}`
            ),
          ])
        );
        expect(db.sessions()).toHaveLength(stored);
      }
      expect(await answer(db)).toEqual({
        movedSessions: [
          {
            date: '2027-01-02',
            startTimezone: zone,
            startsAt: slot(to, '08:00').startsAt,
          },
        ],
      });
    }
  );

  it('follows the schedule when only its note was changed', async () => {
    const db = await weekendClass();
    const { id } = db.on('2027-01-02');
    await db.change('2027-01-02', { description: 'Test', scope: 'once' });
    await db.move('2026-12-26', '2026-12-26', '17:45');

    expect(db.held()).toContain('01-02 17:45');
    expect(db.on('2027-01-02')).toMatchObject({ description: 'Test', id });
    expect(await answer(db)).toEqual({});
  });

  it('is not one that was imported with only a day', async () => {
    const db = await weekendClass();
    db.sessions().push({
      ...db.on('2027-01-10'),
      ...{ source: 'legacy', source_legacy_date: '2027-01-16' },
      id: '00000000-0000-4000-8000-000000009999',
      recurrence_instance_date: '2027-01-16',
      series_id: null,
      starts_at: slot('2027-01-16', '07:00').startsAt,
    });
    await db.change('2026-12-26', {
      recurrence: { daysOfWeek: [0, 6], untilDate: '2027-01-16' },
    });

    expect(db.held().slice(-2)).toEqual(['01-16 07:00', '01-16 17:30']);
    expect(await answer(db)).toEqual({});
  });

  it('is not removed where the day already has two sessions', async () => {
    const db = await weekendClass();
    const lesson = { ...db.on('2027-01-02') };
    await db.moveOnce('2027-01-02', '08:00');
    // As it was left by a change before this release.
    db.sessions().push({
      ...lesson,
      id: '00000000-0000-4000-8000-000000009999',
    });
    await db.move('2026-12-26', '2026-12-26', '17:45');

    expect(db.held().filter((day) => day.startsWith('01-02'))).toEqual([
      '01-02 08:00',
      '01-02 17:45',
    ]);
  });

  it('gets no second one when a single session brings its weekday back', async () => {
    const db = await weekendClass();
    await db.moveOnce('2027-01-03', '08:00', '2027-01-04');
    await db.move('2026-12-26', '2026-12-26', '17:45', [6]);
    const single = await createUserGroupSession({
      ...db.call,
      payload: {
        ...slot('2026-12-27', '17:45'),
        endTimezone: zone,
        groupId,
        startTimezone: zone,
      },
    });
    await reconcileDetachedUserGroupSession({
      ...db.call,
      payload: { mode: 'weekly' },
      sessionId: (single as { id: string }).id,
    });

    expect(db.on('2026-12-27').series_id).toBe(db.on('2026-12-26').series_id);
    expect(db.held()).toContain('01-04 08:00');
    expect(db.held()).not.toContain('01-03 17:45');
  });
});
