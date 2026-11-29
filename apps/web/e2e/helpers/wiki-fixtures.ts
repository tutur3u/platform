import { randomUUID } from 'node:crypto';
import {
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  expect,
  type Page,
  type TestInfo,
} from '@playwright/test';
import { DEFAULT_LOCALE, TEST_USER } from './constants';
import {
  e2eClientHeaders,
  e2eClientIpForTest,
  resetAppRateLimitStateForTests,
} from './rate-limits';
import {
  deleteRestRows,
  postRestRow,
  SUPABASE_URL,
  serviceHeaders,
} from './supabase-rest';

/**
 * Fixtures for the Tuturuuu Wiki journeys. Every run creates its own users,
 * workspace and spaces so specs never depend on (or mutate) seeded wiki data.
 * The wiki tables live in the deny-all `private` schema, so fixture rows are
 * written with the service role and the journeys exercise the app as users.
 */

export const ROOT_WORKSPACE_ID = '00000000-0000-0000-0000-000000000000';

export interface WikiActor {
  context: BrowserContext;
  email: string;
  headers: Record<string, string>;
  page: Page;
  userId: string;
}

export interface WikiWorkspaceFixture {
  roleId: string;
  workspaceId: string;
}

export function wikiRunId() {
  return randomUUID().slice(0, 8);
}

/**
 * Signs a fresh local account in through the local E2E dev-session route
 * and returns a browser context carrying its session cookies.
 */
export async function signInWikiActor({
  browser,
  label,
  namespace,
  origin,
  request,
  runId,
  testInfo,
}: {
  browser: Browser;
  label: string;
  namespace: number;
  origin: string;
  request: APIRequestContext;
  runId: string;
  testInfo: TestInfo;
}): Promise<WikiActor> {
  const email = `e2e-wiki-${label}-${runId}@tuturuuu.com`;
  const headers = e2eClientHeaders(e2eClientIpForTest(testInfo, namespace));
  await resetAppRateLimitStateForTests(request, {
    completeOnboarding: true,
    email,
    headers,
    locale: DEFAULT_LOCALE,
  });

  const context = await browser.newContext({ extraHTTPHeaders: headers });
  const page = await context.newPage();
  const session = await context.request.post(`${origin}/api/auth/dev-session`, {
    data: { completeOnboarding: true, email, locale: DEFAULT_LOCALE },
    failOnStatusCode: false,
    headers,
  });
  expect(session.status(), await session.text()).toBe(200);

  const profile = await context.request.get(
    `${origin}/api/v1/users/me/profile`,
    { failOnStatusCode: false, headers }
  );
  expect(profile.status()).toBe(200);
  const { id } = (await profile.json()) as { id?: string };
  expect(id).toEqual(expect.any(String));
  return { context, email, headers, page, userId: id! };
}

/**
 * A non-personal workspace with ENABLE_WIKI on. Default member permissions
 * are removed, so `members` can read workspace-visible spaces but hold no
 * `manage_documents`; `managers` get it through a dedicated role.
 */
export async function createWikiWorkspace(
  request: APIRequestContext,
  {
    managers,
    members = [],
    runId,
  }: { managers: string[]; members?: string[]; runId: string }
): Promise<WikiWorkspaceFixture> {
  const workspaceId = randomUUID();
  const roleId = randomUUID();
  await postRestRow({
    request,
    table: 'workspaces',
    data: {
      creator_id: TEST_USER.id,
      handle: `e2e-wiki-${runId}`,
      id: workspaceId,
      name: `E2E Wiki ${runId}`,
      personal: false,
    },
  });
  const defaults = await request.delete(
    `${SUPABASE_URL}/rest/v1/workspace_default_permissions?ws_id=eq.${workspaceId}`,
    { failOnStatusCode: false, headers: serviceHeaders() }
  );
  expect(defaults.status()).toBe(204);

  await postRestRow({
    request,
    table: 'workspace_members',
    data: [...managers, ...members].map((userId) => ({
      type: 'MEMBER',
      user_id: userId,
      ws_id: workspaceId,
    })),
  });
  await postRestRow({
    request,
    table: 'workspace_roles',
    data: { id: roleId, name: 'Wiki E2E managers', ws_id: workspaceId },
  });
  await postRestRow({
    request,
    table: 'workspace_role_permissions',
    data: {
      enabled: true,
      permission: 'manage_documents',
      role_id: roleId,
      ws_id: workspaceId,
    },
  });
  await postRestRow({
    request,
    table: 'workspace_role_members',
    data: managers.map((userId) => ({ role_id: roleId, user_id: userId })),
  });
  await postRestRow({
    request,
    table: 'workspace_secrets',
    data: { name: 'ENABLE_WIKI', value: 'true', ws_id: workspaceId },
  });
  return { roleId, workspaceId };
}

