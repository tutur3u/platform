import { describe, expect, it, vi } from 'vitest';
import {
  deleteGoogleSeriesScope,
  type GoogleSeriesIdentity,
  googleSeriesIdentity,
  parseSeriesDeleteScope,
  seriesRowIdsToDelete,
  trimGoogleRecurrence,
} from './google-series-delete';

const MASTER = 'abc123master';

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'row-1',
    provider: 'google',
    start_at: '2026-12-19T07:30:00Z',
    google_event_id: `${MASTER}_20261219T073000Z`,
    external_event_id: `${MASTER}_20261219T073000Z`,
    external_calendar_id: 'primary',
    google_calendar_id: 'primary',
    scheduling_metadata: {
      google_recurrence: {
        version: 1,
        recurring_event_id: MASTER,
        original_start_time: {
          date_time: '2026-12-19T14:30:00+07:00',
          date: null,
        },
      },
    },
    ...overrides,
  };
}

function fakeCalendar(master: Record<string, unknown> | Error) {
  const events = {
    get: vi.fn(async () => {
      if (master instanceof Error) throw master;
      return { data: master };
    }),
    patch: vi.fn(async (_params: object, _options?: object) => ({
      data: {},
    })),
    delete: vi.fn(async (_params: { eventId: string }) => ({ data: {} })),
    instances: vi.fn(
      async (
        _params: object
      ): Promise<{ data: { items?: unknown[]; nextPageToken?: string } }> => ({
        data: { items: [] },
      })
    ),
  };
  return { calendar: { events } as never, events };
}

const identity: GoogleSeriesIdentity = {
  masterId: MASTER,
  calendarId: 'primary',
  cut: { dateTime: '2026-12-19T14:30:00+07:00' },
};

describe('parseSeriesDeleteScope', () => {
  it.each([
    ['', 'this'],
    ['?scope=this', 'this'],
    ['?scope=future', 'future'],
    ['?scope=all', 'all'],
    ['?scope=everything', null],
  ])('%s -> %s', (query, expected) => {
    expect(
      parseSeriesDeleteScope(new Request(`https://x.test/e/1${query}`))
    ).toBe(expected);
  });
});

describe('googleSeriesIdentity', () => {
  it('reads the master and original start from sync metadata', () => {
    expect(googleSeriesIdentity(row())).toEqual(identity);
  });

  it('falls back to the expanded instance id for rows synced before metadata', () => {
    expect(
      googleSeriesIdentity(row({ scheduling_metadata: { google_color: {} } }))
    ).toEqual({
      masterId: MASTER,
      calendarId: 'primary',
      cut: { dateTime: '2026-12-19T07:30:00Z' },
    });
    expect(
      googleSeriesIdentity(
        row({
          scheduling_metadata: null,
          google_event_id: `${MASTER}_20261219`,
          external_event_id: null,
        })
      )?.cut
    ).toEqual({ date: '2026-12-19' });
  });

  it('accepts split-series and imported ids with underscores', () => {
    const split = 'abc123_R20260105T090000';
    expect(
      googleSeriesIdentity(
        row({
          scheduling_metadata: null,
          google_event_id: `${split}_20261219T073000Z`,
          external_event_id: null,
        })
      )?.masterId
    ).toBe(split);
    expect(
      googleSeriesIdentity(
        row({
          scheduling_metadata: {
            google_recurrence: { recurring_event_id: '_imported1' },
          },
        })
      )?.masterId
    ).toBe('_imported1');
  });

  it('is null for single events, other providers and unsafe ids', () => {
    expect(
      googleSeriesIdentity(
        row({
          scheduling_metadata: null,
          google_event_id: 'single',
          external_event_id: 'single',
        })
      )
    ).toBeNull();
    expect(googleSeriesIdentity(row({ provider: 'microsoft' }))).toBeNull();
    expect(
      googleSeriesIdentity(
        row({
          scheduling_metadata: {
            google_recurrence: { recurring_event_id: 'a,b.or(x)' },
          },
          google_event_id: 'x',
          external_event_id: 'x',
        })
      )
    ).toBeNull();
  });
});

