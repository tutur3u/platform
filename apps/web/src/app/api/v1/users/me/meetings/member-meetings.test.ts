import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { describe, expect, it, vi } from 'vitest';
import { loadMemberMeetings } from './member-meetings';

type Row = Record<string, unknown>;

const NOW = Date.parse('2026-12-07T10:00:00.000Z');
const hoursFromNow = (hours: number) =>
  new Date(NOW + hours * 3_600_000).toISOString();

function cell(row: Row, column: string) {
  const [field, key] = column.split('->>');
  const value = row[field as string];
  return key ? (value as Row | null)?.[key] : value;
}

function listOf(raw: string) {
  return raw
    .replace(/^\(|\)$/g, '')
    .split(',')
    .filter(Boolean);
}

/** An in-memory stand-in for the PostgREST filters the loader uses. */
class FakeQuery {
  private predicates: ((row: Row) => boolean)[] = [];
  private sorts: { column: string; ascending: boolean }[] = [];
  private window: [number, number] | null = null;
  private max = Number.POSITIVE_INFINITY;
  private counted = false;

  constructor(
    private readonly rows: Row[],
    private readonly log: { table: string; filters: string[] },
    private readonly failing = false
  ) {}

  select(_columns: string, options?: { count?: string }) {
    this.counted = options?.count === 'exact';
    return this;
  }
  eq(column: string, value: unknown) {
    this.log.filters.push(`eq:${column}:${String(value)}`);
    this.predicates.push((row) => cell(row, column) === value);
    return this;
  }
  in(column: string, values: unknown[]) {
    this.log.filters.push(`in:${column}:${values.join('|')}`);
    this.predicates.push((row) => values.includes(cell(row, column)));
    return this;
  }
  gte(column: string, value: string) {
    this.predicates.push((row) => String(cell(row, column)) >= value);
    return this;
  }
  gt(column: string, value: string) {
    this.predicates.push((row) => String(cell(row, column)) > value);
    return this;
  }
  lt(column: string, value: string) {
    this.predicates.push((row) => String(cell(row, column)) < value);
    return this;
  }
  not(column: string, _operator: string, raw: string) {
    const ids = listOf(raw);
    this.predicates.push((row) => !ids.includes(String(cell(row, column))));
    return this;
  }
  or(expression: string) {
    const [timeClause, idClause] = expression.split(/,(?=id\.in)/);
    const since = (timeClause as string).replace('time.gte.', '');
    const ids = idClause ? listOf(idClause.replace('id.in.', '')) : [];
    this.predicates.push(
      (row) => String(row.time) >= since || ids.includes(String(row.id))
    );
    return this;
  }
  order(column: string, options: { ascending: boolean }) {
    this.sorts.push({ ascending: options.ascending, column });
    return this;
  }
  range(from: number, to: number) {
    this.window = [from, to];
    return this;
  }
  limit(value: number) {
    this.max = value;
    return this;
  }
  then<T>(
    resolve: (value: {
      data: Row[];
      error: { message: string } | null;
      count: number | null;
    }) => T | PromiseLike<T>
  ) {
    if (this.failing)
      return Promise.resolve(
        resolve({
          count: null,
          data: [],
          error: { message: 'failed' } as never,
        })
      );
    let rows = this.rows.filter((row) =>
      this.predicates.every((predicate) => predicate(row))
    );
    const total = rows.length;
    if (this.sorts.length > 0)
      rows = [...rows].sort((a, b) => {
        for (const { column, ascending } of this.sorts) {
          const order = String(a[column]).localeCompare(String(b[column]));
          if (order !== 0) return order * (ascending ? 1 : -1);
        }
        return 0;
      });
    if (this.window) rows = rows.slice(this.window[0], this.window[1] + 1);
    rows = rows.slice(0, this.max);
    return Promise.resolve(
      resolve({ count: this.counted ? total : null, data: rows, error: null })
    );
  }
}

function fakeDatabase(
  tables: Record<string, Row[]>,
  managedWorkspaces: string[] = [],
  failing: { tables?: string[]; permissionRpc?: boolean } = {}
) {
  const queries: { table: string; filters: string[] }[] = [];
  const rpc = vi.fn(
    async (_name: string, args: { p_ws_id: string; p_permission: string }) => ({
      data:
        args.p_permission === 'manage_calendar' &&
        managedWorkspaces.includes(args.p_ws_id),
      error: failing.permissionRpc ? { message: 'rpc failed' } : null,
    })
  );
  const client = {
    from: (table: string) => {
      const log = { filters: [], table } as {
        table: string;
        filters: string[];
      };
      queries.push(log);
      return new FakeQuery(
        tables[table] ?? [],
        log,
        failing.tables?.includes(table)
      );
    },
    rpc,
  } as unknown as TypedSupabaseClient;
  return { client, queries, rpc };
}

