import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  createUserGroupSession,
  reconcileDetachedUserGroupSession,
  restoreUserGroupSession,
} from './session-schedule';
import { groupId, slot, weekendClass, zone } from './session-schedule-fixture';

// Wednesday, 23 December 2026, in the afternoon at the class.
beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-23T09:00:00Z'), toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

const past = ['12-19 17:30', '12-20 17:30'];
const from26December = (time: string) =>
  ['12-26', '12-27', '01-02', '01-03', '01-09', '01-10'].map(
    (day) => `${day} ${time}`
  );

describe('changing this session and all after it', () => {
  it('can be repeated from the same day', async () => {
    const db = await weekendClass();
    const saturday = db.on('2026-12-26').id;
    const sunday = db.on('2026-12-27').id;

    await db.move('2026-12-26', '2026-12-26', '17:15');
    expect(db.held()).toEqual([...past, ...from26December('17:15')]);

    await db.move('2026-12-26', '2026-12-26', '17:45');
    expect(db.held()).toEqual([...past, ...from26December('17:45')]);
    // The same sessions, so attendance saved on them stays with them.
    expect(db.on('2026-12-26').id).toBe(saturday);
    expect(db.on('2026-12-27').id).toBe(sunday);
    expect(await db.missing()).toEqual([]);
    expect(
      db.series().map((one) => [one.start_date, one.until_date, one.start_time])
    ).toEqual([
      ['2026-12-19', '2026-12-25', '17:30:00'],
      ['2026-12-26', '2027-01-10', '17:45:00'],
    ]);
  });

  it('works from the very first session', async () => {
    const db = await weekendClass();
    await db.move('2026-12-19', '2026-12-19', '17:45');

    expect(db.held()).toEqual([
      '12-19 17:45',
      '12-20 17:45',
      ...from26December('17:45'),
    ]);
    expect(await db.missing()).toEqual([]);
    expect(db.series()).toHaveLength(1);
  });

  it('takes a move to the wrong day back; staff restore the cancelled day', async () => {
    const db = await weekendClass();
    const saturday = db.on('2026-12-26').id;

    await db.move('2026-12-26', '2026-12-27', '17:45');
    expect(db.held()).toEqual([...past, ...from26December('17:45').slice(1)]);

    // The series now starts on the 27th and moves back to the 26th.
    await db.move('2026-12-27', '2026-12-26', '17:45');
    expect(db.held()).toEqual([...past, ...from26December('17:45').slice(1)]);
    expect(await db.missing()).toEqual([]);

    await restoreUserGroupSession({ ...db.call, sessionId: saturday });
    expect(db.held()).toEqual([...past, ...from26December('17:45')]);
  });
});

describe('a cancelled session whose day comes back into the plan', () => {
  it('is not planned again after a move to the wrong first day and back', async () => {
    const db = await weekendClass();
    const saturday = db.on('2026-12-19').id;
    await db.move('2026-12-19', '2026-12-20', '17:45');
    await db.move('2026-12-20', '2026-12-19', '17:45');

    expect(await db.missing()).toEqual([]);
    expect(db.held()).not.toContain('12-19 17:45');
    await restoreUserGroupSession({ ...db.call, sessionId: saturday });
    expect(db.held()).toContain('12-19 17:45');
  });

  it('is not planned again when a single session brings its weekday back', async () => {
    const db = await weekendClass();
    await db.move('2026-12-19', '2026-12-19', '17:30', [6]);
    await db.move('2026-12-19', '2026-12-19', '17:45');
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

    expect(await db.missing()).toEqual([]);
    expect(db.held().filter((day) => /^(12-20|01-03|01-10)/.test(day))).toEqual(
      []
    );
    const [sunday] = db.storedOn('2027-01-03');
    await restoreUserGroupSession({ ...db.call, sessionId: sunday?.id ?? '' });
    expect(db.held()).toContain('01-03 17:45');
  });
});