describe('trimGoogleRecurrence', () => {
  it('ends a timed rule one second before the cut, replacing COUNT/UNTIL', () => {
    expect(
      trimGoogleRecurrence(
        [
          'RRULE:FREQ=WEEKLY;BYDAY=SA;COUNT=20',
          'EXDATE;TZID=Asia/Ho_Chi_Minh:20261212T143000',
        ],
        { dateTime: '2026-12-19T14:30:00+07:00' }
      )
    ).toEqual([
      'RRULE:FREQ=WEEKLY;BYDAY=SA;UNTIL=20261219T072959Z',
      'EXDATE;TZID=Asia/Ho_Chi_Minh:20261212T143000',
    ]);
  });

  it('keeps a DATE-valued UNTIL for all-day series and drops later RDATEs', () => {
    expect(
      trimGoogleRecurrence(
        [
          'RRULE:FREQ=DAILY;UNTIL=20270101',
          'RDATE;VALUE=DATE:20261201,20261225',
          'RDATE;VALUE=DATE:20261230',
        ],
        { date: '2026-12-19' }
      )
    ).toEqual(['RRULE:FREQ=DAILY;UNTIL=20261218', 'RDATE;VALUE=DATE:20261201']);
  });

  it('never extends an earlier UNTIL', () => {
    expect(
      trimGoogleRecurrence(['RRULE:FREQ=DAILY;UNTIL=20261210T000000Z'], {
        dateTime: '2026-12-19T07:30:00Z',
      })
    ).toEqual(['RRULE:FREQ=DAILY;UNTIL=20261210T000000Z']);
  });

  it('keeps a UTC RDATE earlier on the cut day', () => {
    expect(
      trimGoogleRecurrence(
        ['RRULE:FREQ=WEEKLY', 'RDATE:20261219T010000Z,20261219T080000Z'],
        { dateTime: '2026-12-19T07:30:00Z' }
      )
    ).toEqual([
      'RRULE:FREQ=WEEKLY;UNTIL=20261219T072959Z',
      'RDATE:20261219T010000Z',
    ]);
  });

  it('returns null without an RRULE', () => {
    expect(
      trimGoogleRecurrence([], { dateTime: '2026-12-19T07:30:00Z' })
    ).toBeNull();
  });
});

describe('deleteGoogleSeriesScope Google mapping', () => {
  const master = {
    id: MASTER,
    etag: '"etag-1"',
    status: 'confirmed',
    start: { dateTime: '2026-11-07T14:30:00+07:00' },
    recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=SA'],
  };

  it('all deletes the series master, never an instance', async () => {
    const { calendar, events } = fakeCalendar(master);
    await expect(
      deleteGoogleSeriesScope({ calendar, identity, scope: 'all' })
    ).resolves.toEqual({ scope: 'all', cutoff: null });
    expect(events.delete).toHaveBeenCalledTimes(1);
    expect(events.delete).toHaveBeenCalledWith({
      calendarId: 'primary',
      eventId: MASTER,
      sendUpdates: 'all',
    });
    expect(events.patch).not.toHaveBeenCalled();
  });

  it('future trims the master rule with If-Match and does not delete the master', async () => {
    const { calendar, events } = fakeCalendar(master);
    const result = await deleteGoogleSeriesScope({
      calendar,
      identity,
      scope: 'future',
    });
    expect(result).toEqual({
      scope: 'future',
      cutoff: '2026-12-19T07:30:00.000Z',
    });
    expect(events.patch).toHaveBeenCalledWith(
      {
        calendarId: 'primary',
        eventId: MASTER,
        sendUpdates: 'all',
        requestBody: {
          recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=SA;UNTIL=20261219T072959Z'],
        },
      },
      { headers: { 'If-Match': '"etag-1"' } }
    );
    expect(events.delete).not.toHaveBeenCalledWith(
      expect.objectContaining({ eventId: MASTER })
    );
  });

  it('future removes modified occurrences left after the cut only', async () => {
    const { calendar, events } = fakeCalendar(master);
    events.instances.mockResolvedValueOnce({
      data: {
        items: [
          {
            id: `${MASTER}_20261226T073000Z`,
            originalStartTime: { dateTime: '2026-12-26T14:30:00+07:00' },
          },
          {
            id: `${MASTER}_20261212T073000Z`,
            originalStartTime: { dateTime: '2026-12-12T14:30:00+07:00' },
          },
        ],
        nextPageToken: 'page-2',
      },
    });
    events.instances.mockResolvedValueOnce({
      data: {
        items: [
          {
            // Moved before the cut, but originally after it.
            id: `${MASTER}_20270102T073000Z`,
            start: { dateTime: '2026-12-18T14:30:00+07:00' },
            originalStartTime: { dateTime: '2027-01-02T14:30:00+07:00' },
          },
        ],
      },
    });
    await deleteGoogleSeriesScope({ calendar, identity, scope: 'future' });
    expect(events.instances).toHaveBeenCalledTimes(2);
    expect(events.instances).toHaveBeenLastCalledWith(
      expect.objectContaining({ pageToken: 'page-2' })
    );
    expect(events.instances.mock.calls[0]?.[0]).not.toHaveProperty('timeMin');
    expect(events.delete.mock.calls.map(([call]) => call.eventId)).toEqual([
      `${MASTER}_20261226T073000Z`,
      `${MASTER}_20270102T073000Z`,
    ]);
  });

  it('future from the first occurrence deletes the whole series', async () => {
    const { calendar, events } = fakeCalendar({
      ...master,
      start: { dateTime: '2026-12-19T14:30:00+07:00' },
    });
    await expect(
      deleteGoogleSeriesScope({ calendar, identity, scope: 'future' })
    ).resolves.toEqual({ scope: 'all', cutoff: null });
    expect(events.patch).not.toHaveBeenCalled();
    expect(events.delete).toHaveBeenCalledWith(
      expect.objectContaining({ eventId: MASTER })
    );
  });

  it('a deleted master (410 or cancelled) keeps the chosen scope without writes', async () => {
    const gone = Object.assign(new Error('gone'), { code: 410 });
    for (const source of [gone, { ...master, status: 'cancelled' }]) {
      const { calendar, events } = fakeCalendar(source);
      await expect(
        deleteGoogleSeriesScope({ calendar, identity, scope: 'future' })
      ).resolves.toEqual({
        scope: 'future',
        cutoff: '2026-12-19T07:30:00.000Z',
      });
      await expect(
        deleteGoogleSeriesScope({ calendar, identity, scope: 'all' })
      ).resolves.toEqual({ scope: 'all', cutoff: null });
      expect(events.patch).not.toHaveBeenCalled();
      expect(events.delete).not.toHaveBeenCalled();
    }
  });

  it('a master Google cannot find changes nothing and asks for a refresh', async () => {
    const missing = Object.assign(new Error('missing'), { code: 404 });
    for (const scope of ['future', 'all'] as const) {
      const { calendar, events } = fakeCalendar(missing);
      await expect(
        deleteGoogleSeriesScope({ calendar, identity, scope })
      ).rejects.toMatchObject({ status: 409, code: 'SERIES_NOT_FOUND' });
      expect(events.patch).not.toHaveBeenCalled();
      expect(events.delete).not.toHaveBeenCalled();
    }
  });

  it('a retry after the rule was trimmed sends no second update', async () => {
    const { calendar, events } = fakeCalendar({
      ...master,
      recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=SA;UNTIL=20261219T072959Z'],
    });
    await expect(
      deleteGoogleSeriesScope({ calendar, identity, scope: 'future' })
    ).resolves.toMatchObject({ scope: 'future' });
    expect(events.patch).not.toHaveBeenCalled();
    expect(events.instances).toHaveBeenCalled();
  });

  it('propagates other provider failures', async () => {
    const { calendar, events } = fakeCalendar(master);
    events.delete.mockRejectedValue(
      Object.assign(new Error('forbidden'), { code: 403 })
    );
    await expect(
      deleteGoogleSeriesScope({ calendar, identity, scope: 'all' })
    ).rejects.toThrow('forbidden');
  });
});

