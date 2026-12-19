import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  events: {
    get: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
    instances: vi.fn(),
  },
  resolveSource: vi.fn(),
  sagaMode: vi.fn(() => false),
}));

vi.mock('@tuturuuu/google', () => ({
  google: { calendar: () => ({ events: mocks.events }) },
}));
vi.mock('./provider-writes', () => ({ createGoogleAuthClient: () => ({}) }));
vi.mock('./source-resolver', () => ({
  resolveCalendarSourceForEvent: mocks.resolveSource,
}));
vi.mock('./google-color-operations/route-handlers', () => ({
  googleColorOperationModeEnabled: mocks.sagaMode,
}));
vi.mock('./google-color-operations/provider-saga-routes', () => ({
  unsupportedProviderSaga: () =>
    Response.json(
      { code: 'CALENDAR_MUTATION_RECOVERY_UNAVAILABLE' },
      { status: 409 }
    ),
}));

import { seriesDelete } from './google-series-delete-route';

const MASTER = 'abc123master';
const WS = 'ws-1';

function syncedRow(id: string, instance: string, extra = {}) {
  return {
    id,
    provider: 'google',
    start_at: '2026-12-19T07:30:00Z',
    google_event_id: `${MASTER}_${instance}`,
    external_event_id: `${MASTER}_${instance}`,
    external_calendar_id: 'primary',
    google_calendar_id: 'primary',
    scheduling_metadata: null,
    ...extra,
  };
}

const event = syncedRow('cut', '20261219T073000Z');
const rows = [
  syncedRow('before', '20261212T073000Z'),
  event,
  syncedRow('after', '20261226T073000Z'),
];

function supabase(options: { deleteError?: unknown } = {}) {
  const calls: Record<string, unknown[]> = {};
  const read: any = {
    select: vi.fn(() => read),
    eq: vi.fn(() => read),
    or: vi.fn((filter: string) => {
      calls.or = [filter];
      return read;
    }),
    order: vi.fn(() => read),
    range: vi.fn(async () => ({ data: rows, error: null })),
  };
  const remove: any = {
    eq: vi.fn(() => remove),
    in: vi.fn(async (_column: string, ids: string[]) => {
      if (options.deleteError) return { error: options.deleteError };
      calls.deleted = ids;
      return { error: null };
    }),
  };
  const from = vi.fn(() => ({ ...read, delete: () => remove }));
  return { client: { from }, calls, from };
}

function request(scope?: string) {
  return new Request(
    `https://calendar.test/events/cut${scope ? `?scope=${scope}` : ''}`,
    { method: 'DELETE' }
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolveSource.mockResolvedValue({
    provider: 'google',
    accessToken: 'token',
  });
  mocks.events.get.mockResolvedValue({
    data: {
      id: MASTER,
      etag: '"e"',
      start: { dateTime: '2026-11-07T07:30:00Z' },
      recurrence: ['RRULE:FREQ=WEEKLY'],
    },
  });
  mocks.events.patch.mockResolvedValue({ data: {} });
  mocks.events.delete.mockResolvedValue({ data: {} });
  mocks.events.instances.mockResolvedValue({ data: { items: [] } });
});

