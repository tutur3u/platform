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
import {
  createPageFromSpace,
  createSpaceFromHome,
  editPageFromReader,
  markdownSource,
  renderedBody,
} from './helpers/wiki-ui';

/**
 * Wikilinks, backlinks and search: a page links another through the `[[`
 * picker, the target lists it under "Linked from", and the wiki home search
 * finds pages by body text and by diacritic-free Vietnamese titles.
 */

test.describe('Wiki links and search', () => {
  test.beforeAll(() => {
    assertSafeE2EEnvironment();
  });

  test('links pages with the [[ picker, shows backlinks and searches pages', async ({
    baseURL,
    browser,
    request,
  }, testInfo) => {
    test.setTimeout(240_000);
    const origin = baseURL ?? 'https://tuturuuu.localhost';
    const runId = wikiRunId();
    const slug = `handbook-${runId}`;
    const marker = `quokka${runId}`;
    let editor: WikiActor | undefined;
    let workspace: WikiWorkspaceFixture | undefined;

    try {
      await resetDbRateLimits();
      editor = await signInWikiActor({
        browser,
        label: 'linker',
        namespace: 62,
        origin,
        request,
        runId,
        testInfo,
      });
      workspace = await createWikiWorkspace(request, {
        managers: [editor.userId],
        runId,
      });
      const { workspaceId } = workspace;
      const page = editor.page;
      const href = wikiUrl(workspaceId);

      await createSpaceFromHome(page, workspaceId, {
        slug,
        title: `Handbook ${runId}`,
      });
      await createPageFromSpace(page, workspaceId, slug, {
        body: 'Run the release from the main branch.\n',
        path: 'deploy-checklist',
        title: 'Deploy checklist',
      });

      await test.step('insert a wikilink through the [[ picker', async () => {
        await createPageFromSpace(page, workspaceId, slug, {
          path: 'release-notes',
          title: 'Release notes',
          body: async (current: Page) => {
            const source = markdownSource(current);
            await source.fill(`Tracking ${marker} for this release.\n\nSee `);
            await source.press('End');
            await source.pressSequentially('[[');
            const picker = current.getByRole('dialog', { name: 'Link a page' });
            await expect(picker).toBeVisible();
            await picker.getByPlaceholder('Search pages').fill('Deploy');
            const option = picker.getByRole('option', {
              name: /Deploy checklist/,
            });
            await expect(option).toContainText('deploy-checklist');
            await option.click();
            await expect(picker).toBeHidden();
            await expect(source).toHaveValue(
              `Tracking ${marker} for this release.\n\nSee [[deploy-checklist|Deploy checklist]]`
            );
            // The split preview renders the link before saving.
            await expect(
              current
                .getByRole('region', { name: 'Preview', exact: true })
                .getByRole('link', { name: 'Deploy checklist', exact: true })
            ).toHaveAttribute('href', href.page(slug, 'deploy-checklist'));
          },
        });
      });

      await test.step('the rendered wikilink opens the target page', async () => {
        const link = renderedBody(page).getByRole('link', {
          name: 'Deploy checklist',
          exact: true,
        });
        await expect(link).toHaveAttribute(
          'href',
          href.page(slug, 'deploy-checklist')
        );
        await link.click();
        await expect(page).toHaveURL(
          new RegExp(`${href.page(slug, 'deploy-checklist')}$`),
          { timeout: 60_000 }
        );
        await expect(
          page.getByRole('heading', {
            level: 1,
            name: 'Deploy checklist',
            exact: true,
          })
        ).toBeVisible();
      });

      await test.step('the target lists the linking page under Linked from', async () => {
        const backlinks = page.getByRole('region', { name: 'Linked from' });
        await expect(backlinks).toBeVisible();
        const source = backlinks.getByRole('link', {
          name: 'Release notes',
          exact: true,
        });
        await expect(source).toHaveAttribute(
          'href',
          href.page(slug, 'release-notes')
        );

        await page.reload({ waitUntil: 'domcontentloaded' });
        await expect(
          page
            .getByRole('region', { name: 'Linked from' })
            .getByRole('link', { name: 'Release notes', exact: true })
        ).toHaveAttribute('href', href.page(slug, 'release-notes'));

        // The linking page itself has no backlinks, so the panel is absent.
        await page
          .getByRole('region', { name: 'Linked from' })
          .getByRole('link', { name: 'Release notes', exact: true })
          .click();
        await expect(
          page.getByRole('heading', {
            level: 1,
            name: 'Release notes',
            exact: true,
          })
        ).toBeVisible({ timeout: 60_000 });
        await expect(
          page.getByRole('region', { name: 'Linked from' })
        ).toHaveCount(0);
      });

      await test.step('seed a Vietnamese title through the API', async () => {
        const put = await page.request.put(
          wikiApi(origin, workspaceId).pages(slug),
          {
            data: {
              body: 'Lời thoại cho phần mở màn.',
              path: 'kich-ban',
              title: 'Kịch bản sân khấu',
            },
            failOnStatusCode: false,
          }
        );
        expect(put.status(), await put.text()).toBe(201);
      });

      const search = async (query: string) => {
        await page.goto(href.base, { waitUntil: 'domcontentloaded' });
        const box = page.getByRole('searchbox', { name: 'Search the wiki' });
        await expect(box).toBeVisible({ timeout: 60_000 });
        await box.fill(query);
      };

      await test.step('search finds a page by body text', async () => {
        await search(marker);
        const results = page.getByRole('region', { name: 'Search results' });
        await expect(results.getByRole('status')).toHaveText('1 result');
        const hit = results.getByRole('link', { name: /Release notes/ });
        await expect(hit).toContainText(`${slug}/release-notes`);
        await hit.click();
        await expect(page).toHaveURL(
          new RegExp(`${href.page(slug, 'release-notes')}$`),
          {
            timeout: 60_000,
          }
        );
      });

      await test.step('search ignores Vietnamese diacritics', async () => {
        await search('kich ban');
        const results = page.getByRole('region', { name: 'Search results' });
        await expect(
          results.getByRole('link', { name: /Kịch bản sân khấu/ })
        ).toHaveAttribute('href', href.page(slug, 'kich-ban'));
      });

      await test.step('search reports no results for unknown terms', async () => {
        await search(`missing${runId}`);
        await expect(
          page
            .getByRole('status')
            .getByText(`No results for "missing${runId}"`, { exact: true })
        ).toBeVisible();
      });

      await test.step('removing a wikilink clears the target backlink', async () => {
        await page.goto(href.page(slug, 'release-notes'), {
          waitUntil: 'domcontentloaded',
        });
        await expect(
          page.getByRole('heading', {
            level: 1,
            name: 'Release notes',
            exact: true,
          })
        ).toBeVisible({ timeout: 60_000 });
        await editPageFromReader(page, workspaceId, slug, {
          body: `Tracking ${marker} for this release.\n\nNo cross-links remain.\n`,
          message: 'Remove deploy checklist wikilink',
          path: 'release-notes',
        });

        await page.goto(href.page(slug, 'deploy-checklist'), {
          waitUntil: 'domcontentloaded',
        });
        await expect(
          page.getByRole('heading', {
            level: 1,
            name: 'Deploy checklist',
            exact: true,
          })
        ).toBeVisible({ timeout: 60_000 });
        await expect(
          page.getByRole('region', { name: 'Linked from' })
        ).toHaveCount(0);
      });
    } finally {
      await cleanupWikiFixtures(request, { actors: [editor], workspace });
    }
  });
});
