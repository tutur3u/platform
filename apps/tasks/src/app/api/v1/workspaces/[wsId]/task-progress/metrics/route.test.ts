import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const METRIC_ID = '00000000-0000-4000-8000-000000000001';

const state = vi.hoisted(() => ({
  permitted: false,
  writes: [] as [string, unknown][],
}));

function builder() {
  const query: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'neq', 'is', 'match']) {
    query[method] = () => query;
  }
  for (const method of ['insert', 'update']) {
    query[method] = (values: unknown) => {
      state.writes.push([method, values]);
      return query;
    };
  }
  const row = { data: { created_by: 'member-1', id: METRIC_ID }, error: null };
  query.single = async () => row;
  query.maybeSingle = async () => row;
  query.error = null;
  return query;
}

vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: async () => ({
    containsPermission: (id: string) =>
      state.permitted && id === 'manage_projects',
  }),
}));

vi.mock('../_utils', async () => {
  const schemas = await vi.importActual<object>('../_schemas');
  return {
    ...schemas,
    ensureDefaultTaskProgressMetrics: vi.fn(),
    isTaskProgressSchemaUnavailableError: () => false,
    logTaskProgressError: vi.fn(),
    parseTaskProgressJson: (request: Request) => request.json(),
    resolveTaskProgressRouteAuth: async () => ({
      sbAdmin: { from: () => builder() },
      user: { id: 'member-1' },
      wsId: 'ws-1',
    }),
    TASK_PROGRESS_METRIC_SELECT: '*',
    taskProgressErrorResponse: (error: string, status = 500) =>
      Response.json({ error }, { status }),
    taskProgressRouteErrorResponse: (error: unknown) =>
      Response.json({ error: String(error) }, { status: 500 }),
  };
});

import { PATCH } from './[metricId]/route';
import { POST } from './route';

const context = {
  params: Promise.resolve({ metricId: METRIC_ID, wsId: 'ws-1' }),
};

function request(method: 'PATCH' | 'POST', body: unknown) {
  return new NextRequest('http://localhost/api', {
    body: JSON.stringify(body),
    method,
  });
}

const send = {
  PATCH: (body: object) => PATCH(request('PATCH', body), context),
  POST: (body: object) =>
    POST(
      request('POST', { name: 'Focus', unit_label: 'minutes', ...body }),
      context
    ),
};

describe('task progress metrics', () => {
  beforeEach(() => {
    state.permitted = false;
    state.writes = [];
  });

  it.each(['POST', 'PATCH'] as const)(
    '%s takes manage_projects to set the workspace default',
    async (method) => {
      expect((await send[method]({ is_default: true })).status).toBe(403);
      expect(state.writes).toEqual([]);

      state.permitted = true;
      expect((await send[method]({ is_default: true })).status).toBe(200);
      expect(state.writes).toHaveLength(2);
      expect(state.writes[0]).toEqual(['update', { is_default: false }]);
    }
  );

  it.each(['POST', 'PATCH'] as const)(
    '%s keeps own metrics open to members',
    async (method) => {
      expect((await send[method]({ name: 'Reading' })).status).toBe(200);
      expect(state.writes).toHaveLength(1);
    }
  );
});
