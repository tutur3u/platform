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

function result(call: Call, single: boolean) {
  const { table, filters } = call;
  if (table === 'workspace_configs') return flag;
  if (table === 'finance_invoices') return [];
  if (table === 'workspace_user_groups_users') {
    const ids = filters.group_id as string[];
    return memberships.filter(({ group_id }) => ids.includes(group_id));
  }
  if (table === 'get_pending_invoices_base')
    return [{ user_id: 'guest' }, { user_id: 'student' }];
  if (table === 'fetch_workspace_invoice_configs')
    return {
      use_attendance_based: true,
      blocked_pending_group_ids: blockedIds.length ? blockedIds : null,
    };
  if (single)
    return {
      starting_date: null,
      ending_date: null,
      roster: ['guest', 'student'].map((user_id) => ({
        user_id,
        created_at: '2025-11-01T00:00:00Z',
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
  flag = null;
  blockedIds = ['guests'];
  groups = [group('guests')];
  memberships = [{ user_id: 'guest', group_id: 'guests' }];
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