describe('a cancelled session', () => {
  const saturdays = ['12-26 17:45', '01-02 17:45', '01-09 17:45'];

  it('stays cancelled when its weekday is removed and added again', async () => {
    const db = await weekendClass();
    await db.cancel('2026-12-27', 'once');
    const stored = db.sessions().length;

    const removed = await db.move('2026-12-26', '2026-12-26', '17:45', [6]);
    expect(db.held()).toEqual([...past, ...saturdays]);
    const ids = (removed as { id: string }[]).map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);

    await db.move('2026-12-26', '2026-12-26', '17:45', [0, 6]);
    // Neither the day that staff cancelled nor the other Sundays come back, and no
    // second session takes their place.
    expect(db.held()).toEqual([...past, ...saturdays]);
    expect(db.sessions()).toHaveLength(stored);
    expect(await db.missing()).toEqual([]);
  });

  it('stays cancelled when the class ends earlier and is extended again', async () => {
    const db = await weekendClass();
    await db.cancel('2027-01-02', 'once');
    await db.cancel('2026-12-27');
    await db.move('2026-12-26', '2026-12-26', '17:45', [0, 6]);

    expect(db.held()).toEqual([...past, '12-26 17:45']);
    expect(await db.missing()).toEqual([]);
  });

  it('stays cancelled when it was changed on its own before', async () => {
    const db = await weekendClass();
    await db.moveOnce('2027-01-02', '08:00');
    await db.cancel('2027-01-02', 'once');
    await db.move('2026-12-26', '2026-12-26', '17:45');

    expect(db.held()).toEqual([
      ...past,
      ...from26December('17:45').filter((day) => day !== '01-02 17:45'),
    ]);
    expect(db.storedOn('2027-01-02')).toHaveLength(1);
  });

  it('stays cancelled when an older plan is extended over it', async () => {
    const db = await weekendClass();
    await db.move('2026-12-26', '2026-12-26', '17:45');
    await db.cancel('2026-12-26');
    const stored = db.sessions().length;

    // The first cancelled weekend is over by now.
    vi.setSystemTime(new Date('2026-12-30T09:00:00Z'));
    await db.move('2026-12-20', '2026-12-20', '17:45', [0, 6]);
    expect(db.held()).toEqual(['12-19 17:30', '12-20 17:45']);
    expect(db.sessions()).toHaveLength(stored);
    // Nothing is left of the cancelled plan, so its first day is not planned again.
    expect(await db.missing()).toEqual([]);
  });

  // Three writes for the plans and 20 December, then one for the ended plan and one
  // for each of its six cancelled sessions.
  it.each([4, 5, 6, 7, 8, 9, 10])(
    'stays cancelled when that extension failed at write %i and is made again',
    async (write) => {
      const db = await weekendClass();
      await db.move('2026-12-26', '2026-12-26', '17:45');
      await db.cancel('2026-12-26');
      const extend = () => db.move('2026-12-20', '2026-12-20', '17:45', [0, 6]);
      db.breakWrite(write);
      await expect(extend()).rejects.toMatchObject({
        message: 'the write failed',
      });

      await extend();
      expect(db.held()).toEqual(['12-19 17:30', '12-20 17:45']);
      expect(await db.missing()).toEqual([]);
    }
  );

  // The change writes the old plan, the new plan and then one session after another.
  it.each([
    ['the new plan', 2],
    ['the second session', 4],
  ])(
    'stays cancelled when a change that failed at %s is made again',
    async (_, write) => {
      const db = await weekendClass();
      await db.cancel('2027-01-02', 'once');
      db.breakWrite(write);
      await expect(
        db.move('2026-12-26', '2026-12-26', '17:45')
      ).rejects.toMatchObject({
        message: 'the write failed',
      });

      await db.move('2026-12-26', '2026-12-26', '17:45', [0, 6]);
      expect(db.storedOn('2027-01-02').map((row) => row.status)).toEqual([
        'cancelled',
      ]);
      expect(await db.missing()).toEqual([]);
    }
  );

  it.each([
    ['stays in the schedule', [0, 6]],
    ['leaves the schedule', [6]],
  ])(
    'stays cancelled when a colleague cancels it during a change and its day %s',
    async (_, daysOfWeek) => {
      const db = await weekendClass();
      db.beforeNextWrite(() => db.cancel('2027-01-03', 'once'));
      await db.move('2026-12-26', '2026-12-26', '17:45', daysOfWeek);

      expect(db.held()).toContain('01-02 17:45');
      expect(db.storedOn('2027-01-03').map((row) => row.status)).toEqual([
        'cancelled',
      ]);
      expect(await db.missing()).toEqual([]);
    }
  );
});