/** Inserts a space directly (service role) and returns its id. */
export async function insertWikiSpace(
  request: APIRequestContext,
  space: {
    createdBy?: string;
    slug: string;
    title: string;
    visibility: 'workspace' | 'restricted' | 'authenticated';
    wsId: string;
  }
): Promise<string> {
  const response = await request.post(`${SUPABASE_URL}/rest/v1/wiki_spaces`, {
    data: {
      created_by: space.createdBy ?? null,
      slug: space.slug,
      title: space.title,
      visibility: space.visibility,
      ws_id: space.wsId,
    },
    failOnStatusCode: false,
    headers: serviceHeaders({
      prefer: 'return=representation',
      schema: 'private',
    }),
  });
  expect(response.status(), await response.text()).toBe(201);
  const [row] = (await response.json()) as { id: string }[];
  return row!.id;
}

export async function findWikiSpace(
  request: APIRequestContext,
  wsId: string,
  slug: string
): Promise<{ id: string; title: string } | null> {
  const response = await request.get(
    `${SUPABASE_URL}/rest/v1/wiki_spaces?ws_id=eq.${wsId}&slug=eq.${slug}&select=id,title`,
    { failOnStatusCode: false, headers: serviceHeaders({ schema: 'private' }) }
  );
  expect(response.status()).toBe(200);
  const rows = (await response.json()) as { id: string; title: string }[];
  return rows[0] ?? null;
}

/** Inserts a live page row; reads need no revision history. */
export async function insertWikiPage(
  request: APIRequestContext,
  page: { body: string; path: string; spaceId: string; title: string }
) {
  await postRestRow({
    request,
    schema: 'private',
    table: 'wiki_pages',
    data: {
      body_md: page.body,
      path: page.path,
      search_body: page.body,
      search_title: page.title,
      space_id: page.spaceId,
      title: page.title,
    },
  });
}

export async function addWikiSpaceMember(
  request: APIRequestContext,
  member: {
    role: 'viewer' | 'editor' | 'admin';
    spaceId: string;
    userId: string;
  }
) {
  await postRestRow({
    request,
    schema: 'private',
    table: 'wiki_space_members',
    data: {
      role: member.role,
      space_id: member.spaceId,
      user_id: member.userId,
    },
  });
}

export async function deleteWikiSpace(
  request: APIRequestContext,
  spaceId: string
) {
  await deleteRestRows({
    request,
    schema: 'private',
    table: 'wiki_spaces',
    filter: `id=eq.${spaceId}`,
  });
}

/**
 * Removes the run's workspace (cascading its spaces, pages and roles) and
 * deletes the run's auth users. Missing rows are ignored so a failed setup
 * still cleans up whatever it created.
 */
export async function cleanupWikiFixtures(
  request: APIRequestContext,
  {
    actors,
    workspace,
  }: { actors: (WikiActor | undefined)[]; workspace?: WikiWorkspaceFixture }
) {
  if (workspace) {
    for (const table of [
      'workspace_role_members',
      'workspace_role_permissions',
    ]) {
      await deleteRestRows({
        request,
        table,
        filter: `role_id=eq.${workspace.roleId}`,
      });
    }
    await deleteRestRows({
      request,
      table: 'workspaces',
      filter: `id=eq.${workspace.workspaceId}`,
    });
  }
  for (const actor of actors) {
    if (!actor) continue;
    await actor.context.close().catch(() => undefined);
    await request.delete(
      `${SUPABASE_URL}/auth/v1/admin/users/${actor.userId}`,
      {
        failOnStatusCode: false,
        headers: serviceHeaders(),
      }
    );
  }
}

/** API path helper for the wiki routes under one workspace. */
export function wikiApi(origin: string, wsId: string) {
  const base = `${origin}/api/v1/workspaces/${wsId}/wiki`;
  const space = (slug: string) => `${base}/spaces/${encodeURIComponent(slug)}`;
  return {
    spaces: `${base}/spaces`,
    space,
    pages: (slug: string) => `${space(slug)}/pages`,
    page: (slug: string, path: string) =>
      `${space(slug)}/page?path=${encodeURIComponent(path)}`,
    members: (slug: string) => `${space(slug)}/members`,
    search: (q: string) => `${base}/search?q=${encodeURIComponent(q)}`,
  };
}

/** Dashboard path helper mirroring `wikiHref` in the app. */
export function wikiUrl(wsId: string) {
  // The default locale is served without a prefix (`localePrefix: 'as-needed'`),
  // matching the hrefs the wiki renders.
  const base = `/${wsId}/wiki`;
  return {
    base,
    space: (slug: string) => `${base}/${slug}`,
    page: (slug: string, path: string) => `${base}/${slug}/${path}`,
    history: (slug: string, path: string) => `${base}/${slug}/${path}/_history`,
    edit: (slug: string, path: string) => `${base}/${slug}/${path}/_edit`,
  };
}
