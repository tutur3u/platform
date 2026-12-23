import { describe, expect, it } from 'vitest';
import { taskDue, todayAgenda } from './home-glance-rows';

const now = new Date(2026, 11, 23, 10, 18);
const at = (day: number, hour = 0, minute = 0) =>
  new Date(2026, 11, day, hour, minute).toISOString();
const event = (id: string, date: string, endDate: string) => ({
  id,
  title: id,
  date,
  endDate,
});

describe('todayAgenda', () => {
  it('sorts today and tells past, now, next and later apart', () => {
    const { allDay, timed } = todayAgenda(
      [
        event('late', at(23, 15), at(23, 16)),
        event('next', at(23, 10, 30), at(23, 11)),
        event('now', at(23, 10), at(23, 10, 30)),
        event('past', at(23, 9), at(23, 9, 15)),
        event('same start', at(23, 10, 30), at(23, 12)),
        event('tomorrow', at(24, 9), at(24, 10)),
        event('holiday', at(23), at(24)),
      ],
      now
    );
    expect(allDay.map((row) => row.id)).toEqual(['holiday']);
    expect(timed.map((row) => [row.id, row.state])).toEqual([
      ['past', 'past'],
      ['now', 'now'],
      ['next', 'next'],
      ['same start', 'next'],
      ['late', 'later'],
    ]);
  });

  it('keeps an event that began yesterday and is still running', () => {
    const { timed } = todayAgenda(
      [event('night', at(22, 23), at(23, 11))],
      now
    );
    expect(timed.map((row) => row.state)).toEqual(['now']);
  });
});

describe('taskDue', () => {
  it.each([
    [at(21, 9), { kind: 'late', days: 2 }],
    [at(23, 9), { kind: 'late', days: 0 }],
    [at(23, 18), { kind: 'today' }],
    [at(24, 0, 5), { kind: 'tomorrow' }],
    [at(28), { kind: 'date' }],
    [undefined, null],
    ['not a date', null],
  ])('reads %s', (date, due) => {
    expect(taskDue(date, now)).toEqual(due);
  });
});