describe('a weekday that was removed', () => {
  it('creates no second session, not even on a past day', async () => {
    const db = await weekendClass();
    await db.move('2026-12-20', '2026-12-20', '17:45', [0]);
    const stored = db.sessions().length;

    vi.setSystemTime(new Date('2026-12-30T09:00:00Z'));
    await db.move('2026-12-20', '2026-12-20', '17:45', [0, 6]);
    expect(db.held().filter((day) => day.startsWith('12-26'))).toEqual([]);
    expect(db.sessions()).toHaveLength(stored);
    expect(await db.missing()).toEqual([]);
  });

  it('stays cancelled when a single session brings its weekday back', async () => {
    const db = await weekendClass();
    await db.move('2026-12-26', '2026-12-26', '17:45', [6]);
    const single = await createUserGroupSession({
      ...db.call,
      payload: {
        ...slot('2026-12-27', '17:45'),
        endTimezone: zone,
        groupId,
        startTimezone: zone,
        title: 'Class',
      },
    });
    const stored = db.sessions().length;

    await reconcileDetachedUserGroupSession({
      ...db.call,
      payload: { mode: 'weekly' },
      sessionId: (single as { id: string }).id,
    });
    expect(db.held()).toEqual([
      ...past,
      '12-26 17:45',
      '12-27 17:45',
      '01-02 17:45',
      '01-09 17:45',
    ]);
    expect(db.sessions()).toHaveLength(stored);
    expect(await db.missing()).toEqual([]);
  });

  it('leaves a cancelled day with the other weekly plan it belongs to', async () => {
    const db = await weekendClass();
    await db.move('2026-12-26', '2026-12-26', '17:45', [6]);
    for (const row of db.sessions()) {
      if (row.status === 'cancelled') row.recurrence_instance_date = null;
    }
    await createUserGroupSession({
      ...db.call,
      payload: {
        ...slot('2026-12-27', '08:00'),
        endTimezone: zone,
        groupId,
        recurrence: { daysOfWeek: [0], untilDate: '2027-01-10' },
        startTimezone: zone,
      },
    });
    await db.cancel('2026-12-27', 'once');
    const morning = db.series().at(-1)?.id;

    await db.move('2026-12-26', '2026-12-26', '17:45', [0, 6]);
    expect(db.held()).toContain('12-27 17:45');
    expect(
      db
        .storedOn('2026-12-27')
        .filter((row) => row.series_id === morning)
        .map((row) => row.status)
    ).toEqual(['cancelled']);
  });
});

describe('cancelling this session and all after it', () => {
  it('works from the day the times were changed', async () => {
    const db = await weekendClass();
    await db.move('2026-12-26', '2026-12-26', '17:45');
    const first = db.on('2026-12-26').id;

    await db.cancel('2026-12-26');
    expect(db.held()).toEqual(past);
    // Nothing is planned again either.
    expect(await db.missing()).toEqual([]);
    expect(db.series()[1]).toMatchObject({
      start_date: '2026-12-26',
      until_date: '2026-12-26',
    });

    // Restoring brings back that one day only.
    await restoreUserGroupSession({ ...db.call, sessionId: first });
    expect(db.held()).toEqual([...past, '12-26 17:45']);

    // And it can be cancelled once more.
    await db.cancel('2026-12-26');
    expect(db.held()).toEqual(past);
  });

  it('works from the very first session', async () => {
    const db = await weekendClass();
    await db.cancel('2026-12-19');
    expect(db.held()).toEqual([]);
    expect(await db.missing()).toEqual([]);
  });

  it('still ends a series on the day before', async () => {
    const db = await weekendClass();
    await db.cancel('2026-12-27');
    expect(db.held()).toEqual([...past, '12-26 17:30']);
    expect(db.series().map((one) => one.until_date)).toEqual(['2026-12-26']);
    expect(await db.missing()).toEqual([]);
  });
});
