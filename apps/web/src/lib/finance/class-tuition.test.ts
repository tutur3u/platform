import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { listClassTuition } from './class-tuition';

const wsId = 'ws-1';
const classId = 'class-1';

type Row = Record<string, unknown>;
type Call = { table: string; filters: Record<string, unknown> };

let calls: Call[];
let flag: { value: string } | null;
let blockedIds: string[];
let groups: Row[];
let memberships: { user_id: string; group_id: string }[];
let classDates: Row;
let joinedAt: string;
let pending: { user_id: string }[];
let invoices: Row[];

function result(call: Call, single: boolean) {
  const { table, filters } = call;
  if (table === 'workspace_configs') return flag;
  if (table === 'finance_invoices') return invoices;
  if (table === 'workspace_user_groups_users') {
    const ids = filters.group_id as string[];
    return memberships.filter(({ group_id }) => ids.includes(group_id));
  }
  if (table === 'get_pending_invoices_base')
    return pending;
  if (table === 'fetch_workspace_invoice_configs')
    return {
      use_attendance_based: true,
      blocked_pending_group_ids: blockedIds.length ? blockedIds : null,
    };
  if (single)
    return {
      ...classDates,
      roster: ['guest', 'student'].map((user_id) => ({
        user_id,
        created_at: joinedAt,
      })),
    };
  const ids = filters.id as string[];
  return groups.filter(({ id }) => ids.includes(id as string));
}

function query(table: string) {
  const call: Call = { table, filters: {} };
  calls.push(call);
  let single = false;
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'order', 'limit', 'not', 'or', 'gt'])
    builder[method] = () => builder;
  for (const method of ['eq', 'in'])
    builder[method] = (column: string, value: unknown) => {
      call.filters[column] = value;
      return builder;
    };
  builder.overrideTypes = () => builder;
  builder.maybeSingle = builder.single = () => {
    single = true;
    return builder;
  };
  // Supabase builders are thenable.
  builder.then = (resolve: (value: unknown) => unknown) =>
    Promise.resolve({ data: result(call, single), error: null }).then(resolve);
  return builder;
}

const db = {
  from: vi.fn(query),
  rpc: vi.fn(query),
} as unknown as TypedSupabaseClient;

const group = (id: string, overrides: Row = {}) => ({
  id,
  is_guest: true,
  is_course_published: false,
  lessons: [],
  tests: [],
  ...overrides,
});

async function statuses(id = classId) {
  const tuition = await listClassTuition({
    db,
    wsId,
    classId: id,
    scope: { kind: 'administrator' },
    month: '2025-11',
    limit: 20,
  });
  return Object.fromEntries(
    tuition?.data.map(({ contact_id, status }) => [contact_id, status]) ?? []
  );
}

beforeEach(() => {
  calls = [];
  joinedAt = '2025-11-01T00:00:00Z';
  flag = null;
  blockedIds = ['guests'];
  groups = [group('guests')];
  memberships = [{ user_id: 'guest', group_id: 'guests' }];
  classDates = {
    starting_date: null,
    ending_date: null,
    workspace: { timezone: 'auto' },
  };
  pending = [{ user_id: 'guest' }, { user_id: 'student' }];
  invoices = [];
});

