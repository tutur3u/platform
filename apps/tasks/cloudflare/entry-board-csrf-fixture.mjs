// Emitted-Worker regression harness: a signed-in visitor opening
// `https://tuturuuu.com/tasks/<teamWsId>/tasks` or `/boards` on a team
// workspace with zero boards provisions the entry board and localizes its
// default lists directly under the verified user session, stays idempotent on
// reload and concurrent requests, and keeps refusing cross-origin / null /
// missing-Origin / spoofed-Host browser POSTs with 403 CSRF_REJECTED.
import assert from 'node:assert/strict';

const APEX = 'tuturuuu.com';
const SUPABASE_ORIGIN = 'https://synthetic.supabase.invalid';
export const ACTOR_ID = '11111111-1111-4111-8111-000000000001';
const TEAM_WS_ID = '22222222-2222-4222-8222-222222222222';
const LIST_IDS = [
  '44444444-4444-4444-8444-000000000001',
  '44444444-4444-4444-8444-000000000002',
  '44444444-4444-4444-8444-000000000003',
  '44444444-4444-4444-8444-000000000004',
];

const b64url = (value) =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

export function buildSyntheticSessionCookie() {
  const now = Math.floor(Date.now() / 1000);
  const accessToken = `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({
    sub: ACTOR_ID,
    aud: 'authenticated',
    role: 'authenticated',
    exp: now + 3600,
    iat: now - 60,
    aal: 'aal2',
    email: 'fixture@example.invalid',
  })}.c3ludGhldGlj`;
  const value = `base64-${b64url({
    access_token: accessToken,
    refresh_token: 'synthetic-unused-refresh',
    token_type: 'bearer',
    expires_at: now + 3600,
    expires_in: 3600,
    user: { id: ACTOR_ID, app_metadata: {} },
  })}`;
  return {
    accessToken,
    cookie: `sb-synthetic-auth-token=${value}`,
  };
}

export function postgrestResponse(request, rows) {
  const accept = request.headers.get('accept') ?? '';
  const single = accept.includes('application/vnd.pgrst.object+json');
  const headers = {
    'content-type': 'application/json',
    'content-range':
      rows.length === 0 ? '*/0' : `0-${rows.length - 1}/${rows.length}`,
  };
  if (single) {
    if (rows.length === 0) {
      return Response.json(
        { code: 'PGRST116', message: '0 rows' },
        { status: 406 }
      );
    }
    return new Response(JSON.stringify(rows[0]), { status: 200, headers });
  }
  return new Response(JSON.stringify(rows), { status: 200, headers });
}

