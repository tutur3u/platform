import {
  type DayPlanItem,
  dayStats,
  isOverdue,
  monthCells,
  parseDayPlanItem,
  parseDayPlanPayload,
  peopleOf,
  shiftMonth,
} from '@tuturuuu/roadmap-core/day-plan/model.ts';
import { describe, expect, it } from 'vitest';

const URL_BASE = 'https://tuturuuu.com/tasks/internal/tasks/';
const TASK_ID = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';

function item(overrides: Partial<DayPlanItem> = {}): DayPlanItem {
  return {
    date: '2026-12-07',
    title: 'Roadmap Day plan tab',
    owner: { name: 'Minh Anh', initials: 'MA' },
    status: 'in_progress',
    progress: 50,
    due: '2026-12-07T11:00:00.000Z',
    key: 'GH-418',
    url: `${URL_BASE}${TASK_ID}`,
    ...overrides,
  };
}

describe('day percentage', () => {
  const items = [
    item({ status: 'done', progress: 100 }),
    item({ status: 'in_progress' }),
    item({ status: 'review', progress: 80, owner: null }),
    item({
      date: '2026-12-06',
      status: 'planned',
      progress: 0,
      owner: { name: 'Tuấn', initials: 'T' },
    }),
    item({
      date: '2026-12-07',
      status: 'done',
      progress: 100,
      owner: { name: 'Tuấn', initials: 'T' },
    }),
  ];

  it('counts the share of the day own items that are done', () => {
    expect(dayStats(items, '2026-12-07', null)).toEqual({
      total: 4,
      done: 2,
      pct: 50,
    });
  });

  it('never carries an unfinished item over to a later day', () => {
    // 6 Dec's planned item stays on 6 Dec and does not count on 7 Dec.
    expect(dayStats(items, '2026-12-06', null)).toEqual({
      total: 1,
      done: 0,
      pct: 0,
    });
    expect(dayStats(items, '2026-12-08', null)).toEqual({
      total: 0,
      done: 0,
      pct: null,
    });
  });

  it('recalculates for one person', () => {
    expect(dayStats(items, '2026-12-07', 'Minh Anh').pct).toBe(50);
    expect(dayStats(items, '2026-12-07', 'Tuấn').pct).toBe(100);
    expect(dayStats(items, '2026-12-06', 'Minh Anh').pct).toBeNull();
  });

  it('rounds to a whole percentage', () => {
    const three = [
      item({ status: 'done', progress: 100 }),
      item(),
      item({ status: 'planned', progress: 0 }),
    ];
    expect(dayStats(three, '2026-12-07', null).pct).toBe(33);
  });

  it('lists each owner once, in name order', () => {
    expect(peopleOf(items).map((person) => person.name)).toEqual([
      'Minh Anh',
      'Tuấn',
    ]);
  });
});

describe('payload shaping', () => {
  it('keeps exactly the public field set and drops anything else', () => {
    const parsed = parseDayPlanItem({
      ...item(),
      email: 'a@example.com',
      user_id: 'user-1',
      description: 'private',
      owner: { name: 'Minh Anh', initials: 'MA', id: 'user-1' },
    });
    expect(Object.keys(parsed ?? {}).sort()).toEqual([
      'date',
      'due',
      'key',
      'owner',
      'progress',
      'status',
      'title',
      'url',
    ]);
    expect(Object.keys(parsed?.owner ?? {}).sort()).toEqual([
      'initials',
      'name',
    ]);
    expect(JSON.stringify(parsed)).not.toMatch(/example\.com|user-1|private/);
  });

  it('rejects malformed items and foreign links', () => {
    for (const bad of [
      { date: '7 Dec' },
      { status: 'blocked' },
      { progress: 101 },
      { progress: 12.5 },
      { url: 'https://example.com/tasks/x' },
      { url: 'javascript:alert(1)' },
      { url: `${URL_BASE}a` },
      { url: `${URL_BASE}${TASK_ID}/` },
      { url: ` ${URL_BASE}${TASK_ID}` },
      { url: `${URL_BASE}${TASK_ID}\n` },
      { url: 42 },
      { url: `${URL_BASE}${TASK_ID}?next=x` },
      { url: `${URL_BASE}${TASK_ID}#x` },
      { url: `${URL_BASE}${TASK_ID.toUpperCase()}` },
      { url: `${URL_BASE}../${TASK_ID}` },
      { url: `${URL_BASE}%2e%2e/${TASK_ID}` },
      { url: `https://tuturuuu.com/tasks/${TASK_ID}` },
      { url: `https://tuturuuu.com/tasks/internal/tasks/ ${TASK_ID}` },
      { url: `https://tuturuuu.com.evil.com/tasks/internal/tasks/${TASK_ID}` },
      { url: `http://tuturuuu.com/tasks/internal/tasks/${TASK_ID}` },
      { due: 'tomorrow' },
      { owner: { name: 'Minh Anh' } },
      { title: '' },
    ])
      expect(parseDayPlanItem({ ...item(), ...bad })).toBeNull();
  });

  it('keeps an item whose key is not a ticket key, without the key', () => {
    for (const key of ['GH 418<script>', 'x'.repeat(30), 42])
      expect(parseDayPlanItem({ ...item(), key })).toMatchObject({
        title: 'Roadmap Day plan tab',
        key: null,
      });
    for (const key of ['WEB_APP-42', 'TTR-CORE-7'])
      expect(parseDayPlanItem({ ...item(), key })?.key).toBe(key);
  });

  it('counts title and name length in characters, as Tasks clips them', () => {
    // 200 characters, one of them outside the BMP (two UTF-16 units).
    const title = `${'a'.repeat(198)}\u{1F680}…`;
    expect(Array.from(title)).toHaveLength(200);
    expect(parseDayPlanItem({ ...item(), title })?.title).toBe(title);
    expect(parseDayPlanItem({ ...item(), title: `a${title}` })).toBeNull();
  });

  it('accepts a missing owner, key and due date', () => {
    expect(
      parseDayPlanItem({ ...item(), owner: null, key: null, due: null })
    ).toMatchObject({ owner: null, key: null, due: null });
  });

  it('reads the Tasks reply and caps it', () => {
    expect(parseDayPlanPayload({ nope: [] })).toBeNull();
    expect(parseDayPlanPayload(null)).toBeNull();
    const many = Array.from({ length: 1200 }, () => item());
    expect(parseDayPlanPayload({ items: many })).toHaveLength(1000);
  });
});

describe('promised time', () => {
  const now = Date.parse('2026-12-07T12:00:00Z');
  it('is overdue only while unfinished after the promised time', () => {
    expect(isOverdue(item({ due: '2026-12-07T11:00:00.000Z' }), now)).toBe(
      true
    );
    expect(isOverdue(item({ due: '2026-12-07T13:00:00.000Z' }), now)).toBe(
      false
    );
    expect(
      isOverdue(item({ due: '2026-12-07T11:00:00.000Z', status: 'done' }), now)
    ).toBe(false);
    expect(isOverdue(item({ due: null }), now)).toBe(false);
  });
});

describe('month grid', () => {
  it('covers whole Monday-first weeks', () => {
    const cells = monthCells('2026-12');
    expect(cells).toHaveLength(35);
    expect(cells[0]).toEqual({ date: '2026-11-30', inMonth: false });
    expect(cells[1]).toEqual({ date: '2026-12-01', inMonth: true });
    expect(cells.at(-1)).toEqual({ date: '2027-01-03', inMonth: false });
  });

  it('moves across years', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
  });
});
