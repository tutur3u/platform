// @vitest-environment node

import {
  STANDARD_TUTORING_POLICY,
  serializeTutoringPolicyConfigRows,
} from '@tuturuuu/internal-api/tutoring-policy';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Synthetic workspace; no real workspace data is read.
const wsId = '0b8f6a4e-3c1d-4e2f-9a7b-5c6d7e8f9a0b';
const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  resolveAccess: vi.fn(),
}));

let attendanceRows: unknown[] = [];
let reservedRows: unknown[] = [];
let configRows: unknown[] = [];
let preferenceRows: unknown[] = [];
let preferenceError: unknown = null;

const preferences = () => preferenceRows;

function chain(rows: () => unknown[]) {
  const self: Record<string, unknown> = {};
  for (const method of [
    'select',
    'eq',
    'in',
    'gte',
    'lt',
    'neq',
    'or',
    'like',
    'order',
    'limit',
    'range',
  ])
    self[method] = () => self;
  self.then = (
    resolve: (value: unknown) => unknown,
    reject: (error: unknown) => unknown
  ) =>
    Promise.resolve(
      rows === preferences
        ? {
            data: preferenceError ? [] : preferenceRows,
            error: preferenceError,
          }
        : { data: rows(), error: null }
    ).then(resolve, reject);
  return self;
}

vi.mock('next/server', () => ({ NextResponse: { json: Response.json } }));
vi.mock('@/legacy-api-routes/head', () => ({
  createLegacyGetHandler: (handler: unknown) => handler,
  createLegacyHeadHandler: () => async () => new Response(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock('@/lib/tutoring/route-access', () => ({
  resolveTutoringRouteAccess: mocks.resolveAccess,
}));

type Item = {
  student_user_id: string;
  reason_type: string;
  available_weekdays?: number[];
};

async function queue() {
  const { GET } = await import('./route');
  const response = await GET(
    new Request(`http://localhost/api/v1/workspaces/${wsId}/tutoring/queue`),
    { params: Promise.resolve({ wsId }) }
  );
  if (!response) throw new Error('Tutoring queue returned no response');
  return ((await response.json()).data ?? []) as Item[];
}

const absent = (user_id: string, date: string) => ({
  group_id: 'group',
  user_id,
  date,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-20T05:00:00Z'));
  attendanceRows = [absent('skip', '2026-11-18'), absent('keep', '2026-11-18')];
  reservedRows = [];
  configRows = serializeTutoringPolicyConfigRows(STANDARD_TUTORING_POLICY);
  preferenceRows = [
    {
      user_id: 'skip',
      campus_label: null,
      available_weekdays: [],
      skip_absence_make_up: true,
      note: null,
    },
    {
      user_id: 'keep',
      campus_label: 'CS2',
      available_weekdays: [6, 3],
      skip_absence_make_up: false,
      note: null,
    },
  ];
  preferenceError = null;
  mocks.resolveAccess.mockResolvedValue({
    normalizedWsId: wsId,
    permissions: { withoutPermission: () => false },
  });
  mocks.createAdminClient.mockResolvedValue({
    from: (name: string) => {
      if (name === 'user_group_attendance') return chain(() => attendanceRows);
      if (name === 'user_feedbacks') return chain(() => []);
      if (name === 'workspace_user_groups_users')
        return chain(() => attendanceRows);
      if (name === 'workspace_configs') return chain(() => configRows);
      throw new Error(`Unexpected table ${name}`);
    },
    schema: () => ({
      from: (name: string) =>
        name === 'workspace_tutoring_learner_preferences'
          ? chain(preferences)
          : chain(() =>
              name === 'workspace_tutoring_sessions' ? reservedRows : []
            ),
    }),
  });
});

afterEach(() => vi.useRealTimers());

describe('tutoring queue learner preferences', () => {
  it('leaves out absences of a learner who needs no make-up', async () => {
    expect(await queue()).toEqual([
      expect.objectContaining({
        student_user_id: 'keep',
        reason_type: 'ABSENT_RECOVERY',
        available_weekdays: [3, 6],
      }),
    ]);
  });

  it('falls back to class-level behaviour before the table exists', async () => {
    preferenceError = { code: 'PGRST205', message: 'missing' };
    const items = await queue();
    expect(items.map((item) => item.student_user_id).sort()).toEqual([
      'keep',
      'skip',
    ]);
    expect(items.every((item) => !item.available_weekdays)).toBe(true);
  });

  it('keeps the queue when the preferences read fails', async () => {
    preferenceError = { code: '500', message: 'boom' };
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await queue()).toHaveLength(2);
    logged.mockRestore();
  });
});