const workspace = (id: string, over: Row = {}) => ({
  avatar_url: null,
  deleted: false,
  id,
  name: `Workspace ${id}`,
  personal: false,
  ...over,
});
const membership = (wsId: string, type: string, over: Row = {}) => ({
  type,
  user_id: 'actor',
  workspaces: workspace(wsId, over),
  ws_id: wsId,
});
const meeting = (id: string, wsId: string, time: string) => ({
  created_at: time,
  creator_id: 'someone',
  id,
  name: id,
  time,
  ws_id: wsId,
});

const baseTables = () => ({
  workspace_calendar_events: [] as Row[],
  workspace_meetings: [
    meeting('personal-next', 'ws-personal', hoursFromNow(2)),
    meeting('team-next', 'ws-team', hoursFromNow(1)),
    meeting('stranger-next', 'ws-stranger', hoursFromNow(1)),
    meeting('guest-next', 'ws-guest', hoursFromNow(3)),
    meeting('deleted-next', 'ws-deleted', hoursFromNow(4)),
    meeting('team-past', 'ws-team', hoursFromNow(-30)),
    meeting('stranger-past', 'ws-stranger', hoursFromNow(-31)),
    meeting('guest-past', 'ws-guest', hoursFromNow(-32)),
  ],
  workspace_members: [
    membership('ws-personal', 'MEMBER', { personal: true }),
    membership('ws-team', 'MEMBER'),
    membership('ws-guest', 'GUEST'),
    membership('ws-deleted', 'MEMBER', { deleted: true }),
    { ...membership('ws-stranger', 'MEMBER'), user_id: 'someone-else' },
  ],
});

const load = (
  tables: ReturnType<typeof baseTables>,
  filter: 'upcoming' | 'past',
  managed: string[] = [],
  failing: Parameters<typeof fakeDatabase>[2] = {},
  paging = { page: 1, pageSize: 50 }
) => {
  const database = fakeDatabase(tables, managed, failing);
  return {
    database,
    result: loadMemberMeetings({
      admin: database.client,
      db: database.client,
      filter,
      now: NOW,
      ...paging,
      userId: 'actor',
    }),
  };
};

describe('member meetings scoping', () => {
  it('never returns meetings of non-member, GUEST or deleted workspaces', async () => {
    const { result } = load(baseTables(), 'upcoming');
    const upcoming = await result;
    expect(upcoming.ok && upcoming.meetings.map((m) => m.id)).toEqual([
      'team-next',
      'personal-next',
    ]);

    const past = await load(baseTables(), 'past').result;
    expect(past.ok && past.meetings.map((m) => m.id)).toEqual(['team-past']);
  });

  it('bounds the meeting read by exactly the MEMBER workspace ids', async () => {
    const { database, result } = load(baseTables(), 'upcoming');
    await result;
    const membershipRead = database.queries.find(
      (query) => query.table === 'workspace_members'
    );
    expect(membershipRead?.filters).toEqual([
      'eq:user_id:actor',
      'eq:type:MEMBER',
    ]);
    const meetingReads = database.queries.filter(
      (query) => query.table === 'workspace_meetings'
    );
    expect(meetingReads.length).toBeGreaterThan(0);
    for (const read of meetingReads)
      expect(read.filters).toContain('in:ws_id:ws-personal|ws-team');
  });

  it('returns an empty list without reading meetings when the user has no memberships', async () => {
    const tables = baseTables();
    tables.workspace_members = [];
    const { database, result } = load(tables, 'upcoming');
    expect(await result).toEqual({ meetings: [], ok: true, totalCount: 0 });
    expect(
      database.queries.some((query) => query.table === 'workspace_meetings')
    ).toBe(false);
  });

  it('carries the owning workspace on every row', async () => {
    const result = await load(baseTables(), 'upcoming').result;
    expect(
      result.ok &&
        result.meetings.map((m) => [
          m.ws_id,
          m.workspace.id,
          m.workspace.personal,
        ])
    ).toEqual([
      ['ws-team', 'ws-team', false],
      ['ws-personal', 'ws-personal', true],
    ]);
  });
});

