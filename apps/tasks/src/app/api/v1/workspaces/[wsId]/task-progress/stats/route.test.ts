import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Entry = { effectiveValue: number; entry_date: string };

const mocks = vi.hoisted(() => ({
  entries: [] as { effectiveValue: number; entry_date: string }[],
  metric: { id: 'metric-1', unit_kind: 'words' },
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: vi.fn(async () => undefined),
}));

vi.mock('../_autonomous', () => ({
  isAutonomousTaskMetric: (metric: { unit_kind: string }) =>
    metric.unit_kind === 'tasks',
  loadAutonomousTaskProgressEntries: vi.fn(async () => mocks.entries),
}));

vi.mock('../_utils', () => ({
  buildEntryQuery: () => ({
    limit: async () => ({ data: mocks.entries, error: null }),
  }),
  ensureDefaultTaskProgressMetrics: vi.fn(async () => undefined),
  isTaskProgressSchemaUnavailableError: () => false,
  logTaskProgressError: vi.fn(),
  resolveTaskProgressRouteAuth: vi.fn(async () => {
    const query: Record<string, unknown> = {
      eq: () => query,
      is: () => query,
      order: vi
        .fn()
        .mockImplementationOnce(() => query)
        .mockImplementation(async () => ({
          data: [mocks.metric],
          error: null,
        })),
      select: () => query,
    };
    return { sbAdmin: { from: () => query }, wsId: 'ws-1' };
  }),
  TASK_PROGRESS_METRIC_SELECT: 'id, unit_kind',
  taskProgressRouteErrorResponse: (error: unknown) => {
    throw error;
  },
  taskProgressSchemaUnavailableResponse: vi.fn(),
  withEffectiveProgressValues: (entries: Entry[]) => entries,
}));

async function loadStats(today?: string) {
  const { GET } = await import('./route');
  const url = new URL('http://localhost/api/stats');
  if (today !== undefined) url.searchParams.set('today', today);
  const response = await GET(
    new Request(url) as never,
    { params: Promise.resolve({ wsId: 'ws-1' }) } as never
  );
  expect(response.status).toBe(200);
  return response.json();
}

const entry = (entry_date: string, effectiveValue: number): Entry => ({
  effectiveValue,
  entry_date,
});

describe('task progress stats route', () => {
  beforeEach(() => {
    mocks.metric = { id: 'metric-1', unit_kind: 'words' };
    mocks.entries = [
      entry('2026-12-16', 100),
      entry('2026-12-21', 3),
      entry('2026-12-22', 5),
      entry('2026-12-23', 7),
    ];
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const at = (now: string) =>
    vi.useFakeTimers({ now: new Date(now), toFake: ['Date'] });

  it('counts the local day before 07:00 in Vietnam', async () => {
    at('2026-12-22T23:00:00.000Z');
    const stats = await loadStats('2026-12-23');

    expect(stats.summary).toMatchObject({
      currentStreak: 3,
      last7Days: 15,
      previous7Days: 100,
      today: 7,
    });
    expect(stats.periods.last7Days).toBe(15);
  });

  it('counts the same day after 07:00 in Vietnam', async () => {
    at('2026-12-23T01:00:00.000Z');
    const { summary } = await loadStats('2026-12-23');

    expect(summary).toMatchObject({
      currentStreak: 3,
      last7Days: 15,
      today: 7,
    });
  });

  it('counts the local day in a zone behind UTC', async () => {
    at('2026-12-23T02:00:00.000Z');
    mocks.entries = [entry('2026-12-21', 3), entry('2026-12-22', 5)];
    const { summary } = await loadStats('2026-12-22');

    expect(summary).toMatchObject({ currentStreak: 2, last7Days: 8, today: 5 });
  });

  it.each([
    undefined,
    '',
    'tomorrow',
    '2026-12-24',
    '2026-12-20',
    '2026-02-30',
    '2026-12-23T00:00:00Z',
  ])('uses the UTC day for %j', async (today) => {
    at('2026-12-22T23:00:00.000Z');
    const { summary } = await loadStats(today);

    expect(summary).toMatchObject({
      currentStreak: 2,
      last7Days: 108,
      today: 5,
    });
  });

  it('keeps the UTC day for progress counted from finished tasks', async () => {
    at('2026-12-22T23:00:00.000Z');
    mocks.metric = { id: 'metric-1', unit_kind: 'tasks' };
    mocks.entries = [entry('2026-12-21', 3), entry('2026-12-22', 5)];
    const { summary } = await loadStats('2026-12-23');

    expect(summary).toMatchObject({ currentStreak: 2, today: 5 });
  });
});
