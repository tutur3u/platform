// @vitest-environment node
import { withForwardedInternalApiAuth } from '@tuturuuu/internal-api';
import { withBridgeRequest } from '@tuturuuu/start-bridge/request-context';
import { admitMountedMutation } from '@tuturuuu/start-bridge/start/handler';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tasksAppBaseResolver } from '@/runtime/app-base';
import { resolveTaskBoardEntrypoint } from './task-board-entrypoint';

vi.mock('next-intl/server', () => ({
  getTranslations: vi.fn(async ({ locale }: { locale?: string } = {}) => {
    const map: Record<string, string> =
      locale === 'vi'
        ? {
            'ws-tasks.default_board_name': 'Công việc',
            'ws-tasks.default_list_todo': 'Cần làm',
            'ws-tasks.default_list_in_progress': 'Đang làm',
            'ws-tasks.default_list_done': 'Hoàn thành',
            'ws-tasks.default_list_closed': 'Đã đóng',
          }
        : {
            'ws-tasks.default_board_name': 'Tasks',
            'ws-tasks.default_list_todo': 'To Do',
            'ws-tasks.default_list_in_progress': 'In Progress',
            'ws-tasks.default_list_done': 'Done',
            'ws-tasks.default_list_closed': 'Closed',
          };
    return (key: string) => map[key] ?? key;
  }),
}));

const TEAM_WS_ID = '22222222-2222-4222-8222-222222222222';
const ENTRY_BOARD_ID = '33333333-3333-4333-8333-333333333333';
const SESSION_COOKIE =
  'sb-nzamlzqfdwaaxdefwraj-auth-token=base64-eyJhY2Nlc3NfdG9rZW4iOiJmaXh0dXJlIn0';

interface SimulatedStore {
  boards: Array<{ id: string; name: string }>;
  lists: Array<{ id: string; name: string }>;
  postCount: number;
  patchCount: number;
  observedMutations: Array<{
    method: string;
    url: string;
    origin: string | null;
    cookie: string | null;
  }>;
}

function createMountedTasksFetch(store: SimulatedStore): typeof fetch {
  return async (input, init) => {
    const request =
      input instanceof Request
        ? new Request(input, init)
        : new Request(typeof input === 'string' ? input : input.href, init);
    const url = new URL(request.url);

    // Central Web API read for preferred board config.
    if (
      url.origin === 'https://tuturuuu.com' &&
      url.pathname ===
        `/api/v1/workspaces/${TEAM_WS_ID}/users/configs/TASK_DEFAULT_BOARD_ID`
    ) {
      return Response.json({ value: null });
    }

    // Mounted Tasks API (`/tasks/api/...`) goes through the real CSRF check.
    if (
      url.origin === 'https://tuturuuu.com' &&
      url.pathname.startsWith('/tasks/api/')
    ) {
      const appPath = url.pathname.slice('/tasks'.length);
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        store.observedMutations.push({
          method: request.method,
          url: request.url,
          origin: request.headers.get('origin'),
          cookie: request.headers.get('cookie'),
        });
      }

      const refused = admitMountedMutation({
        appPath,
        mode: 'enforce',
        request,
      });
      if (refused) return refused;

      // Require the user's own session cookie (no service-role shortcut).
      if (request.headers.get('cookie') !== SESSION_COOKIE) {
        return Response.json({ error: 'Unauthorized' }, { status: 401 });
      }

      if (
        request.method === 'GET' &&
        appPath === `/api/v1/workspaces/${TEAM_WS_ID}/task-boards`
      ) {
        return Response.json({
          boards: store.boards,
          count: store.boards.length,
        });
      }

      if (
        request.method === 'POST' &&
        appPath === `/api/v1/workspaces/${TEAM_WS_ID}/task-boards`
      ) {
        store.postCount += 1;
        const body = (await request.json()) as {
          name?: string;
          entry?: boolean;
        };
        expect(body.entry).toBe(true);
        const alreadyExists = store.boards.length > 0;
        if (!alreadyExists) {
          store.boards.push({
            id: ENTRY_BOARD_ID,
            name: body.name ?? 'Tasks',
          });
          store.lists = [
            { id: 'list-1', name: 'To Do' },
            { id: 'list-2', name: 'In Progress' },
            { id: 'list-3', name: 'Done' },
            { id: 'list-4', name: 'Closed' },
          ];
        }
        return Response.json(
          { board: store.boards[0], created: !alreadyExists },
          { status: alreadyExists ? 200 : 201 }
        );
      }

      if (
        request.method === 'GET' &&
        appPath ===
          `/api/v1/workspaces/${TEAM_WS_ID}/task-boards/${ENTRY_BOARD_ID}/lists`
      ) {
        return Response.json({ lists: store.lists });
      }

      const listPatchMatch = appPath.match(
        new RegExp(
          `^/api/v1/workspaces/${TEAM_WS_ID}/task-boards/${ENTRY_BOARD_ID}/lists/([^/]+)$`
        )
      );
      if (request.method === 'PATCH' && listPatchMatch) {
        store.patchCount += 1;
        const body = (await request.json()) as { name?: string };
        const target = store.lists.find((l) => l.id === listPatchMatch[1]);
        if (target && body.name) target.name = body.name;
        return Response.json({ list: target ?? null });
      }
    }

    return new Response(`Unexpected URL: ${request.method} ${request.url}`, {
      status: 404,
    });
  };
}

