import { asEdited, sameData } from '../src/ui/routes/calendar/snapshot';
import { expect, test } from 'bun:test';
import { openApp } from '../src/app';
import {
  agendaDays,
  agendaTime,
  calendarMode,
  days,
  distance,
  monthStart,
  reschedule,
  shift,
  today,
  validRange,
} from '../src/ui/routes/calendar/dates';
import type { RecordData } from '../src/domain/fields';
import { memoryKeychain, temporaryHome } from './helpers';

test('Monday grids cross year and leap month boundaries without overflow', () => {
  expect(days('2025-01-01', true)).toEqual([
    '2024-12-30',
    '2024-12-31',
    '2025-01-01',
    '2025-01-02',
    '2025-01-03',
    '2025-01-04',
    '2025-01-05',
  ]);
  expect(days('2024-02-29', false)).toHaveLength(42);
  expect(monthStart('2024-01-31', 1)).toBe('2024-02-01');
  expect(shift('2024-02-28', 1)).toBe('2024-02-29');
  expect(today(new Date(2026, 0, 1, 0, 5))).toBe('2026-01-01');
});
test('inclusive all-day and overnight ranges, invalid dates and partial times', () => {
  const d = '2026-12-31';
  expect(validRange(d, d, '', '')).toBe(true);
  expect(validRange(d, d, '23:00', '00:30')).toBe(false);
  expect(validRange(d, '2027-01-01', '23:00', '00:30')).toBe(true);
  expect(validRange(d, d, '', '13:00')).toBe(false);
  expect(validRange('2026-02-29', d, '', '')).toBe(false);
});
test('dragging a continuation day preserves local times, duration, links and extra fields across DST', () => {
  const data = {
    start_date: '2026-03-06',
    end_date: '2026-03-07',
    start_time: '23:00',
    end_time: '09:00',
    tasks: 'a,b',
    extra: true,
  };
  const move = reschedule(data, distance('2026-03-07', '2026-03-09'));
  expect(move).toEqual({ ...data, start_date: '2026-03-08', end_date: '2026-03-09' });
  expect(reschedule(move, -2)).toEqual(data);
});
test('Lumen restart preserves all-day dates and replaces inverse task links on edit', () => {
  const home = temporaryHome();
  const reopen = () => openApp(home.home, { keychain: memoryKeychain() });
  let app = reopen();
  try {
    const events = app.store.createCollection({
      name: 'Synthetic calendar',
      fields: [
        { key: 'title', type: 'text', label: 'Title' },
        { key: 'start_date', type: 'date', label: 'Start' },
        { key: 'end_date', type: 'date', label: 'End' },
        { key: 'start_time', type: 'text', label: 'From' },
        { key: 'end_time', type: 'text', label: 'To' },
        { key: 'tasks', type: 'relation', target: 'default-tasks', label: 'Tasks' },
      ],
    });
    const [a, b] = app.store.createRecords('default-tasks', [{ title: 'A' }, { title: 'B' }]);
    const [event] = app.store.createRecords(events.id, [
      {
        title: 'Review',
        start_date: '2026-12-31',
        end_date: '2027-01-01',
        start_time: null,
        end_time: null,
        tasks: a!.id,
      },
    ]);
    const id = event!.id;
    app.db.close();
    app = reopen();
    expect(app.store.links.links(a!.id).incoming[0]?.record?.id).toBe(id);
    app.store.updateRecord(id, { ...reschedule(app.store.getRecord(id).data, 1), tasks: b!.id });
    app.db.close();
    app = reopen();
    expect(app.store.getRecord(id).data).toMatchObject({
      start_date: '2027-01-01',
      end_date: '2027-01-02',
      start_time: null,
      end_time: null,
      tasks: b!.id,
    });
    expect(app.store.links.links(a!.id).incoming).toHaveLength(0);
    expect(app.store.links.links(b!.id).incoming[0]?.record?.id).toBe(id);
    expect(app.store.links.links(id).outgoing[0]?.record?.id).toBe(b!.id);
  } finally {
    app.db.close();
    home.cleanup();
  }
});

