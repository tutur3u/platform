import dayjs from 'dayjs';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  schedule: vi.fn(),
}));

vi.mock('@tuturuuu/ai/scheduling/algorithm', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@tuturuuu/ai/scheduling/algorithm')>();
  mocks.schedule.mockImplementation(original.scheduleWithFlexibleEvents);
  return { ...original, scheduleWithFlexibleEvents: mocks.schedule };
});
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: vi.fn(),
}));
vi.mock('@/lib/api-auth', () => ({ resolveSessionAuthContext: vi.fn() }));
vi.mock('./tools', () => ({ createCalendarOptimizer: vi.fn() }));

import { POST } from './route';

const WS_ID = '00000000-0000-4000-8000-000000000001';
const STORED_TITLE = 'QUJD'.repeat(10);
const start = dayjs().add(3, 'day').hour(10).startOf('hour');
const row = (id: string, title: string, is_encrypted: boolean) => ({
  id,
  ws_id: WS_ID,
  title,
  is_encrypted,
  start_at: start.toISOString(),
  end_at: start.add(1, 'hour').toISOString(),
  locked: false,
  task_id: null,
});

function schedule(
  rows: ReturnType<typeof row>[],
  refusal: (id: string) => object | null = () => null,
  onRead: () => void = () => {}
) {
  const update = vi.fn();
  // There is no insert or upsert here, so a call to one fails the request.
  mocks.createAdminClient.mockResolvedValue({
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: async () => {
            const data = rows.map((item) => ({ ...item }));
            onRead();
            return { data, error: null };
          },
        }),
      }),
      update: (values: object) => {
        const filters: Record<string, unknown> = {};
        const query = {
          eq: (column: string, value: unknown) => {
            filters[column] = value;
            return query;
          },
          select: async () => {
            const id = String(filters.id);
            update(id, filters.ws_id, values);
            const error = refusal(id);
            if (error) return { data: null, error };
            const matches = rows.filter((item) =>
              Object.entries(filters).every(
                ([column, value]) => item[column as keyof typeof item] === value
              )
            );
            for (const item of matches) Object.assign(item, values);
            return { data: matches.map((item) => ({ id: item.id })), error };
          },
        };
        return query;
      },
    }),
  });
  const response = POST(
    new NextRequest(
      `https://calendar.test/api/${WS_ID}/calendar/auto-schedule?stream=false`,
      {
        method: 'POST',
        headers: { 'x-internal-trigger-secret-key': 'synthetic' },
      }
    ),
    { params: Promise.resolve({ wsId: WS_ID }) }
  );
  return { response, update };
}