describe('mounted team workspace entry board creation through real CSRF admission', () => {
  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_WEB_APP_URL', 'https://tuturuuu.com');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://tasks.tuturuuu.com');
    // Touch the registered default resolver so Tasks owns its API routes.
    expect(
      tasksAppBaseResolver.owns?.(
        `/api/v1/workspaces/${TEAM_WS_ID}/task-boards`
      )
    ).toBe(true);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('creates the entry board and localizes default lists through real admitMountedMutation with the user session', async () => {
    const store: SimulatedStore = {
      boards: [],
      lists: [],
      postCount: 0,
      patchCount: 0,
      observedMutations: [],
    };
    const fetchImpl = createMountedTasksFetch(store);
    const incomingHeaders = new Headers({
      cookie: SESSION_COOKIE,
      host: 'evil.invalid',
      'x-forwarded-host': 'evil.invalid',
    });
    const incomingRequest = new Request(
      `https://tuturuuu.com/tasks/${TEAM_WS_ID}/tasks`,
      { headers: incomingHeaders }
    );

    const boardId = await withBridgeRequest(
      { request: incomingRequest, appBase: '/tasks' },
      () =>
        resolveTaskBoardEntrypoint(
          TEAM_WS_ID,
          withForwardedInternalApiAuth(incomingHeaders, { fetch: fetchImpl }),
          { locale: 'vi' }
        )
    );

    expect(boardId).toBe(ENTRY_BOARD_ID);
    expect(store.postCount).toBe(1);
    expect(store.patchCount).toBe(4);
    expect(store.lists.map((l) => l.name)).toEqual([
      'Cần làm',
      'Đang làm',
      'Hoàn thành',
      'Đã đóng',
    ]);
    // Every server mutation carried the canonical origin (never spoofed Host)
    // and the user's own session cookie.
    expect(store.observedMutations).toHaveLength(5);
    for (const mutation of store.observedMutations) {
      expect(mutation.origin).toBe('https://tuturuuu.com');
      expect(mutation.cookie).toBe(SESSION_COOKIE);
    }

    // Reloading reuses the existing board without another POST.
    const reloadedId = await withBridgeRequest(
      { request: incomingRequest, appBase: '/tasks' },
      () =>
        resolveTaskBoardEntrypoint(
          TEAM_WS_ID,
          withForwardedInternalApiAuth(incomingHeaders, { fetch: fetchImpl }),
          { locale: 'vi' }
        )
    );
    expect(reloadedId).toBe(ENTRY_BOARD_ID);
    expect(store.postCount).toBe(1);
  });

  it('stays idempotent and bounded under concurrent entry requests on a zero-board team workspace', async () => {
    const store: SimulatedStore = {
      boards: [],
      lists: [],
      postCount: 0,
      patchCount: 0,
      observedMutations: [],
    };
    const fetchImpl = createMountedTasksFetch(store);
    const incomingHeaders = new Headers({ cookie: SESSION_COOKIE });
    const incomingRequest = new Request(
      `https://tuturuuu.com/tasks/${TEAM_WS_ID}/boards`,
      { headers: incomingHeaders }
    );

    const [first, second] = await Promise.all([
      withBridgeRequest({ request: incomingRequest, appBase: '/tasks' }, () =>
        resolveTaskBoardEntrypoint(
          TEAM_WS_ID,
          withForwardedInternalApiAuth(incomingHeaders, { fetch: fetchImpl }),
          { locale: 'en' }
        )
      ),
      withBridgeRequest({ request: incomingRequest, appBase: '/tasks' }, () =>
        resolveTaskBoardEntrypoint(
          TEAM_WS_ID,
          withForwardedInternalApiAuth(incomingHeaders, { fetch: fetchImpl }),
          { locale: 'vi' }
        )
      ),
    ]);

    expect(first).toBe(ENTRY_BOARD_ID);
    expect(second).toBe(ENTRY_BOARD_ID);
    expect(store.boards).toHaveLength(1);
    // Only the creator (`created: true`) renames lists; the follower skips PATCH.
    expect(store.patchCount).toBe(4);
  });

  it.each([
    [
      'cross-origin Origin',
      { cookie: SESSION_COOKIE, origin: 'https://evil.invalid' },
    ],
    ['null Origin', { cookie: SESSION_COOKIE, origin: 'null' }],
    ['missing Origin and Fetch Metadata', { cookie: SESSION_COOKIE }],
    [
      'spoofed Host and X-Forwarded-Host without valid Origin',
      {
        cookie: SESSION_COOKIE,
        host: 'evil.invalid',
        'x-forwarded-host': 'evil.invalid',
      },
    ],
    [
      'spoofed X-Forwarded-Host matching Origin',
      {
        cookie: SESSION_COOKIE,
        origin: 'https://evil.invalid',
        'x-forwarded-host': 'evil.invalid',
      },
    ],
    [
      'cross-site Sec-Fetch-Site',
      {
        cookie: SESSION_COOKIE,
        origin: 'https://tuturuuu.com',
        'sec-fetch-site': 'cross-site',
      },
    ],
  ])(
    'still refuses browser POST with %s through real admitMountedMutation',
    async (_label, headers) => {
      const request = new Request(
        `https://tuturuuu.com/tasks/api/v1/workspaces/${TEAM_WS_ID}/task-boards`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ name: 'Tasks', entry: true }),
        }
      );

      const refused = admitMountedMutation({
        appPath: `/api/v1/workspaces/${TEAM_WS_ID}/task-boards`,
        mode: 'enforce',
        request,
      });

      expect(refused).not.toBeNull();
      expect(refused?.status).toBe(403);
      await expect(refused?.json()).resolves.toEqual({
        code: 'CSRF_REJECTED',
        error: 'Cross-origin request rejected',
      });
    }
  );
});