describe('seriesDelete', () => {
  it('leaves the default single-occurrence delete to the route', async () => {
    const db = supabase();
    for (const scope of [undefined, 'this'])
      expect(
        await seriesDelete(
          request(scope),
          { sbAdmin: db.client, wsId: WS, userId: 'u' },
          event,
          null
        )
      ).toBeNull();
    expect(db.from).not.toHaveBeenCalled();
    expect(mocks.events.delete).not.toHaveBeenCalled();
  });

  it('rejects an unknown scope before any write', async () => {
    const db = supabase();
    const response = await seriesDelete(
      request('bogus'),
      { sbAdmin: db.client, wsId: WS, userId: 'u' },
      event,
      null
    );
    expect(response?.status).toBe(400);
    expect(mocks.resolveSource).not.toHaveBeenCalled();
  });

  it('refuses series scopes for a non-recurring event', async () => {
    const db = supabase();
    const response = await seriesDelete(
      request('all'),
      { sbAdmin: db.client, wsId: WS, userId: 'u' },
      { ...event, google_event_id: 'single', external_event_id: 'single' },
      null
    );
    expect(response?.status).toBe(422);
    expect(mocks.events.delete).not.toHaveBeenCalled();
  });

  it('all deletes the Google master and every local row of the series', async () => {
    const db = supabase();
    const response = await seriesDelete(
      request('all'),
      { sbAdmin: db.client, wsId: WS, userId: 'u' },
      event,
      null
    );
    expect(response?.status).toBe(200);
    expect(await response?.json()).toMatchObject({
      scope: 'all',
      deletedCount: 3,
    });
    expect(mocks.events.delete).toHaveBeenCalledWith(
      expect.objectContaining({ eventId: MASTER })
    );
    expect(db.calls.or?.[0]).toContain(`google_event_id.like.${MASTER}*`);
    expect([...(db.calls.deleted ?? [])].sort()).toEqual([
      'after',
      'before',
      'cut',
    ]);
  });

  it('future trims Google and deletes local rows from the cut', async () => {
    const db = supabase();
    const response = await seriesDelete(
      request('future'),
      { sbAdmin: db.client, wsId: WS, userId: 'u' },
      event,
      null
    );
    expect(await response?.json()).toMatchObject({
      scope: 'future',
      cutoff: '2026-12-19T07:30:00.000Z',
    });
    expect(mocks.events.patch).toHaveBeenCalledTimes(1);
    expect([...(db.calls.deleted ?? [])].sort()).toEqual(['after', 'cut']);
  });

  it('keeps local rows when Google refuses the change', async () => {
    const db = supabase();
    mocks.events.delete.mockRejectedValue(
      Object.assign(new Error('nope'), { code: 403 })
    );
    const response = await seriesDelete(
      request('all'),
      { sbAdmin: db.client, wsId: WS, userId: 'u' },
      event,
      null
    );
    expect(response?.status).toBe(502);
    expect(db.calls.deleted).toBeUndefined();
  });

  it('maps a concurrent Google change to 409', async () => {
    const db = supabase();
    mocks.events.patch.mockRejectedValue(
      Object.assign(new Error('precondition'), { code: 412 })
    );
    const response = await seriesDelete(
      request('future'),
      { sbAdmin: db.client, wsId: WS, userId: 'u' },
      event,
      null
    );
    expect(response?.status).toBe(409);
    expect(db.calls.deleted).toBeUndefined();
  });

  it('refuses a source without Google credentials', async () => {
    const db = supabase();
    mocks.resolveSource.mockResolvedValue({ provider: 'tuturuuu' });
    const response = await seriesDelete(
      request('all'),
      { sbAdmin: db.client, wsId: WS, userId: 'u' },
      event,
      null
    );
    expect(response?.status).toBe(400);
    expect(mocks.events.delete).not.toHaveBeenCalled();
  });

  it.each([
    ['recoverable Google operations are enabled', true, null],
    ['a retained generation exists', false, { operationId: 'op-1' }],
  ])('refuses series scopes while %s', async (_label, saga, retained) => {
    const db = supabase();
    mocks.sagaMode.mockReturnValue(saga);
    const response = await seriesDelete(
      request('all'),
      { sbAdmin: db.client, wsId: WS, userId: 'u' },
      event,
      retained
    );
    mocks.sagaMode.mockReturnValue(false);
    expect(response?.status).toBe(409);
    expect(mocks.resolveSource).not.toHaveBeenCalled();
    expect(mocks.events.delete).not.toHaveBeenCalled();
    expect(db.from).not.toHaveBeenCalled();
  });

  it('a series Google cannot find leaves every local row', async () => {
    const db = supabase();
    mocks.events.get.mockRejectedValue(
      Object.assign(new Error('missing'), { code: 404 })
    );
    const response = await seriesDelete(
      request('future'),
      { sbAdmin: db.client, wsId: WS, userId: 'u' },
      event,
      null
    );
    expect(response?.status).toBe(409);
    expect(await response?.json()).toMatchObject({ code: 'SERIES_NOT_FOUND' });
    expect(db.from).not.toHaveBeenCalled();
  });

  it('reports a local cleanup failure after Google succeeded as deferred', async () => {
    const db = supabase({ deleteError: { code: '57014' } });
    const response = await seriesDelete(
      request('all'),
      { sbAdmin: db.client, wsId: WS, userId: 'u' },
      event,
      null
    );
    expect(response?.status).toBe(200);
    expect(await response?.json()).toMatchObject({
      scope: 'all',
      localCleanup: 'deferred',
    });
    expect(mocks.events.delete).toHaveBeenCalledTimes(1);
  });
});
