import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  describeCancelledDays,
  listCancelledDays,
  restoreCancelledDays,
} from './session-cancelled-days';
import { createUserGroupSession } from './session-schedule';
import { groupId, slot, weekendClass, zone } from './session-schedule-fixture';

// Wednesday, 23 December 2026, in the afternoon at the class.
beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-23T09:00:00Z'), toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

/** A weekend class whose Sundays were taken out and added again from a day on. */
async function sundaysAddedAgain(from = '2026-12-26') {
  const db = await weekendClass();
  await db.move(from, from, '17:45', [6]);
  await db.move(from, from, '17:45', [0, 6]);
  const list = () =>
    listCancelledDays({
      ...db.call,
      seriesId: db.on('2026-12-26').series_id ?? '',
    });
  type Days = Awaited<ReturnType<typeof list>>['restorable'];
  return {
    ...db,
    heldSundays: () =>
      ['2026-12-20', '2026-12-27', '2027-01-03', '2027-01-10'].filter((day) =>
        db.storedOn(day).some((row) => row.status === 'scheduled')
      ),
    list,
    restore: (days: Days) =>
      restoreCancelledDays({
        ...db.call,
        days,
        sessionId: days[0]?.id ?? '',
      }),
  };
}

const dates = (days: { date: string }[]) => days.map(({ date }) => date);

describe('the list of cancelled days', () => {
  it('keeps past days apart and leaves out days outside the schedule', async () => {
    const db = await sundaysAddedAgain('2026-12-19');
    const { oneByOne, restorable } = await db.list();
    expect(oneByOne).toEqual(['2026-12-20']);
    expect(dates(restorable)).toEqual([
      '2026-12-27',
      '2027-01-03',
      '2027-01-10',
    ]);

    await db.move('2026-12-19', '2026-12-19', '17:45', [6]);
    expect(await db.list()).toEqual({ oneByOne: [], restorable: [] });
  });

  it('names the days of an ended plan that an older plan is extended over', async () => {
    const db = await weekendClass();
    await db.move('2026-12-26', '2026-12-26', '17:45');
    await db.cancel('2026-12-26');
    vi.setSystemTime(new Date('2026-12-30T09:00:00Z'));
    await db.move('2026-12-20', '2026-12-20', '17:45', [0, 6]);

    const { oneByOne, restorable } = await listCancelledDays({
      ...db.call,
      seriesId: db.on('2026-12-20').series_id ?? '',
    });
    expect(oneByOne).toEqual(['2026-12-26', '2026-12-27']);
    expect(dates(restorable)).toEqual([
      '2027-01-02',
      '2027-01-03',
      '2027-01-09',
      '2027-01-10',
    ]);
  });

  it('is left out after a save when it is empty or can not be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const db = await sundaysAddedAgain();
    const describeDays = (seriesId: string) =>
      describeCancelledDays({ ...db.call, isNewSchedule: false, seriesId });
    const seriesId = db.on('2026-12-26').series_id ?? '';
    expect(await describeDays(seriesId)).toEqual({
      cancelledDays: await db.list(),
    });
    expect(await describeDays('none')).toEqual({});
    db.breakInvoiceRead();
    expect(await describeDays(seriesId)).toEqual({});
  });

  const [december, ...january] = ['2026-12-27', '2027-01-03', '2027-01-10'];

  // An invoice without months covers everything before its last day.
  it.each([
    ['for the month', ['2027-01-01'], '2027-02-01', groupId, [december]],
    ['without months, paid past it', null, '2027-02-01', groupId, []],
    ['without months, paid up to it', null, '2027-01-01', groupId, january],
    [
      'of another class',
      ['2027-01-01'],
      '2027-02-01',
      'other',
      [december, ...january],
    ],
  ])('with an invoice %s', async (_, months, validUntil, group, together) => {
    const db = await sundaysAddedAgain();
    db.invoice(months, `${validUntil}T00:00:00Z`, group);
    const { oneByOne, restorable } = await db.list();
    expect(dates(restorable)).toEqual(together);
    expect([...oneByOne, ...together].sort()).toEqual([december, ...january]);
  });
});

