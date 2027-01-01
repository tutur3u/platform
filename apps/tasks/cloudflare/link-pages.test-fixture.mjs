// Emitted-Worker browser regression: Chromium opens task links and a public
// board of `https://tuturuuu.com/tasks`, with every request answered by the
// local Worker or a fixture. A task link has to show the task, and a page that
// fails has to show an error page instead of its placeholder.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ACTOR_ID,
  buildSyntheticSessionCookie,
  postgrestResponse,
} from './entry-board-csrf-fixture.mjs';

const SITE = 'https://tuturuuu.com';
const SUPABASE_ORIGIN = 'https://synthetic.supabase.invalid';
const SHARE_CODE = 'FixtureShare';
const BOARD_CODE = 'fixture-board';
const WS_ID = '22222222-2222-4222-8222-222222222222';
const BOARD_ID = '33333333-3333-4333-8333-333333333333';
const LIST_ID = '44444444-4444-4444-8444-000000000001';
const TASK_ID = '55555555-5555-4555-8555-555555555555';
const CREATED_AT = '2026-12-07T00:00:00.000Z';

const binding = (value) => ({ type: 'plain_text', value });

/** The database as the Worker sees it: one workspace, board, list and task. */
function createDatabase() {
  const state = { changes: [], member: false, name: 'Fixture task' };
  const workspace = {
    id: WS_ID,
    name: 'Team Fixture',
    personal: false,
    creator_id: ACTOR_ID,
  };
  const board = {
    id: BOARD_ID,
    name: 'Fixture board',
    ws_id: WS_ID,
    icon: null,
    ticket_prefix: 'FIX',
    created_at: CREATED_AT,
    archived_at: null,
    deleted_at: null,
    workspaces: workspace,
  };
  const list = {
    id: LIST_ID,
    name: 'To Do',
    board_id: BOARD_ID,
    creator_id: ACTOR_ID,
    status: 'not_started',
    color: 'GRAY',
    position: 0,
    archived: false,
    deleted: false,
    created_at: CREATED_AT,
    workspace_boards: board,
  };
  const task = () => ({
    id: TASK_ID,
    name: state.name,
    list_id: LIST_ID,
    display_number: 1,
    created_at: CREATED_AT,
    deleted_at: null,
    task_lists: list,
  });
  const tables = {
    task_board_public_links: () => [{ board_id: BOARD_ID }],
    task_lists: () => [list],
    task_share_links: () => [
      {
        id: '66666666-6666-4666-8666-666666666666',
        task_id: TASK_ID,
        code: SHARE_CODE,
        public_access: 'none',
        requires_invite: true,
        created_at: CREATED_AT,
        tasks: task(),
      },
    ],
    task_shares: () => [{ permission: 'edit' }],
    tasks: () => [task()],
    workspace_boards: () => [board],
    workspace_members: () =>
      state.member ? [{ ws_id: WS_ID, user_id: ACTOR_ID, type: 'MEMBER' }] : [],
    workspaces: () => [workspace],
  };
  return {
    state,
    async answer(request, url) {
      const name = url.pathname.slice('/rest/v1/'.length);
      if (name === 'rpc/update_task_fields_with_actor') {
        const change = await request.json();
        state.changes.push(change);
        state.name = change.p_task_updates.name;
        return postgrestResponse(request, [task()]);
      }
      return postgrestResponse(request, tables[name]?.() ?? []);
    },
  };
}

/** The emitted script of the page that contains `marker`. */
async function pageScript(app, marker) {
  const dir = join(app, 'dist/client/assets');
  const files = (await readdir(dir)).filter((name) =>
    /^content-.*\.js$/u.test(name)
  );
  const found = [];
  for (const file of files)
    if ((await readFile(join(dir, file), 'utf8')).includes(marker))
      found.push(file);
  assert.equal(found.length, 1, `one page script with ${marker}`);
  return found[0];
}

async function messages(app, locale) {
  const file = join(app, `messages/${locale}.json`);
  return JSON.parse(await readFile(file, 'utf8')).common.task_sharing;
}

