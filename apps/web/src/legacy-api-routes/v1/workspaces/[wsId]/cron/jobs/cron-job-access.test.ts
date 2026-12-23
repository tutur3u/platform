import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  granted: [] as string[],
  signedIn: true,
  stored: null as Record<string, unknown> | null,
  writes: [] as { kind: string; row?: Record<string, unknown> }[],
  filters: [] as [string, unknown][],
  adminClients: 0,
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/managed-cron/domain-repository', () => ({
  listEnabledManagedCronDomains: async () => ['example.com'],
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: async () =>
    state.signedIn
      ? {
          wsId: 'resolved-ws',
          containsPermission: (permission: string) =>
            state.granted.includes(permission),
          withoutPermission: (permission: string) =>
            !state.granted.includes(permission),
        }
      : null,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => {
    state.adminClients += 1;
    const result = () => ({ data: state.stored, error: null });
    const query: Record<string, unknown> = {
      select: () => query,
      order: async () => ({ data: [state.stored], error: null }),
      single: async () => result(),
      maybeSingle: async () => result(),
      eq: (column: string, value: unknown) => {
        state.filters.push([column, value]);
        return query;
      },
      insert: async (row: Record<string, unknown>) => {
        state.writes.push({ kind: 'insert', row });
        return { error: null };
      },
      update: (row: Record<string, unknown>) => {
        state.writes.push({ kind: 'update', row });
        return query;
      },
      delete: () => {
        state.writes.push({ kind: 'delete' });
        return query;
      },
    };
    return { from: () => query };
  },
}));

import { DELETE, GET as getOne, PUT } from './[jobId]/route';
import { GET as getList, POST } from './route';

const endpoint = 'https://hooks.example.com/run';
const saved = {
  name: 'Synthetic job',
  schedule: '0 0 * * *',
  endpoint_url: endpoint,
};
const request = (body?: unknown) =>
  new Request('https://example.com', {
    ...(body ? { method: 'PUT', body: JSON.stringify(body) } : {}),
  });
const list = { params: Promise.resolve({ wsId: 'ws' }) };
const one = { params: Promise.resolve({ wsId: 'ws', jobId: 'job-1' }) };
const put = (body: unknown) => PUT(request(body), one);
const updated = () => state.writes[0]?.row?.headers_config;

describe('workspace cron job routes', () => {
  beforeEach(() => {
    state.granted = ['ai_lab'];
    state.signedIn = true;
    state.writes = [];
    state.filters = [];
    state.adminClients = 0;
    state.stored = {
      id: 'job-1',
      endpoint_url: endpoint,
      headers_config: [
        { name: 'X-Token', secretName: null, value: 'synthetic-value' },
      ],
    };
  });

  it('refuses every method without ai_lab', async () => {
    const calls = () => [
      getList(request(), list),
      POST(request(saved), list),
      getOne(request(), one),
      put(saved),
      DELETE(request(), one),
    ];
    state.granted = ['manage_workspace_secrets'];
    for (const response of await Promise.all(calls()))
      expect(response.status).toBe(403);
    state.signedIn = false;
    for (const response of await Promise.all(calls()))
      expect(response.status).toBe(404);
    expect(state.adminClients).toBe(0);
  });

  it('never returns a stored header value', async () => {
    const bodies = [
      await (await getOne(request(), one)).json(),
      (await (await getList(request(), list)).json())[0],
    ];
    for (const body of bodies) {
      expect(JSON.stringify(body)).not.toContain('synthetic-value');
      expect(body.headers_config).toEqual([
        { name: 'X-Token', secretName: null, hasValue: true },
      ]);
    }
    expect(state.filters).toContainEqual(['ws_id', 'resolved-ws']);
  });

  it('needs manage_workspace_secrets to name a secret', async () => {
    const body = {
      ...saved,
      headers_config: [{ name: 'Authorization', secretName: 'HOOK_TOKEN' }],
    };
    expect((await put(body)).status).toBe(403);
    expect((await POST(request(body), list)).status).toBe(403);
    expect(state.writes).toEqual([]);

    state.granted = ['ai_lab', 'manage_workspace_secrets'];
    expect((await put(body)).status).toBe(200);
    expect((await POST(request(body), list)).status).toBe(200);
    expect(state.writes[1]?.row).toMatchObject({ ws_id: 'resolved-ws' });
  });

  it('keeps an unchanged value for the same endpoint only', async () => {
    const headers_config = [{ name: 'X-Token', keepValue: true }];
    expect((await put({ ...saved, headers_config })).status).toBe(200);
    expect(updated()).toEqual([
      { name: 'X-Token', secretName: null, value: 'synthetic-value' },
    ]);

    state.writes = [];
    for (const endpoint_url of [
      'https://other.example.com/run',
      'https://hooks.example.com/other',
      null,
    ]) {
      const response = await put({ ...saved, endpoint_url, headers_config });
      expect(response.status).toBe(400);
    }
    // A renamed header has no stored value to keep.
    expect(
      (
        await put({
          ...saved,
          headers_config: [{ name: 'X-Other', keepValue: true }],
        })
      ).status
    ).toBe(400);
    expect(state.writes).toEqual([]);
  });

  it('replaces a value, and lets a new endpoint have a new value', async () => {
    const response = await put({
      ...saved,
      endpoint_url: 'https://other.example.com/run',
      headers_config: [{ name: 'X-Token', value: 'replacement' }],
    });
    expect(response.status).toBe(200);
    expect(updated()).toEqual([
      { name: 'X-Token', secretName: null, value: 'replacement' },
    ]);
  });

  it('answers 404 for a job of another workspace', async () => {
    state.stored = null;
    expect((await put(saved)).status).toBe(404);
    expect(state.writes).toEqual([]);
  });
});