describe('a completely new schedule', () => {
  /** A new weekend plan in the mornings, from 26 December to 10 January. */
  async function newPlan(db: Awaited<ReturnType<typeof weekendClass>>) {
    const created = await createUserGroupSession({
      ...db.call,
      payload: {
        ...slot('2026-12-26', '08:00'),
        endTimezone: zone,
        groupId,
        recurrence: { daysOfWeek: [0, 6], untilDate: '2027-01-10' },
        startTimezone: zone,
      },
    });
    const [first] = created as { seriesId: string }[];
    return describeCancelledDays({
      ...db.call,
      isNewSchedule: true,
      seriesId: first?.seriesId ?? '',
    });
  }
  const everyDay = [
    '2026-12-26',
    '2026-12-27',
    '2027-01-02',
    '2027-01-03',
    '2027-01-09',
    '2027-01-10',
  ];
  const mornings = everyDay.map((day) => `${day.slice(5)} 08:00`);

  it('has sessions on days cancelled one by one, and names them', async () => {
    const db = await weekendClass();
    await db.cancel('2026-12-27', 'once');
    // One that left its plan before, on a day of the new plan.
    await db.moveOnce('2027-01-02', '09:00');
    await db.cancel('2027-01-02', 'once');

    expect(await newPlan(db)).toEqual({
      cancelledBefore: ['2026-12-27', '2027-01-02'],
    });
    expect(db.held()).toEqual(expect.arrayContaining(mornings));
  });

  it('has sessions on the days of a cancelled plan, and names them all', async () => {
    const db = await weekendClass();
    await db.cancel('2027-01-02', 'once');
    await db.cancel('2026-12-26');

    expect(await newPlan(db)).toEqual({ cancelledBefore: everyDay });
    expect(db.held()).toEqual(['12-19 17:30', '12-20 17:30', ...mornings]);
  });

  it('names none when none was cancelled', async () => {
    expect(await newPlan(await weekendClass())).toEqual({});
  });
});

describe('restoring the listed days', () => {
  it('restores exactly these days', async () => {
    const db = await sundaysAddedAgain();
    const { restorable } = await db.list();
    const restored = await db.restore(restorable.slice(0, 2));

    expect(restored).toHaveLength(2);
    expect(db.heldSundays()).toEqual([
      '2026-12-20',
      '2026-12-27',
      '2027-01-03',
    ]);
    expect(await db.missing()).toEqual([]);
  });

  it('leaves a day alone that a colleague restored and cancelled again', async () => {
    const db = await sundaysAddedAgain();
    const { restorable } = await db.list();
    await db.restore(restorable.slice(0, 1));
    await db.cancel('2026-12-27', 'once');

    expect(await db.restore(restorable)).toHaveLength(2);
    expect(db.heldSundays()).not.toContain('2026-12-27');
  });

  it('leaves a day alone that a colleague changes in the same moment', async () => {
    const db = await sundaysAddedAgain();
    const { restorable } = await db.list();
    db.beforeNextWrite(async () => {
      await db.restore(restorable.slice(0, 1));
      await db.cancel('2026-12-27', 'once');
    });

    expect(await db.restore(restorable)).toHaveLength(2);
    expect(db.heldSundays()).not.toContain('2026-12-27');
  });

  it('checks the date and the invoices again', async () => {
    const db = await sundaysAddedAgain();
    const { restorable } = await db.list();
    db.invoice(['2027-01-01'], '2027-02-01T00:00:00Z');
    vi.setSystemTime(new Date('2026-12-28T09:00:00Z'));

    expect(await db.restore(restorable)).toEqual([]);
    expect(db.heldSundays()).toEqual(['2026-12-20']);
  });

  it('restores nothing when the invoices can not be read', async () => {
    const db = await sundaysAddedAgain();
    const { restorable } = await db.list();
    db.breakInvoiceRead();

    await expect(db.restore(restorable)).rejects.toMatchObject({
      message: 'invoices can not be read',
    });
    expect(db.heldSundays()).toEqual(['2026-12-20']);
  });
});