describe('member meetings upcoming and past split', () => {
  const longRunning = () => {
    const tables = baseTables();
    tables.workspace_meetings.push(
      meeting('team-long', 'ws-team', hoursFromNow(-3)),
      meeting('team-ended', 'ws-team', hoursFromNow(-4))
    );
    tables.workspace_calendar_events = [
      {
        end_at: hoursFromNow(1),
        id: 'event-long',
        scheduling_metadata: {
          meeting_id: 'team-long',
          type: 'tuturuuu_meeting',
        },
        start_at: hoursFromNow(-3),
        ws_id: 'ws-team',
      },
      {
        end_at: hoursFromNow(-3),
        id: 'event-ended',
        scheduling_metadata: {
          meeting_id: 'team-ended',
          type: 'tuturuuu_meeting',
        },
        start_at: hoursFromNow(-4),
        ws_id: 'ws-team',
      },
    ];
    return tables;
  };

  it('keeps a Calendar meeting upcoming until its event ends', async () => {
    const upcoming = await load(longRunning(), 'upcoming').result;
    expect(upcoming.ok && upcoming.meetings.map((m) => m.id)).toEqual([
      'team-long',
      'team-next',
      'personal-next',
    ]);
    const past = await load(longRunning(), 'past').result;
    expect(past.ok && past.meetings.map((m) => m.id)).toEqual([
      'team-ended',
      'team-past',
    ]);
  });
});

describe('member meetings Calendar links', () => {
  const withEvents = () => {
    const tables = baseTables();
    tables.workspace_calendar_events = ['personal', 'team'].map((name) => ({
      end_at: hoursFromNow(3),
      id: `event-${name}`,
      scheduling_metadata: {
        meeting_id: `${name}-next`,
        type: 'tuturuuu_meeting',
      },
      start_at: hoursFromNow(2),
      ws_id: `ws-${name}`,
    }));
    return tables;
  };

  it('attaches a Calendar event only where the caller manages the Calendar', async () => {
    const result = await load(withEvents(), 'upcoming', ['ws-team']).result;
    expect(
      result.ok &&
        result.meetings.map((m) => [m.id, m.calendar_event?.id ?? null])
    ).toEqual([
      ['team-next', 'event-team'],
      ['personal-next', null],
    ]);
  });

  it('attaches no Calendar events without the permission anywhere', async () => {
    const { database, result } = load(withEvents(), 'upcoming');
    const upcoming = await result;
    expect(
      upcoming.ok && upcoming.meetings.every((m) => !m.calendar_event)
    ).toBe(true);
    expect(database.rpc).toHaveBeenCalledWith('has_workspace_permission', {
      p_permission: 'manage_calendar',
      p_user_id: 'actor',
      p_ws_id: 'ws-team',
    });
  });
});

describe('member meetings Calendar events from another workspace', () => {
  const planted = (meetingTime: string, plantedEnd: string) => {
    const tables = baseTables();
    // The actor belongs to ws-team and ws-personal. A member of ws-personal
    // plants an event there that names a ws-team meeting.
    tables.workspace_meetings = [
      meeting('team-target', 'ws-team', meetingTime),
      meeting('personal-other', 'ws-personal', hoursFromNow(9)),
    ];
    tables.workspace_calendar_events = [
      {
        end_at: plantedEnd,
        id: 'event-planted',
        scheduling_metadata: {
          meeting_id: 'team-target',
          type: 'tuturuuu_meeting',
        },
        start_at: hoursFromNow(-2),
        ws_id: 'ws-personal',
      },
    ];
    return tables;
  };

  it('never attaches the foreign event to the meeting', async () => {
    const tables = planted(hoursFromNow(5), hoursFromNow(6));
    const result = await load(tables, 'upcoming', ['ws-team', 'ws-personal'])
      .result;
    expect(
      result.ok &&
        result.meetings.map((m) => [m.id, m.calendar_event?.id ?? null])
    ).toEqual([
      ['team-target', null],
      ['personal-other', null],
    ]);
  });

  it('still attaches the meeting own event next to a foreign one', async () => {
    const tables = planted(hoursFromNow(5), hoursFromNow(6));
    tables.workspace_calendar_events.push({
      end_at: hoursFromNow(6),
      id: 'event-own',
      scheduling_metadata: {
        meeting_id: 'team-target',
        type: 'tuturuuu_meeting',
      },
      start_at: hoursFromNow(5),
      ws_id: 'ws-team',
    });
    const result = await load(tables, 'upcoming', ['ws-team']).result;
    expect(
      result.ok &&
        result.meetings
          .filter((m) => m.id === 'team-target')
          .map((m) => m.calendar_event?.id)
    ).toEqual(['event-own']);
  });

  it('does not keep an ended meeting upcoming because of a foreign event', async () => {
    const tables = planted(hoursFromNow(-3), hoursFromNow(48));
    const upcoming = await load(tables, 'upcoming').result;
    expect(upcoming.ok && upcoming.meetings.map((m) => m.id)).toEqual([
      'personal-other',
    ]);
    const past = await load(planted(hoursFromNow(-3), hoursFromNow(48)), 'past')
      .result;
    expect(past.ok && past.meetings.map((m) => m.id)).toEqual(['team-target']);
  });
});