async function withDeadline(run, ms, message) {
  let timer;
  try {
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message())), ms);
    });
    await Promise.race([run(), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

// A page can still be loading chunks when its assertions finish. Keep the
// Worker alive until Playwright has drained those routes, even on failure.
export async function withRoutedContext(
  context,
  handle,
  check,
  drainMs = 20_000,
  closeMs = 5_000
) {
  const controller = new AbortController();
  const failures = [];
  const pending = new Map();
  const openRequests = () => [...pending.values()].join(', ') || 'none';
  try {
    await context.route('**/*', async (route) => {
      try {
        pending.set(route, new URL(route.request().url()).pathname);
        await handle(route, controller.signal);
      } catch (error) {
        failures.push(error);
        try {
          await route.abort();
        } catch (abortError) {
          failures.push(abortError);
        }
      } finally {
        pending.delete(route);
      }
    });
    await check();
  } catch (error) {
    failures.push(error);
  } finally {
    async function drain() {
      // Once interception stops, no late browser request may reach the network.
      await context.setOffline(true);
      await context.unrouteAll({ behavior: 'wait' });
    }
    try {
      await withDeadline(
        drain,
        drainMs,
        () =>
          `Task route drain timed out after ${drainMs} ms. Open requests: ${openRequests()}.`
      );
    } catch (error) {
      failures.push(error);
      controller.abort();
    }
    try {
      await withDeadline(
        () => context.close(),
        closeMs,
        () =>
          `Task context close timed out after ${closeMs} ms. Open requests: ${openRequests()}.`
      );
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length === 1 && !controller.signal.aborted) throw failures[0];
  if (failures.length) {
    const messages = failures.map((error) => error?.message ?? String(error));
    if (controller.signal.aborted)
      messages.push(
        'Requests cancelled. A later product error may be missing.'
      );
    throw new AggregateError(failures, messages.join('\n'));
  }
}

export async function runLinkPageChecks({ app, browser, startWorker, t }) {
  const { accessToken, cookie } = buildSyntheticSessionCookie();
  const database = createDatabase();
  const worker = await startWorker({
    bindings: {
      NEXT_PUBLIC_SUPABASE_URL: binding(SUPABASE_ORIGIN),
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: binding(
        'sb_publishable_synthetic_only'
      ),
      SUPABASE_SECRET_KEY: binding('fixture-secret'),
      TUTURUUU_APP_COORDINATION_SECRET: binding('fixture-coordination-secret'),
      NEXT_PUBLIC_WEB_APP_URL: binding(SITE),
      NEXT_PUBLIC_APP_URL: binding('https://tasks.tuturuuu.com'),
    },
    origin: { secure: true },
    outboundService: async (request) => {
      const url = new URL(request.url);
      if (url.origin !== SUPABASE_ORIGIN)
        return new Response('Outbound denied by fixture', { status: 401 });
      const user = {
        id: ACTOR_ID,
        aud: 'authenticated',
        role: 'authenticated',
        email: 'fixture@example.invalid',
        email_confirmed_at: CREATED_AT,
        app_metadata: { tuturuuu_required_mfa: { required: false } },
        user_metadata: {},
        factors: [],
      };
      if (url.pathname === '/auth/v1/user')
        return request.headers.get('authorization') === `Bearer ${accessToken}`
          ? Response.json(user)
          : Response.json({ message: 'no session' }, { status: 401 });
      if (url.pathname === `/auth/v1/admin/users/${ACTOR_ID}`)
        return Response.json(user);
      if (url.pathname.startsWith('/rest/v1/'))
        return database.answer(request, url);
      return Response.json({ message: 'unhandled' }, { status: 404 });
    },
  });

  /** Opens `path` as the browser would on the live address. */
  async function withPage(path, { blocked, locale }, check) {
    const context = await browser.newContext({
      locale,
      serviceWorkers: 'block',
    });
    async function handle(route, signal) {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== SITE || !url.pathname.startsWith('/tasks'))
        return route.abort();
      if (blocked && url.pathname.endsWith(`/${blocked}`)) return route.abort();
      const headers = new Headers(request.headers());
      headers.set('cookie', `${cookie}; NEXT_LOCALE=${locale}`);
      const write = !['GET', 'HEAD'].includes(request.method());
      if (write) headers.set('origin', SITE);
      const response = await worker.fetch(url.href, {
        signal,
        method: request.method(),
        headers,
        body: write ? request.postData() : undefined,
        redirect: 'manual',
      });
      const answer = Object.fromEntries(response.headers);
      // The body is decoded already.
      delete answer['content-encoding'];
      delete answer['content-length'];
      return route.fulfill({
        status: response.status,
        headers: answer,
        body: Buffer.from(await response.arrayBuffer()),
      });
    }
    await withRoutedContext(context, handle, async () => {
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      const response = await page.goto(`${SITE}/tasks${path}`, {
        waitUntil: 'load',
      });
      assert.equal(response.status(), 200, `${path} ${locale}`);
      assert.equal(await page.locator('html').getAttribute('lang'), locale);
      await check(page, errors);
    });
  }
  const shows = (page, text) =>
    page.getByText(text, { exact: true }).first().waitFor({ timeout: 15000 });
  const link = `/shared/task/${SHARE_CODE}`;

  for (const locale of ['en', 'vi']) {
    const text = await messages(app, locale);

    await t.test(`${locale}: an editing share shows the task`, async () => {
      database.state.member = false;
      const before = 'Fixture task';
      database.state.name = before;
      await withPage(link, { locale }, async (page, errors) => {
        await shows(page, before);
        await shows(page, text.view_only);
        await shows(page, text.view_here);
        assert.equal(
          await page.locator('input, textarea, [contenteditable=true]').count(),
          0,
          'the page offers nothing to edit'
        );
        const after = `Renamed ${locale}`;
        const status = await page.evaluate(
          async ([url, name]) =>
            (
              await fetch(url, {
                method: 'PATCH',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ name }),
              })
            ).status,
          [`/tasks/api/v1/shared/tasks/${SHARE_CODE}`, after]
        );
        assert.equal(status, 200);
        assert.deepEqual(database.state.changes.at(-1), {
          p_task_id: TASK_ID,
          p_task_updates: { name: after },
          p_actor_user_id: ACTOR_ID,
          p_require_active: true,
        });
        await page.reload();
        await shows(page, after);
        assert.deepEqual(errors, []);
      });
    });

    await t.test(`${locale}: a task that fails to load says so`, async () => {
      const blocked = await pageScript(app, 'task_sharing.view_only');
      for (const member of [true, false]) {
        database.state.member = member;
        await withPage(link, { blocked, locale }, async (page) => {
          await shows(page, text.open_failed);
          const board = page.getByRole('link', { name: text.open_board });
          assert.equal(await board.count(), member ? 1 : 0);
          if (member)
            assert.equal(
              await board.getAttribute('href'),
              `/tasks/${WS_ID}/boards/${BOARD_ID}`
            );
        });
      }
    });

    await t.test(`${locale}: a failing page shows the error page`, async () => {
      // React refuses an object as text, on the server and in the browser.
      database.state.name = { broken: true };
      await withPage(
        `/shared/task-boards/${BOARD_CODE}`,
        { locale },
        async (page) => {
          await page.locator('#ttr-sp-title-error').waitFor({ timeout: 15000 });
        }
      );
    });
  }
}