test('an open editor detects intervening link and field changes before replacing a record', () => {
  const draft = { title: 'Plan', tasks: 'a,b' };
  expect(sameData(draft, { tasks: 'a,b', title: 'Plan' })).toBe(true);
  expect(sameData(draft, { ...draft, tasks: 'a' })).toBe(false);
  expect(sameData(draft, { ...draft, tasks: null })).toBe(false);
  expect(sameData(draft, { ...draft, extra: true })).toBe(false);
});

test('an event that was only opened counts as unchanged, and any typed value as a change', () => {
  const stored = { title: 'Plan', start_date: '2026-12-24', end_date: '2026-12-24' };
  const editor = { ...stored, details: '', start_time: null, end_time: null, tasks: null };
  expect(sameData(asEdited(stored), editor)).toBe(true);
  // A new event has no title yet.
  expect(sameData(asEdited({ start_date: '2026-12-24', end_date: '2026-12-24' }), { ...editor, title: '' })).toBe(true);
  const changes: RecordData[] = [{ title: 'Plan B' }, { details: 'typed' }, { start_time: '09:00' }, { tasks: 'a' }, { repeat: 'weekly' }];
  for (const change of changes) {
    expect(sameData(asEdited(stored), { ...editor, ...change })).toBe(false);
  }
});

test('calendar restores only known view preferences', () => {
  for (const mode of ['month', 'week', 'agenda'] as const) expect(calendarMode(mode)).toBe(mode);
  expect(calendarMode(null)).toBe('month');
  expect(calendarMode('year')).toBe('month');
  // A phone starts with the agenda whatever a wide screen keeps.
  expect(calendarMode('week', true)).toBe('agenda');
});

test('agenda groups civil dates in order and sorts all-day before continuations and timed starts', () => {
  const day = '2026-03-08';
  const event = (title: string, start: string, end: string, from = '', to = '') => ({
    data: { title, start_date: start, end_date: end, start_time: from, end_time: to },
  });
  const rows = [
    event('Later', day, day, '15:00', '16:00'),
    event('Next', '2026-03-10', '2026-03-10'),
    event('Early', day, day, '08:00', '09:00'),
    event('Overnight', '2026-03-07', day, '23:30', '03:30'),
    event('Holiday', day, '2026-03-09'),
  ];
  const groups = agendaDays(day, rows, day);
  expect(groups.map(({ day, items }) => [day, items.map(({ data }) => data.title)])).toEqual([
    ['2026-03-07', ['Overnight']],
    ['2026-03-08', ['Holiday', 'Overnight', 'Early', 'Later']],
    ['2026-03-09', ['Holiday']],
    ['2026-03-10', ['Next']],
  ]);
  expect(agendaTime(rows[3]!.data, '2026-03-07')).toBe('23:30–24:00');
  expect(agendaTime(rows[3]!.data, day)).toBe('00:00–03:30');
  expect(agendaTime(rows[4]!.data, day)).toBe('');
});

test('local midnight clips a year-spanning event to the selected month without shifting wall times', () => {
  const current = today(new Date(2027, 0, 1, 0, 1));
  const data = {
    start_date: '2026-12-31', end_date: '2027-01-02', start_time: '22:00', end_time: '00:00',
  };
  const groups = agendaDays(current, [{ data }], current);
  expect(groups.map(({ day }) => day)).toEqual(['2027-01-01', '2027-01-02']);
  expect(groups.map(({ day }) => agendaTime(data, day))).toEqual(['00:00–24:00', '00:00']);
});

test('empty agenda keeps only a local Today target and no placeholders in other months', () => {
  const current = '2026-12-21';
  expect(agendaDays(current, [], current)).toEqual([{ day: current, items: [] }]);
  expect(agendaDays('2027-01-01', [], current)).toEqual([]);
});