export async function runEntryBoardCsrfChecks(startWorker) {
  const { accessToken, cookie } = buildSyntheticSessionCookie();
  const boards = [];
  const lists = [];
  const loopbackMutations = [];
  const unexpectedEgress = [];
  let omitActorMembership = false;
  let worker;

  const handleSupabaseRest = async (request, url) => {
    const table = url.pathname.slice('/rest/v1/'.length);
    if (table === 'workspaces') {
      const select = url.searchParams.get('select') ?? '';
      const workspace = {
        id: TEAM_WS_ID,
        name: 'Team Fixture',
        personal: false,
        creator_id: ACTOR_ID,
        avatar_url: null,
        logo_url: null,
      };
      if (select.includes('actor_membership:workspace_members')) {
        if (!omitActorMembership) {
          workspace.actor_membership =
            url.searchParams.get('actor_membership.user_id') ===
            `eq.${ACTOR_ID}`
              ? [{ user_id: ACTOR_ID }]
              : [];
        }
      } else if (select.includes('workspace_members!inner(')) {
        workspace.workspace_members = [{ user_id: ACTOR_ID }];
      }
      return postgrestResponse(request, [workspace]);
    }
    if (table === 'workspace_members') {
      return postgrestResponse(request, [
        {
          ws_id: TEAM_WS_ID,
          user_id: ACTOR_ID,
          type: 'MEMBER',
        },
      ]);
    }
    if (table === 'workspace_boards') {
      if (request.method === 'POST') {
        const raw = await request.json();
        const row = Array.isArray(raw) ? raw[0] : raw;
        const existing = boards.find((b) => b.id === row.id);
        if (existing) {
          return new Response(JSON.stringify([]), {
            status: 201,
            headers: { 'content-type': 'application/json' },
          });
        }
        const created = {
          id: row.id,
          ws_id: row.ws_id ?? TEAM_WS_ID,
          name: row.name ?? 'Tasks',
          icon: row.icon ?? null,
          template_id: row.template_id ?? null,
          creator_id: row.creator_id ?? ACTOR_ID,
          archived_at: null,
          deleted_at: null,
          created_at: '2026-12-07T00:00:00.000Z',
        };
        boards.push(created);
        lists.push(
          {
            id: LIST_IDS[0],
            board_id: created.id,
            name: 'To Do',
            status: 'not_started',
            position: 0,
            deleted: false,
          },
          {
            id: LIST_IDS[1],
            board_id: created.id,
            name: 'In Progress',
            status: 'active',
            position: 1,
            deleted: false,
          },
          {
            id: LIST_IDS[2],
            board_id: created.id,
            name: 'Done',
            status: 'done',
            position: 2,
            deleted: false,
          },
          {
            id: LIST_IDS[3],
            board_id: created.id,
            name: 'Closed',
            status: 'closed',
            position: 3,
            deleted: false,
          }
        );
        return new Response(JSON.stringify([created]), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        });
      }
      return postgrestResponse(request, boards);
    }
    if (table === 'task_lists') {
      if (request.method === 'PATCH') {
        const idParam = url.searchParams.get('id') ?? '';
        const listId = idParam.startsWith('eq.') ? idParam.slice(3) : '';
        const body = await request.json();
        const target = lists.find((l) => l.id === listId);
        if (target && body.name) target.name = body.name;
        return postgrestResponse(request, target ? [target] : []);
      }
      const idParam = url.searchParams.get('id');
      if (idParam?.startsWith('eq.')) {
        const listId = idParam.slice(3);
        return postgrestResponse(
          request,
          lists.filter((l) => l.id === listId)
        );
      }
      return postgrestResponse(request, lists);
    }
    if (
      table === 'tasks' ||
      table === 'task_board_guest_shares' ||
      table === 'workspace_role_members' ||
      table === 'workspace_default_permissions' ||
      table === 'workspace_configs' ||
      table === 'user_private_details'
    ) {
      return postgrestResponse(request, []);
    }
    if (table === 'users') {
      return postgrestResponse(request, [
        {
          id: ACTOR_ID,
          display_name: 'Fixture User',
          avatar_url: null,
        },
      ]);
    }
    return postgrestResponse(request, []);
  };

  worker = await startWorker({
    bindings: {
      NEXT_PUBLIC_SUPABASE_URL: {
        type: 'plain_text',
        value: SUPABASE_ORIGIN,
      },
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: {
        type: 'plain_text',
        value: 'sb_publishable_synthetic_only',
      },
      SUPABASE_SECRET_KEY: { type: 'plain_text', value: 'fixture-secret' },
      TUTURUUU_APP_COORDINATION_SECRET: {
        type: 'plain_text',
        value: 'fixture-coordination-secret',
      },
      NEXT_PUBLIC_WEB_APP_URL: {
        type: 'plain_text',
        value: `https://${APEX}`,
      },
      NEXT_PUBLIC_APP_URL: {
        type: 'plain_text',
        value: 'https://tasks.tuturuuu.com',
      },
    },
    origin: { secure: true },
    outboundService: async (request) => {
      const url = new URL(request.url);
      if (url.origin === SUPABASE_ORIGIN) {
        if (
          url.pathname === '/auth/v1/user' &&
          request.method === 'GET' &&
          request.headers.get('authorization') === `Bearer ${accessToken}`
        ) {
          return Response.json({
            id: ACTOR_ID,
            aud: 'authenticated',
            role: 'authenticated',
            email: 'fixture@example.invalid',
            app_metadata: { tuturuuu_required_mfa: { required: false } },
            user_metadata: {},
            factors: [],
          });
        }
        if (url.pathname.startsWith('/rest/v1/')) {
          return handleSupabaseRest(request, url);
        }
        if (url.pathname.startsWith('/realtime/')) {
          return new Response(null, { status: 202 });
        }
        return Response.json({ message: 'unhandled' }, { status: 404 });
      }

      if (
        url.origin === `https://${APEX}` &&
        url.pathname.startsWith('/tasks/api/')
      ) {
        if (request.method !== 'GET' && request.method !== 'HEAD') {
          loopbackMutations.push({
            method: request.method,
            pathname: url.pathname,
            origin: request.headers.get('origin'),
          });
        }
        const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
        const body = hasBody ? await request.arrayBuffer() : undefined;
        const forwarded = await worker.fetch(request.url, {
          method: request.method,
          headers: request.headers,
          body,
          redirect: 'manual',
        });
        const responseBody = await forwarded.arrayBuffer();
        return new Response(responseBody, {
          status: forwarded.status,
          headers: forwarded.headers,
        });
      }

      if (
        url.origin === `https://${APEX}` &&
        url.pathname === `/api/workspaces/${TEAM_WS_ID}/invite-status`
      ) {
        return Response.json({ status: 'none', workspace: null });
      }

      if (
        url.origin === `https://${APEX}` &&
        url.pathname.startsWith('/api/v1/workspaces/') &&
        url.pathname.includes('/users/configs/')
      ) {
        return Response.json({ value: null });
      }

      unexpectedEgress.push(`${request.method} ${url.href}`);
      return new Response('Outbound denied by fixture', { status: 401 });
    },
  });

  omitActorMembership = true;
  const deniedEntry = await worker.fetch(
    `https://${APEX}/tasks/${TEAM_WS_ID}/tasks`,
    { headers: { cookie }, redirect: 'manual' }
  );
  assert.equal(deniedEntry.status, 307, 'Missing membership redirects to root');
  assert.match(deniedEntry.headers.get('location') ?? '', /^\/tasks\/?$/u);
  assert.equal(boards.length, 0, 'Missing membership cannot provision a board');
  omitActorMembership = false;

  // 1. Signed-in GET /tasks/<teamWsId>/tasks on a zero-board team workspace.
  const tasksEntry = await worker.fetch(
    `https://${APEX}/tasks/${TEAM_WS_ID}/tasks`,
    {
      headers: {
        cookie,
        'accept-language': 'vi',
        'x-forwarded-host': 'evil.invalid',
      },
      redirect: 'manual',
    }
  );
  const tasksBody = await tasksEntry.text();
  assert.equal(
    tasksEntry.status,
    307,
    `Expected 307 redirect to created entry board, got ${tasksEntry.status}: ${tasksBody}`
  );
  assert.equal(boards.length, 1, 'Entry board must be created once');
  const createdBoardId = boards[0].id;
  assert.equal(
    tasksEntry.headers.get('location'),
    `/tasks/${TEAM_WS_ID}/boards/${createdBoardId}`
  );
  assert.equal(
    loopbackMutations.length,
    0,
    'Server-side entry provisioning must not loop back through browser-facing HTTP mutations'
  );
  assert.deepEqual(
    lists.map((l) => l.name),
    ['Cần làm', 'Đang thực hiện', 'Hoàn thành', 'Đã đóng'],
    'Default lists must be localized directly under the verified user session'
  );

  // 2. Reload on /boards reuses the existing board without creating another.
  const boardsEntry = await worker.fetch(
    `https://${APEX}/tasks/${TEAM_WS_ID}/boards`,
    {
      headers: { cookie },
      redirect: 'manual',
    }
  );
  assert.equal(boardsEntry.status, 307);
  assert.equal(
    boardsEntry.headers.get('location'),
    `/tasks/${TEAM_WS_ID}/boards/${createdBoardId}`
  );
  assert.equal(
    boards.length,
    1,
    'Reloading /boards must not create a second board'
  );

  // 3. Concurrent entry requests on a zero-board workspace stay idempotent.
  boards.length = 0;
  lists.length = 0;
  const [concurrentA, concurrentB] = await Promise.all([
    worker.fetch(`https://${APEX}/tasks/${TEAM_WS_ID}/tasks`, {
      headers: { cookie, 'accept-language': 'en' },
      redirect: 'manual',
    }),
    worker.fetch(`https://${APEX}/tasks/${TEAM_WS_ID}/boards`, {
      headers: { cookie, 'accept-language': 'vi' },
      redirect: 'manual',
    }),
  ]);
  assert.equal(concurrentA.status, 307);
  assert.equal(concurrentB.status, 307);
  assert.equal(
    boards.length,
    1,
    'Concurrent entry requests create at most one board'
  );
  assert.equal(
    concurrentA.headers.get('location'),
    `/tasks/${TEAM_WS_ID}/boards/${boards[0].id}`
  );
  assert.equal(
    concurrentB.headers.get('location'),
    `/tasks/${TEAM_WS_ID}/boards/${boards[0].id}`
  );

  // 4. Direct browser-style POSTs with missing / cross-origin / null Origin
  //    or spoofed X-Forwarded-Host must still be refused with 403 CSRF_REJECTED.
  for (const [label, headers] of [
    ['cross-origin', { cookie, origin: 'https://evil.invalid' }],
    ['null Origin', { cookie, origin: 'null' }],
    ['missing Origin', { cookie }],
    [
      'spoofed X-Forwarded-Host without Origin',
      { cookie, 'x-forwarded-host': 'evil.invalid' },
    ],
    [
      'spoofed X-Forwarded-Host with evil Origin',
      {
        cookie,
        origin: 'https://evil.invalid',
        'x-forwarded-host': 'evil.invalid',
      },
    ],
  ]) {
    const refused = await worker.fetch(
      `https://${APEX}/tasks/api/v1/workspaces/${TEAM_WS_ID}/task-boards`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify({ name: 'Should Be Refused', entry: true }),
        redirect: 'manual',
      }
    );
    assert.equal(refused.status, 403, `${label} must return 403`);
    assert.deepEqual(
      await refused.json(),
      { code: 'CSRF_REJECTED', error: 'Cross-origin request rejected' },
      label
    );
  }

  assert.deepEqual(unexpectedEgress, []);
}