describe('the automatic schedule of a workspace', () => {
  const logs: unknown[][] = [];

  beforeEach(() => {
    vi.stubEnv('INTERNAL_TRIGGER_SECRET_KEY', 'synthetic');
    logs.length = 0;
    const log = (...args: unknown[]) => logs.push(args);
    vi.stubGlobal('console', { ...console, log, warn: log, error: log });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('writes the times of each event and nothing else', async () => {
    const { response, update } = schedule([
      row('event-1', STORED_TITLE, true),
      row('event-2', 'Planning', false),
    ]);
    expect((await response).status).toBe(200);
    expect(update.mock.calls.map(([id]) => id).sort()).toEqual([
      'event-1',
      'event-2',
    ]);
    for (const [, wsId, values] of update.mock.calls) {
      expect(wsId).toBe(WS_ID);
      expect(Object.keys(values).sort()).toEqual(['end_at', 'start_at']);
    }
  });

  it('keeps titles out of the logs', async () => {
    const { response } = schedule([
      row('event-1', STORED_TITLE, true),
      row('event-2', 'Planning', false),
    ]);
    await response;
    const written = JSON.stringify(logs);
    expect(written).toContain('Scheduling complete');
    expect(written).not.toContain('Planning');
    expect(written).not.toContain(STORED_TITLE);
  });

  it('leaves an event without a title alone', async () => {
    const { response, update } = schedule([row('event-1', '', false)]);
    expect((await response).status).toBe(200);
    expect(update).not.toHaveBeenCalled();
  });

  it('writes nothing when the schedule names another event', async () => {
    mocks.schedule.mockReturnValueOnce({
      events: [
        {
          id: 'event-9',
          name: 'event-9',
          range: { start, end: start.add(1, 'hour') },
          taskId: 'event-1',
        },
      ],
      logs: [],
    });
    const { response, update } = schedule([row('event-1', 'Planning', false)]);
    expect((await response).status).toBe(500);
    expect(update).not.toHaveBeenCalled();
  });

  it('finishes a schedule that failed midway when it runs again', async () => {
    const rows = Array.from({ length: 45 }, (_, index) =>
      row(`event-${index}`, STORED_TITLE, true)
    );
    const before = rows.map((item) => ({ ...item }));
    const planned = before.map((item, index) => ({
      ...item,
      start_at: start.add(index + 1, 'day').toISOString(),
      end_at: start
        .add(index + 1, 'day')
        .add(1, 'hour')
        .toISOString(),
    }));
    const plan = {
      events: planned.map(({ id, start_at, end_at }) => ({
        id,
        name: id,
        range: { start: dayjs(start_at), end: dayjs(end_at) },
        taskId: id,
      })),
      logs: [],
    };
    mocks.schedule.mockReturnValueOnce(plan).mockReturnValueOnce(plan);

    // The second group of 20 has one failure, so the third is not started.
    const first = schedule(rows, (id) =>
      id === 'event-25' ? new Error('no connection') : null
    );
    expect((await first.response).status).toBe(500);
    expect(rows).toEqual([
      ...planned.slice(0, 25),
      ...before.slice(25, 26),
      ...planned.slice(26, 40),
      ...before.slice(40),
    ]);

    const second = schedule(rows);
    expect((await second.response).status).toBe(200);
    expect(second.update).toHaveBeenCalledTimes(45);
    expect(rows).toEqual(planned);
  });

  /** Moves every event to the next day. */
  const nextDay = (rows: ReturnType<typeof row>[]) => ({
    events: rows.map(({ id, start_at, end_at }) => ({
      id,
      name: id,
      range: {
        start: dayjs(start_at).add(1, 'day'),
        end: dayjs(end_at).add(1, 'day'),
      },
      taskId: id,
    })),
    logs: [],
  });

  it.each(['40001', 'PT409'])(
    'saves the later groups when the database guards one event (%s)',
    async (code) => {
      const rows = Array.from({ length: 45 }, (_, index) =>
        row(`event-${index}`, STORED_TITLE, true)
      );
      const plan = nextDay(rows);
      mocks.schedule.mockReturnValueOnce(plan);

      const { response } = schedule(rows, (id) =>
        id === 'event-5'
          ? {
              code,
              message: 'Google event requires operation generation guard',
            }
          : null
      );

      expect((await response).status).toBe(200);
      for (const [index, { range }] of plan.events.entries())
        expect(rows[index]?.start_at).toBe(
          index === 5 ? start.toISOString() : range.start.toISOString()
        );
    }
  );

  it.each([
    ['40001', 'could not serialize access'],
    ['PT409', 'Another record changed'],
    ['42501', 'Google event requires operation generation guard'],
  ])('still fails on other refused writes (%s, %s)', async (code, message) => {
    const rows = [row('event-1', 'Planning', false)];
    mocks.schedule.mockReturnValueOnce(nextDay(rows));
    const { response } = schedule(rows, () => ({ code, message }));
    expect((await response).status).toBe(500);
  });

  it.each([
    ['locked', { locked: true }],
    ['moved', { start_at: start.add(5, 'minute').toISOString() }],
    ['made longer', { end_at: start.add(2, 'hour').toISOString() }],
  ])('leaves an event alone that was %s during the run', async (_, edit) => {
    const rows = [
      row('event-1', 'Planning', false),
      row('event-2', 'Review', false),
    ];
    mocks.schedule.mockReturnValueOnce(nextDay(rows));
    const edited = { ...rows[0], ...edit };
    const { response } = schedule(
      rows,
      () => null,
      () => Object.assign(rows[0] ?? {}, edit)
    );
    expect((await response).status).toBe(200);
    expect(rows[0]).toEqual(edited);
    expect(rows[1]?.start_at).toBe(start.add(1, 'day').toISOString());
  });
});
