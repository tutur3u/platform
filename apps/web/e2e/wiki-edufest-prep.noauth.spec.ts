import { expect, type Page, test } from '@playwright/test';
import { assertSafeE2EEnvironment } from './helpers/environment';
import { resetDbRateLimits } from './helpers/rate-limits';
import { deleteRestRows } from './helpers/supabase-rest';
import {
  addWikiSpaceMember,
  cleanupWikiFixtures,
  deleteWikiSpace,
  findWikiSpace,
  insertWikiPage,
  insertWikiSpace,
  ROOT_WORKSPACE_ID,
  signInWikiActor,
  type WikiActor,
  wikiApi,
  wikiRunId,
} from './helpers/wiki-fixtures';

/**
 * EduFest workshop preparation (`/workshops/edufest-2026/prep`) renders the
 * root workspace space `edufest-2026-workshop`. Signed-out visitors get a
 * sign-in prompt, signed-in non-members an "ask for access" gate with no
 * space content, and invited presenters the page itself.
 */

const PREP_SLUG = 'edufest-2026-workshop';
// Prep links carry no locale prefix: the locale middleware serves the
// viewer's language, so a shared link opens in the reader's language.
const PREP_URL = '/workshops/edufest-2026/prep';

async function expectNoPrepContent(page: Page, secrets: string[]) {
  for (const secret of secrets)
    await expect(page.getByText(secret, { exact: false })).toHaveCount(0);
}

/** The gate's own `<main>`, inside whatever landmarks the site shell adds. */
function prepGate(page: Page, heading: string) {
  return page
    .locator('main')
    .filter({ has: page.getByRole('heading', { level: 1, name: heading }) })
    .last();
}

