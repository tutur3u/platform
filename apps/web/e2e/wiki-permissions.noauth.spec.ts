import { expect, type Page, test } from '@playwright/test';
import { assertSafeE2EEnvironment } from './helpers/environment';
import { resetDbRateLimits } from './helpers/rate-limits';
import {
  cleanupWikiFixtures,
  createWikiWorkspace,
  signInWikiActor,
  type WikiActor,
  type WikiWorkspaceFixture,
  wikiApi,
  wikiRunId,
  wikiUrl,
} from './helpers/wiki-fixtures';
import { renderedBody } from './helpers/wiki-ui';

/**
 * Space permissions across four viewers:
 * - manager: workspace member with `manage_documents` (creates and shares)
 * - member: workspace member without document permissions
 * - guest: outside the workspace, invited to the restricted space
 * - stranger: outside the workspace with no invitation
 * Missing and unreadable spaces must look identical (404).
 */

const NOT_FOUND_HEADING = /couldn.t find that page/;

async function expectDashboardNotFound(
  page: Page,
  url: string,
  secret: string
) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await expect(
    page.getByRole('heading', { level: 1, name: NOT_FOUND_HEADING })
  ).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(secret)).toHaveCount(0);
}

test.describe('Wiki space permissions', () => {
  test.beforeAll(() => {
    assertSafeE2EEnvironment();
  });

  test('separates workspace members, invited guests and strangers', async ({
    baseURL,
    browser,
    playwright,
    request,
  }, testInfo) => {
    test.setTimeout(240_000);
    const origin = baseURL ?? 'https://tuturuuu.localhost';
    const runId = wikiRunId();
    const team = `team-${runId}`;
    const vault = `vault-${runId}`;
    const teamSecret = `Team note ${runId}`;
    const vaultSecret = `Vault note ${runId}`;
    const actors: (WikiActor | undefined)[] = [];
    let workspace: WikiWorkspaceFixture | undefined;
    const sign = async (label: string, namespace: number) => {
      const actor = await signInWikiActor({
        browser,
        label,
        namespace,
        origin,
        request,
        runId,
        testInfo,
      });
      actors.push(actor);
      return actor;
    };

    try {
      await resetDbRateLimits();
      const manager = await sign('manager', 63);
      const member = await sign('member', 64);
      const guest = await sign('guest', 65);
      const stranger = await sign('stranger', 66);
      workspace = await createWikiWorkspace(request, {
        managers: [manager.userId],
        members: [member.userId],
        runId,
      });
      const api = wikiApi(origin, workspace.workspaceId);
      const href = wikiUrl(workspace.workspaceId);
      const get = (actor: WikiActor, url: string) =>
        actor.context.request.get(url, { failOnStatusCode: false });
      const putPage = (actor: WikiActor, slug: string, body: string) =>
        actor.context.request.put(api.pages(slug), {
          data: { body, path: 'overview', title: 'Overview' },
          failOnStatusCode: false,
        });

      await test.step('manager creates a workspace and a restricted space', async () => {
        for (const [slug, visibility] of [
          [team, 'workspace'],
          [vault, 'restricted'],
        ] as const) {
          const created = await manager.context.request.post(api.spaces, {
            data: { slug, title: `Space ${slug}`, visibility },
            failOnStatusCode: false,
          });
          expect(created.status(), await created.text()).toBe(201);
        }
        expect(
          (await putPage(manager, team, `${teamSecret} v1`)).status()
        ).toBe(201);
        expect((await putPage(manager, team, teamSecret)).status()).toBe(200);
        expect((await putPage(manager, vault, vaultSecret)).status()).toBe(201);

        const invite = await manager.context.request.put(api.members(vault), {
          data: { role: 'viewer', user_id: guest.userId },
          failOnStatusCode: false,
        });
        expect(invite.status(), await invite.text()).toBe(200);
        expect(await invite.json()).toEqual({
          member: { role: 'viewer', user_id: guest.userId },
        });
      });

      await test.step('workspace member reads workspace spaces only', async () => {
        const list = await get(member, api.spaces);
        expect(list.status()).toBe(200);
        const { spaces } = (await list.json()) as {
          spaces: { slug: string }[];
        };
        expect(spaces.map((space) => space.slug)).toEqual([team]);

        expect((await get(member, api.page(team, 'overview'))).status()).toBe(
          200
        );
        expect((await get(member, api.page(vault, 'overview'))).status()).toBe(
          404
        );
        expect((await get(member, api.page(vault, 'missing'))).status()).toBe(
          404
        );
        expect((await putPage(member, team, 'Overwrite')).status()).toBe(403);
        expect((await get(member, api.members(team))).status()).toBe(403);
        const create = await member.context.request.post(api.spaces, {
          data: { slug: `member-${runId}`, title: 'Not allowed' },
          failOnStatusCode: false,
        });
        expect(create.status()).toBe(403);

        const search = await get(member, api.search(runId));
        const { hits } = (await search.json()) as {
          hits: { space_slug: string }[];
        };
        expect(hits.map((hit) => hit.space_slug)).toEqual([team]);
      });

      await test.step('workspace member sees a read-only page and 404 for the vault', async () => {
        const page = member.page;
        await page.goto(href.page(team, 'overview'), {
          waitUntil: 'domcontentloaded',
        });
        await expect(
          page.getByRole('heading', { level: 1, name: 'Overview', exact: true })
        ).toBeVisible({ timeout: 60_000 });
        await expect(renderedBody(page)).toContainText(teamSecret);
        await expect(
          page.getByRole('link', { name: 'History', exact: true })
        ).toBeVisible();
        await expect(
          page.getByRole('link', { name: 'Edit', exact: true })
        ).toHaveCount(0);
        await expect(
          page.getByRole('button', { name: 'Share', exact: true })
        ).toHaveCount(0);

        await page.getByRole('link', { name: 'History', exact: true }).click();
        await expect(
          page.getByRole('heading', {
            level: 1,
            name: 'History of Overview',
            exact: true,
          })
        ).toBeVisible({ timeout: 60_000 });
        await page
          .getByRole('list', { name: 'Revisions' })
          .getByRole('button', { name: /Revision 1/ })
          .click();
        await expect(
          page.getByRole('heading', {
            level: 2,
            name: 'Changes in revision 1',
            exact: true,
          })
        ).toBeVisible();
        await expect(
          page.getByRole('button', { name: 'Restore', exact: true })
        ).toHaveCount(0);
        const deniedRestore = await member.context.request.post(
          `${api.space(team)}/page/restore?path=overview`,
          { data: { base_revision: 2, revision: 1 }, failOnStatusCode: false }
        );
        expect(deniedRestore.status()).toBe(403);

        await page.goto(href.base, { waitUntil: 'domcontentloaded' });
        await expect(
          page.getByRole('heading', { level: 2, name: 'Spaces' })
        ).toBeVisible({
          timeout: 60_000,
        });
        await expect(
          page.getByRole('button', { name: 'New space', exact: true })
        ).toHaveCount(0);
        await expect(
          page.getByText(`Space ${team}`, { exact: true })
        ).toBeVisible();
        await expect(
          page.getByText(`Space ${vault}`, { exact: true })
        ).toHaveCount(0);

        await expectDashboardNotFound(
          page,
          href.page(vault, 'overview'),
          vaultSecret
        );
        await expectDashboardNotFound(
          page,
          href.edit(team, 'overview'),
          teamSecret
        );
      });

      await test.step('invited guest reads the restricted space but cannot write', async () => {
        const read = await get(guest, api.page(vault, 'overview'));
        expect(read.status()).toBe(200);
        expect(((await read.json()) as { body: string }).body).toBe(
          vaultSecret
        );
        expect((await get(guest, api.page(team, 'overview'))).status()).toBe(
          404
        );
        expect((await putPage(guest, vault, 'Overwrite')).status()).toBe(403);
        expect((await get(guest, api.members(vault))).status()).toBe(403);

        await guest.page.goto(href.page(vault, 'overview'), {
          waitUntil: 'domcontentloaded',
        });
        await expect(
          guest.page.getByRole('heading', {
            level: 1,
            name: 'Overview',
            exact: true,
          })
        ).toBeVisible({ timeout: 60_000 });
        await expect(renderedBody(guest.page)).toContainText(vaultSecret);
        await expect(
          guest.page.getByRole('link', { name: 'Edit', exact: true })
        ).toHaveCount(0);
        await expect(
          guest.page.getByRole('button', { name: 'Share', exact: true })
        ).toHaveCount(0);
        await expectDashboardNotFound(
          guest.page,
          href.page(team, 'overview'),
          teamSecret
        );
      });

      await test.step('stranger gets the same 404 for every space and an empty list', async () => {
        for (const slug of [team, vault, `absent-${runId}`]) {
          expect(
            (await get(stranger, api.page(slug, 'overview'))).status()
          ).toBe(404);
          expect((await putPage(stranger, slug, 'Overwrite')).status()).toBe(
            404
          );
        }
        const list = await get(stranger, api.spaces);
        expect(list.status()).toBe(200);
        expect(await list.json()).toEqual({ spaces: [] });
        const create = await stranger.context.request.post(api.spaces, {
          data: { slug: `stranger-${runId}`, title: 'Not allowed' },
          failOnStatusCode: false,
        });
        expect(create.status()).toBe(404);
        await expectDashboardNotFound(
          stranger.page,
          href.page(team, 'overview'),
          teamSecret
        );
      });

      await test.step('signed-out requests are rejected', async () => {
        const anonymous = await playwright.request.newContext({
          ignoreHTTPSErrors: true,
          storageState: { cookies: [], origins: [] },
        });
        try {
          const response = await anonymous.get(api.page(team, 'overview'), {
            failOnStatusCode: false,
          });
          expect(response.status()).toBe(401);
        } finally {
          await anonymous.dispose();
        }
      });

      await test.step('roles change access immediately', async () => {
        const promote = await manager.context.request.put(api.members(vault), {
          data: { role: 'editor', user_id: member.userId },
          failOnStatusCode: false,
        });
        expect(promote.status()).toBe(200);
        const edit = await putPage(member, vault, `${vaultSecret} (edited)`);
        expect(edit.status(), await edit.text()).toBe(200);
        expect(await edit.json()).toMatchObject({
          revision: 2,
          status: 'updated',
        });

        const revoke = await manager.context.request.delete(
          `${api.members(vault)}?user_id=${guest.userId}`,
          { failOnStatusCode: false }
        );
        expect(revoke.status()).toBe(204);
        expect((await get(guest, api.page(vault, 'overview'))).status()).toBe(
          404
        );
        await expectDashboardNotFound(
          guest.page,
          href.page(vault, 'overview'),
          vaultSecret
        );
      });

      await test.step('manager restricts a space via the Share dialog and revokes member access', async () => {
        const page = manager.page;
        await page.goto(href.page(team, 'overview'), {
          waitUntil: 'domcontentloaded',
        });
        await expect(
          page.getByRole('heading', { level: 1, name: 'Overview', exact: true })
        ).toBeVisible({ timeout: 60_000 });
        await page.getByRole('button', { name: 'Share', exact: true }).click();
        const dialog = page.getByRole('dialog', {
          name: `Share Space ${team}`,
        });
        await expect(dialog).toBeVisible();
        await dialog.getByRole('radio', { name: /Specific members/ }).click();
        const updated = page.waitForResponse(
          (response) =>
            response.request().method() === 'PATCH' &&
            new URL(response.url()).pathname ===
              `/api/v1/workspaces/${workspace!.workspaceId}/wiki/spaces/${team}`
        );
        await dialog
          .getByRole('button', { name: 'Save access', exact: true })
          .click();
        const response = await updated;
        expect(response.status(), await response.text()).toBe(200);
        await expect(
          page.getByText('Access updated', { exact: true })
        ).toBeVisible();

        expect((await get(member, api.page(team, 'overview'))).status()).toBe(
          404
        );
        await expectDashboardNotFound(
          member.page,
          href.page(team, 'overview'),
          teamSecret
        );
      });
    } finally {
      await cleanupWikiFixtures(request, { actors, workspace });
    }
  });
});
