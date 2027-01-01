import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  normalizeWorkspaceId: vi.fn(),
  resolveAuthenticatedSessionUser: vi.fn(),
  verifyWorkspaceMembershipType: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: mocks.resolveAuthenticatedSessionUser,
}));
vi.mock('@/lib/workspace-helper', () => ({
  normalizeWorkspaceId: mocks.normalizeWorkspaceId,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  verifyWorkspaceMembershipType: mocks.verifyWorkspaceMembershipType,
}));

import { DELETE, GET, PATCH } from './route';

const WS = '00000000-0000-4000-8000-000000000001';
const OTHER_WS = '00000000-0000-4000-8000-000000000002';
const TASK = '00000000-0000-4000-8000-000000000003';
const LINK = '00000000-0000-4000-8000-000000000004';
const USER = '00000000-0000-4000-8000-000000000005';
const URL_BASE = `https://tasks.tuturuuu.com/api/v1/workspaces/${WS}/tasks/${TASK}/share-links`;

type Result = { data: unknown; error: unknown };
type Call = { method: string; args: unknown[] };

let links: Result[];
let calls: Call[];
let taskWsId: string | null;
let sharingEnabled: boolean;

const params = { params: Promise.resolve({ taskId: TASK, wsId: WS }) };
const used = (method: string) => calls.filter((call) => call.method === method);

/** Share links: readable by everyone here, writable with server access only. */
function linkQuery(access: 'server' | 'session') {
  const query: unknown = new Proxy(
    {},
    {
      get(_target, method: string) {
        const next = () => links.shift() ?? { data: null, error: null };
        if (method === 'then')
          return (resolve: (value: Result) => unknown) => resolve(next());
        if (method === 'single' || method === 'maybeSingle')
          return async () => next();
        return (...args: unknown[]) => {
          if (
            access === 'session' &&
            ['delete', 'insert', 'update'].includes(method)
          )
            throw new Error(`Write without server access: ${method}`);
          calls.push({ args, method });
          return query;
        };
      },
    }
  );
  return query;
}

/** The person's own client never reaches `tasks`. */
function sessionClient() {
  return {
    from: (table: string) => {
      if (table !== 'task_share_links')
        throw new Error(`Unexpected table: ${table}`);
      return linkQuery('session');
    },
    rpc: vi.fn(async () => ({ data: sharingEnabled, error: null })),
  };
}

function request(
  method: string,
  init: { body?: unknown; query?: string } = {}
) {
  return new Request(`${URL_BASE}${init.query ?? ''}`, {
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    method,
  }) as never;
}

const all: [string, () => Promise<Response>][] = [
  ['GET', () => GET(request('GET'), params)],
  [
    'PATCH',
    () => PATCH(request('PATCH', { body: { publicAccess: 'none' } }), params),
  ],
  ['DELETE', () => DELETE(request('DELETE', { query: `?id=${LINK}` }), params)],
];

describe('task share link routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    links = [];
    calls = [];
    taskWsId = WS;
    sharingEnabled = true;
    mocks.normalizeWorkspaceId.mockResolvedValue(WS);
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({ ok: true });
    mocks.resolveAuthenticatedSessionUser.mockImplementation(async () => ({
      authError: null,
      supabase: sessionClient(),
      user: { id: USER },
    }));
    const task = {
      select: () => task,
      eq: () => task,
      maybeSingle: async () => ({
        data: taskWsId && {
          id: TASK,
          task_lists: { workspace_boards: { ws_id: taskWsId } },
        },
        error: null,
      }),
    };
    mocks.createAdminClient.mockImplementation(async () => ({
      from: (table: string) => {
        if (table === 'tasks') return task;
        if (table === 'task_share_links') return linkQuery('server');
        throw new Error(`Unexpected table: ${table}`);
      },
    }));
  });

  it.each(all)('%s needs a session', async (_method, send) => {
    mocks.resolveAuthenticatedSessionUser.mockResolvedValue({
      authError: null,
      supabase: null,
      user: null,
    });
    expect((await send()).status).toBe(401);
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it.each(all)('%s refuses someone from outside', async (_method, send) => {
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({ ok: false });
    expect((await send()).status).toBe(403);
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it.each(
    all.flatMap(([method, send]) => [
      [method, 'of another workspace', OTHER_WS, send] as const,
      [method, 'that does not exist', null, send] as const,
    ])
  )('%s answers 404 for a task %s', async (_method, _label, wsId, send) => {
    taskWsId = wsId;
    const response = await send();
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: 'Task not found in this workspace',
    });
    expect(calls).toEqual([]);
  });

  it('returns the stored link to a member', async () => {
    links = [{ data: { id: LINK, task_id: TASK }, error: null }];
    const response = await GET(request('GET'), params);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      shareLink: { id: LINK },
    });
    expect(used('insert')).toEqual([]);
  });

  it('creates a closed link in the name of the member', async () => {
    links = [
      { data: null, error: null },
      { data: { id: LINK }, error: null },
    ];
    const response = await GET(request('GET'), params);
    expect(response.status).toBe(201);
    expect(used('insert')[0]?.args[0]).toMatchObject({
      created_by_user_id: USER,
      public_access: 'none',
      requires_invite: false,
      task_id: TASK,
    });
  });

  it('creates no link while the workspace has sharing switched off', async () => {
    sharingEnabled = false;
    const response = await GET(request('GET'), params);
    expect(response.status).toBe(403);
    expect(used('insert')).toEqual([]);
  });

  it('keeps public links to the internal workspace', async () => {
    links = [{ data: { id: LINK }, error: null }];
    const response = await PATCH(
      request('PATCH', { body: { publicAccess: 'view' } }),
      params
    );
    expect(response.status).toBe(403);
    expect(used('update')).toEqual([]);
  });

  it('changes only the link of the checked task', async () => {
    links = [
      { data: { id: LINK }, error: null },
      { data: { id: LINK, public_access: 'none' }, error: null },
    ];
    const response = await PATCH(
      request('PATCH', { body: { publicAccess: 'none' } }),
      params
    );
    expect(response.status).toBe(200);
    expect(used('update').map((call) => call.args)).toEqual([
      [{ public_access: 'none' }],
    ]);
    expect(
      used('eq')
        .slice(-2)
        .map((call) => call.args)
    ).toEqual([
      ['id', LINK],
      ['task_id', TASK],
    ]);
  });

  it('deletes only the link of the checked task', async () => {
    const response = await DELETE(
      request('DELETE', { query: `?id=${LINK}` }),
      params
    );
    expect(response.status).toBe(200);
    expect(used('eq').map((call) => call.args)).toEqual([
      ['id', LINK],
      ['task_id', TASK],
    ]);
  });
});