test.describe('EduFest workshop prep access', () => {
  test.beforeAll(() => {
    assertSafeE2EEnvironment();
  });

  test('denies signed-out visitors and non-members, admits invited presenters', async ({
    baseURL,
    browser,
    request,
  }, testInfo) => {
    test.setTimeout(180_000);
    const origin = baseURL ?? 'https://tuturuuu.localhost';
    const runId = wikiRunId();
    const pagePath = `e2e-cue-sheet-${runId}`;
    const pageTitle = `Cue sheet ${runId}`;
    const cue = `Dim the stage lights ${runId}`;
    const actors: (WikiActor | undefined)[] = [];
    let createdSpaceId: string | null = null;
    let spaceId: string | null = null;
    let anonymous: Awaited<ReturnType<typeof browser.newContext>> | undefined;

    try {
      await resetDbRateLimits();
      // The space is not seeded; create it unless a local run already has it.
      const existing = await findWikiSpace(
        request,
        ROOT_WORKSPACE_ID,
        PREP_SLUG
      );
      const spaceTitle = existing?.title ?? `Workshop team ${runId}`;
      if (existing) {
        spaceId = existing.id;
      } else {
        createdSpaceId = await insertWikiSpace(request, {
          slug: PREP_SLUG,
          title: spaceTitle,
          visibility: 'workspace',
          wsId: ROOT_WORKSPACE_ID,
        });
        spaceId = createdSpaceId;
      }
      await insertWikiPage(request, {
        body: `## Opening\n\n${cue}\n`,
        path: pagePath,
        spaceId,
        title: pageTitle,
      });
      const secrets = [pageTitle, cue];
      // A pre-existing space's title may overlap the gate copy; only a
      // run-scoped title is safe to assert absent.
      const gateSecrets = createdSpaceId ? [...secrets, spaceTitle] : secrets;
      const pageUrl = `${PREP_URL}/${pagePath}`;

      await test.step('signed-out visitors get a sign-in prompt', async () => {
        anonymous = await browser.newContext({
          storageState: { cookies: [], origins: [] },
        });
        const page = await anonymous.newPage();
        await page.goto(pageUrl, { waitUntil: 'domcontentloaded' });
        const gate = prepGate(page, 'Sign in to view workshop preparation');
        await expect(gate).toBeVisible({ timeout: 60_000 });
        const signIn = gate.getByRole('link', { name: 'Sign in', exact: true });
        await expect(signIn).toHaveAttribute(
          'href',
          `/login?nextUrl=${encodeURIComponent(pageUrl)}`
        );
        await expectNoPrepContent(page, gateSecrets);
      });

      const stranger = await signInWikiActor({
        browser,
        label: 'prep-stranger',
        namespace: 67,
        origin,
        request,
        runId,
        testInfo,
      });
      actors.push(stranger);
      const presenter = await signInWikiActor({
        browser,
        label: 'prep-presenter',
        namespace: 68,
        origin,
        request,
        runId,
        testInfo,
      });
      actors.push(presenter);
      const api = wikiApi(origin, ROOT_WORKSPACE_ID);

      await test.step('signed-in non-members see the access gate only', async () => {
        const page = stranger.page;
        for (const url of [PREP_URL, pageUrl]) {
          await page.goto(url, { waitUntil: 'domcontentloaded' });
          const gate = prepGate(page, "You don't have access yet");
          await expect(gate).toBeVisible({ timeout: 60_000 });
          await expect(
            gate.getByRole('link', { name: 'Switch account', exact: true })
          ).toHaveAttribute('href', '/logout');
          await expectNoPrepContent(page, gateSecrets);
          await expect(
            page.getByRole('navigation', { name: 'Page navigation' })
          ).toHaveCount(0);
        }

        const read = await stranger.context.request.get(
          api.page(PREP_SLUG, pagePath),
          {
            failOnStatusCode: false,
          }
        );
        expect(read.status()).toBe(404);
        expect(await read.text()).not.toContain(cue);
        const pages = await stranger.context.request.get(api.pages(PREP_SLUG), {
          failOnStatusCode: false,
        });
        expect(pages.status()).toBe(404);
        const search = await stranger.context.request.get(api.search(runId), {
          failOnStatusCode: false,
        });
        expect(search.status()).toBe(200);
        expect(await search.json()).toEqual({ hits: [] });
      });

      await test.step('an invited presenter reads the prep page', async () => {
        await addWikiSpaceMember(request, {
          role: 'viewer',
          spaceId: spaceId!,
          userId: presenter.userId,
        });
        const page = presenter.page;
        await page.goto(pageUrl, { waitUntil: 'domcontentloaded' });
        await expect(
          page.getByRole('heading', { level: 1, name: spaceTitle, exact: true })
        ).toBeVisible({ timeout: 60_000 });
        await expect(page.getByText(cue, { exact: true })).toBeVisible();
        await expect(
          page.getByRole('heading', {
            level: 1,
            name: "You don't have access yet",
          })
        ).toHaveCount(0);

        const read = await presenter.context.request.get(
          api.page(PREP_SLUG, pagePath),
          {
            failOnStatusCode: false,
          }
        );
        expect(read.status()).toBe(200);
        expect(((await read.json()) as { title: string }).title).toBe(
          pageTitle
        );
      });

      await test.step('removing the invitation closes the page again', async () => {
        await deleteRestRows({
          request,
          schema: 'private',
          table: 'wiki_space_members',
          filter: `space_id=eq.${spaceId}&user_id=eq.${presenter.userId}`,
        });
        const page = presenter.page;
        await page.goto(pageUrl, { waitUntil: 'domcontentloaded' });
        await expect(
          page.getByRole('heading', {
            level: 1,
            name: "You don't have access yet",
          })
        ).toBeVisible({ timeout: 60_000 });
        await expectNoPrepContent(page, secrets);
      });
    } finally {
      await anonymous?.close().catch(() => undefined);
      if (createdSpaceId) {
        await deleteWikiSpace(request, createdSpaceId);
      } else if (spaceId) {
        await deleteRestRows({
          request,
          schema: 'private',
          table: 'wiki_pages',
          filter: `space_id=eq.${spaceId}&path=eq.${pagePath}`,
        });
      }
      await cleanupWikiFixtures(request, { actors });
    }
  });
});