describe('member meetings recent window', () => {
  const recent = () => {
    const tables = baseTables();
    tables.workspace_meetings = [
      meeting('no-event-45m', 'ws-team', hoursFromNow(-0.75)),
      meeting('no-event-90m', 'ws-team', hoursFromNow(-1.5)),
      meeting('short-ended', 'ws-team', hoursFromNow(-0.75)),
      meeting('short-running', 'ws-team', hoursFromNow(-0.25)),
      meeting('bad-end', 'ws-team', hoursFromNow(-0.5)),
    ];
    const event = (id: string, start: number, end: number) => ({
      end_at: hoursFromNow(end),
      id: `event-${id}`,
      scheduling_metadata: { meeting_id: id, type: 'tuturuuu_meeting' },
      start_at: hoursFromNow(start),
      ws_id: 'ws-team',
    });
    tables.workspace_calendar_events = [
      event('short-ended', -0.75, -0.5),
      event('short-running', -0.25, 0.25),
      event('bad-end', -0.5, -0.5),
    ];
    return tables;
  };

  it('ends a Calendar meeting at its Calendar end, even before an hour', async () => {
    const upcoming = await load(recent(), 'upcoming').result;
    expect(upcoming.ok && upcoming.meetings.map((m) => m.id).sort()).toEqual([
      'bad-end',
      'no-event-45m',
      'short-running',
    ]);
    const past = await load(recent(), 'past').result;
    expect(past.ok && past.meetings.map((m) => m.id).sort()).toEqual([
      'no-event-90m',
      'short-ended',
    ]);
  });
});

describe('member meetings ordering and failures', () => {
  it('breaks ties on id so pages neither repeat nor skip a meeting', async () => {
    const tables = baseTables();
    const time = hoursFromNow(2);
    tables.workspace_meetings = ['c', 'a', 'b'].map((id) =>
      meeting(id, 'ws-team', time)
    );
    const ids: string[] = [];
    for (const page of [1, 2, 3]) {
      const result = await load(
        tables,
        'upcoming',
        [],
        {},
        { page, pageSize: 1 }
      ).result;
      if (result.ok) ids.push(...result.meetings.map((m) => m.id));
    }
    expect(ids).toEqual(['a', 'b', 'c']);
  });

  it('fails instead of returning an empty list when memberships cannot be read', async () => {
    const result = await load(baseTables(), 'upcoming', [], {
      tables: ['workspace_members'],
    }).result;
    expect(result).toEqual({ ok: false, reason: 'memberships' });
  });

  it('fails when the meetings cannot be read', async () => {
    const result = await load(baseTables(), 'upcoming', [], {
      tables: ['workspace_meetings'],
    }).result;
    expect(result).toEqual({ ok: false, reason: 'meetings' });
  });

  it('treats a failed permission check as no Calendar access', async () => {
    const tables = baseTables();
    tables.workspace_calendar_events = [
      {
        end_at: hoursFromNow(3),
        id: 'event-team',
        scheduling_metadata: {
          meeting_id: 'team-next',
          type: 'tuturuuu_meeting',
        },
        start_at: hoursFromNow(1),
        ws_id: 'ws-team',
      },
    ];
    const result = await load(tables, 'upcoming', ['ws-team'], {
      permissionRpc: true,
    }).result;
    expect(result.ok && result.meetings.every((m) => !m.calendar_event)).toBe(
      true
    );
  });
});