describe('seriesRowIdsToDelete', () => {
  const rows = [
    row({
      id: 'before',
      scheduling_metadata: null,
      google_event_id: `${MASTER}_20261212T073000Z`,
      external_event_id: null,
    }),
    row({ id: 'cut' }),
    row({
      id: 'after',
      scheduling_metadata: null,
      google_event_id: `${MASTER}_20261226T073000Z`,
      external_event_id: null,
    }),
    row({
      id: 'other-calendar',
      external_calendar_id: 'work',
      google_calendar_id: 'work',
    }),
    row({
      id: 'prefix-sibling',
      scheduling_metadata: null,
      google_event_id: `${MASTER}x_20261226T073000Z`,
      external_event_id: null,
    }),
  ];

  it('all selects every row of the same series and calendar', () => {
    expect(seriesRowIdsToDelete(rows, identity, null)).toEqual([
      'before',
      'cut',
      'after',
    ]);
  });

  it('future keeps occurrences before the cut', () => {
    expect(
      seriesRowIdsToDelete(rows, identity, '2026-12-19T07:30:00.000Z')
    ).toEqual(['cut', 'after']);
  });

  it('keeps rows from another connection to the same Google calendar', () => {
    const own = row({ id: 'own', source_calendar_id: 'conn-a' });
    const theirs = row({ id: 'theirs', source_calendar_id: 'conn-b' });
    const legacy = row({ id: 'legacy', source_calendar_id: null });
    expect(
      seriesRowIdsToDelete([own, theirs, legacy], identity, null, 'conn-a')
    ).toEqual(['own', 'legacy']);
  });
});

describe('deleteGoogleSeriesScope guards', () => {
  const base = {
    id: MASTER,
    etag: '"e"',
    status: 'confirmed',
    start: { dateTime: '2026-11-07T14:30:00+07:00' },
  };

  it('refuses future on a COUNT rule with RDATEs instead of lengthening it', async () => {
    const { calendar, events } = fakeCalendar({
      ...base,
      recurrence: ['RRULE:FREQ=DAILY;COUNT=5', 'RDATE:20261219T073000Z'],
    });
    await expect(
      deleteGoogleSeriesScope({ calendar, identity, scope: 'future' })
    ).rejects.toMatchObject({ status: 422 });
    expect(events.patch).not.toHaveBeenCalled();
  });

  it('a failed tail cleanup does not fail the trimmed series', async () => {
    const { calendar, events } = fakeCalendar({
      ...base,
      recurrence: ['RRULE:FREQ=WEEKLY'],
    });
    events.instances.mockRejectedValue(
      Object.assign(new Error('forbidden'), { code: 403 })
    );
    await expect(
      deleteGoogleSeriesScope({ calendar, identity, scope: 'future' })
    ).resolves.toMatchObject({ scope: 'future' });
    expect(events.patch).toHaveBeenCalledTimes(1);
  });
});