describe('class tuition group exclusions', () => {
  it.each([null, { value: 'false' }, { value: '' }])(
    'keeps members of excluded groups pending while the setting is %o',
    async (value) => {
      flag = value;
      await expect(statuses()).resolves.toEqual({
        guest: 'pending',
        student: 'pending',
      });
      expect(calls.map(({ table }) => table)).not.toContain(
        'workspace_user_groups_users'
      );
    }
  );

  it('excludes members of excluded groups when switched on', async () => {
    flag = { value: 'true' };
    await expect(statuses()).resolves.toEqual({
      guest: 'excluded',
      student: 'pending',
    });
  });

  it.each([
    { is_course_published: true },
    { lessons: [{ id: 'lesson' }] },
    { tests: [{ id: 'test' }] },
  ])(
    'keeps members of a protected guest course pending: %o',
    async (overrides) => {
      flag = { value: 'true' };
      groups = [group('guests', overrides)];
      await expect(statuses()).resolves.toEqual({
        guest: 'pending',
        student: 'pending',
      });
    }
  );

  it('excludes members of an ordinary group even when it has content', async () => {
    flag = { value: 'true' };
    groups = [group('guests', { is_guest: false, is_course_published: true })];
    await expect(statuses()).resolves.toMatchObject({ guest: 'excluded' });
  });

  it('reads the setting and groups from the class workspace only', async () => {
    flag = { value: 'true' };
    await statuses();
    const scoped = calls.filter(({ table }) =>
      [
        'workspace_configs',
        'workspace_user_groups',
        'workspace_user_groups_users',
      ].includes(table)
    );
    expect(scoped).toHaveLength(4);
    for (const { filters } of scoped)
      expect(filters.ws_id ?? filters['group.ws_id']).toBe(wsId);
  });

  it('marks every student excluded for an excluded class without reading the setting', async () => {
    blockedIds = [classId];
    await expect(statuses()).resolves.toEqual({
      guest: 'excluded',
      student: 'excluded',
    });
    expect(calls.map(({ table }) => table)).not.toContain('workspace_configs');
  });
});

describe('class start and end days', () => {
  beforeEach(() => {
    blockedIds = [];
    pending = [];
    invoices = [
      {
        customer_id: 'student',
        subscription_months: ['2025-11-01'],
        valid_until: null,
      },
    ];
  });

  it.each([
    ['web form in Vietnam', '2025-10-31T17:00:00+00:00', 'auto'],
    ['Teach and phone app', '2025-11-01T00:00:00+00:00', 'America/New_York'],
    ['web form in Auckland', '2025-10-31T11:00:00+00:00', 'Pacific/Auckland'],
  ])(
    'keeps the last month of a class ending on the 1st: %s',
    async (_, ending_date, timezone) => {
      classDates = {
        starting_date: null,
        ending_date,
        workspace: { timezone },
      };
      await expect(statuses()).resolves.toMatchObject({ student: 'paid' });
    }
  );

  it('leaves out the month after a class ended', async () => {
    classDates = {
      starting_date: null,
      ending_date: '2025-10-30T17:00:00+00:00',
      workspace: { timezone: 'auto' },
    };
    await expect(statuses()).resolves.toMatchObject({
      student: 'no_billable_activity',
    });
  });

  it.each([
    // 31 October in New York is already 1 November in Vietnam.
    ['America/New_York', 'no_billable_activity'],
    ['auto', 'paid'],
  ])(
    'reads the current month in the workspace time zone: %s',
    async (timezone, student) => {
      vi.useFakeTimers({ now: new Date('2025-11-01T01:00:00Z') });
      try {
        joinedAt = '2025-10-01T00:00:00Z';
        classDates = {
          starting_date: null,
          ending_date: null,
          workspace: { timezone },
        };
        await expect(statuses()).resolves.toMatchObject({ student });
      } finally {
        vi.useRealTimers();
      }
    }
  );

  it.each([
    // 21:00 on 30 November in New York is already December in Vietnam.
    ['America/New_York', 'paid'],
    ['auto', 'no_billable_activity'],
  ])(
    'reads the joining month in the workspace time zone: %s',
    async (timezone, student) => {
      joinedAt = '2025-12-01T02:00:00Z';
      classDates = {
        starting_date: null,
        ending_date: null,
        workspace: { timezone },
      };
      await expect(statuses()).resolves.toMatchObject({ student });
    }
  );

  it('leaves out the month before a class starts', async () => {
    classDates = {
      starting_date: '2025-11-30T17:00:00+00:00',
      ending_date: null,
      workspace: { timezone: 'auto' },
    };
    await expect(statuses()).resolves.toMatchObject({
      student: 'no_billable_activity',
    });
  });
});
