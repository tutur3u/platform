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
 * Wiki authoring journey for a workspace document manager: create a space
 * and a page, render every supported Markdown feature, edit with a change
 * message, then restore the first revision from history.
 */

const ORIGINAL_BODY = [
  '```mermaid',
  'flowchart LR',
  '  build[Build image] --> ship[Ship release]',
  '```',
  '',
  '## Rollout',
  '',
  '```bash',
  'bun run deploy --dry-run',
  '```',
  '',
  'Capacity check:',
  '',
  '$$',
  'E = mc^2',
  '$$',
  '',
  '> [!WARNING]',
  '> Rotate the signing key before the rollout.',
  '',
].join('\n');

const EDITED_BODY = [
  '## Rollout',
  '',
  'Ship behind the canary flag and watch error rates for ten minutes.',
  '',
].join('\n');

/** The history diff panel for `revision`, titled "Changes in revision N". */
function revisionDiff(page: Page, revision: number) {
  return page.locator('section').filter({
    has: page.getByRole('heading', {
      level: 2,
      name: `Changes in revision ${revision}`,
      exact: true,
    }),
  });
}

test.describe('Wiki authoring', () => {
  test.beforeAll(() => {
    assertSafeE2EEnvironment();
  });

  test('creates a space and page, renders Markdown, edits and restores a revision', async ({
    baseURL,
    browser,
    request,
  }, testInfo) => {
    test.setTimeout(240_000);
    const origin = baseURL ?? 'https://tuturuuu.localhost';
    const runId = wikiRunId();
    const slug = `runbooks-${runId}`;
    const spaceTitle = `Runbooks ${runId}`;
    const path = 'deploy-checklist';
    const title = 'Deploy checklist';
    let editor: WikiActor | undefined;
    let workspace: WikiWorkspaceFixture | undefined;

    try {
      await resetDbRateLimits();
      editor = await signInWikiActor({
        browser,
        label: 'author',
        namespace: 61,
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

      await test.step('create a space from the wiki home', async () => {
        await createSpaceFromHome(page, workspaceId, {
          slug,
          title: spaceTitle,
        });
      });

      await test.step('create a page and render its Markdown', async () => {
        await createPageFromSpace(page, workspaceId, slug, {
          body: ORIGINAL_BODY,
          path,
          title,
        });
        await expect(page.getByText(/Revision 1$/)).toBeVisible();
        const body = renderedBody(page);

        const mermaidBlock = body.locator('[data-streamdown="mermaid-block"]');
        await mermaidBlock.scrollIntoViewIfNeeded();
        const diagram = mermaidBlock.locator(
          '[data-streamdown="mermaid"] [role="img"] svg'
        );
        await expect(diagram).toBeVisible({ timeout: 30_000 });
        await expect(diagram).toContainText('Build image');
        await expect(diagram).toContainText('Ship release');

        const code = body.locator(
          '[data-streamdown="code-block"][data-language="bash"]'
        );
        await expect(code).toContainText('bun run deploy --dry-run');

        await expect(
          page.getByRole('heading', { level: 2, name: 'Rollout', exact: true })
        ).toHaveAttribute('id', 'wiki-heading-rollout');

        const math = body.locator('.katex');
        await expect(math.first()).toBeVisible();
        await expect(
          math.first().locator('annotation[encoding="application/x-tex"]')
        ).toHaveText('E = mc^2');

        const callout = body.locator('[data-callout="warning"]');
        await expect(callout).toBeVisible();
        await expect(callout).toContainText('Warning');
        await expect(callout).toContainText(
          'Rotate the signing key before the rollout.'
        );
        await expect(callout).not.toContainText('[!WARNING]');

        await page.reload({ waitUntil: 'domcontentloaded' });
        await expect(page.getByText(/Revision 1$/)).toBeVisible({
          timeout: 60_000,
        });
        await expect(
          body.locator('[data-streamdown="code-block"][data-language="bash"]')
        ).toContainText('bun run deploy --dry-run');
        await expect(
          body
            .locator('.katex annotation[encoding="application/x-tex"]')
            .first()
        ).toHaveText('E = mc^2');
        await expect(body.locator('[data-callout="warning"]')).toContainText(
          'Rotate the signing key before the rollout.'
        );
        await expect(
          body.locator(
            '[data-streamdown="mermaid-block"] [data-streamdown="mermaid"] [role="img"] svg'
          )
        ).toBeVisible({ timeout: 30_000 });
      });

      await test.step('page appears in the space page tree', async () => {
        const tree = page.getByRole('complementary', { name: 'Space pages' });
        await expect(
          tree.getByRole('link', { name: title, exact: true })
        ).toHaveAttribute('href', wikiUrl(workspaceId).page(slug, path));
      });

      await test.step('a new page after a save starts blank', async () => {
        await page
          .getByRole('link', { name: 'New page', exact: true })
          .first()
          .click();
        await expect(
          page.getByRole('heading', { level: 1, name: 'New page', exact: true })
        ).toBeVisible();
        await expect(
          page.getByRole('textbox', { name: 'Title', exact: true })
        ).toHaveValue('');
        await expect(markdownSource(page)).toHaveValue('');
        await expect(
          page.getByText('Unsaved changes', { exact: true }).filter({
            visible: true,
          })
        ).toHaveCount(0);
        await page.goBack();
        await expect(
          page.getByRole('heading', { level: 1, name: title, exact: true })
        ).toBeVisible();
      });

      await test.step('edit the page with a change message', async () => {
        const result = await editPageFromReader(page, workspaceId, slug, {
          body: EDITED_BODY,
          message: 'Switch to canary rollout',
          path,
        });
        expect(result.revision).toBe(2);
        await expect(page.getByText(/Revision 2$/)).toBeVisible();
        await expect(
          renderedBody(page).getByText('Ship behind the canary flag', {
            exact: false,
          })
        ).toBeVisible();
        await expect(renderedBody(page).locator('[data-callout]')).toHaveCount(
          0
        );

        await page.reload({ waitUntil: 'domcontentloaded' });
        await expect(page.getByText(/Revision 2$/)).toBeVisible({
          timeout: 60_000,
        });
        await expect(
          renderedBody(page).getByText('Ship behind the canary flag', {
            exact: false,
          })
        ).toBeVisible();
        await expect(renderedBody(page).locator('[data-callout]')).toHaveCount(
          0
        );
      });

      await test.step('restore revision 1 from history', async () => {
        await page.getByRole('link', { name: 'History', exact: true }).click();
        await expect(
          page.getByRole('heading', {
            level: 1,
            name: `History of ${title}`,
            exact: true,
          })
        ).toBeVisible({ timeout: 60_000 });

        const revisions = page.getByRole('list', { name: 'Revisions' });
        await expect(revisions.getByRole('listitem')).toHaveCount(2);
        const latest = revisions.getByRole('button', { name: /Revision 2/ });
        await expect(latest).toContainText('Current');
        await expect(latest).toContainText('Switch to canary rollout');
        await expect(latest).toHaveAttribute('aria-current', 'true');
        await expect(
          page.getByRole('button', { name: 'Restore', exact: true })
        ).toHaveCount(0);
        // Cache Components keeps the reader mounted but hidden, so its
        // rendered text also matches; scope to the selected revision's diff.
        const latestDiff = revisionDiff(page, 2);
        await expect(latestDiff).toBeVisible();
        await expect(latestDiff.getByText(/\d+ lines? added/)).toBeVisible();
        await expect(latestDiff.getByText(/\d+ lines? removed/)).toBeVisible();
        await expect(
          latestDiff.getByText(
            'Ship behind the canary flag and watch error rates for ten minutes.'
          )
        ).toBeVisible();
        await expect(
          latestDiff.getByText('> Rotate the signing key before the rollout.')
        ).toBeVisible();

        await revisions.getByRole('button', { name: /Revision 1/ }).click();
        await expect(
          page.getByRole('heading', {
            level: 2,
            name: 'Changes in revision 1',
            exact: true,
          })
        ).toBeVisible();
        const firstDiff = revisionDiff(page, 1);
        await expect(firstDiff.getByText('0 lines removed')).toBeVisible();
        await expect(
          firstDiff.getByText('> Rotate the signing key before the rollout.')
        ).toBeVisible();
        await page
          .getByRole('button', { name: 'Restore', exact: true })
          .click();

        const confirm = page.getByRole('alertdialog', {
          name: 'Restore revision 1?',
        });
        await expect(confirm).toBeVisible();
        const restored = page.waitForResponse(
          (response) =>
            response.request().method() === 'POST' &&
            new URL(response.url()).pathname ===
              `/api/v1/workspaces/${workspaceId}/wiki/spaces/${slug}/page/restore`
        );
        await confirm
          .getByRole('button', { name: 'Restore', exact: true })
          .click();
        const response = await restored;
        const text = await response.text();
        expect(response.status(), text).toBe(200);
        expect(JSON.parse(text)).toMatchObject({
          revision: 3,
          status: 'updated',
        });

        await expect(
          page.getByText('Restored revision 1', { exact: true })
        ).toBeVisible();
        await expect(page).toHaveURL(
          new RegExp(`${wikiUrl(workspaceId).page(slug, path)}$`),
          { timeout: 60_000 }
        );
        await expect(page.getByText(/Revision 3$/)).toBeVisible();
        await expect(
          renderedBody(page).locator('[data-callout="warning"]')
        ).toContainText('Rotate the signing key before the rollout.');

        await page.reload({ waitUntil: 'domcontentloaded' });
        await expect(page.getByText(/Revision 3$/)).toBeVisible({
          timeout: 60_000,
        });
        await expect(
          renderedBody(page).locator('[data-callout="warning"]')
        ).toContainText('Rotate the signing key before the rollout.');
        await expect(
          renderedBody(page).locator(
            '[data-streamdown="code-block"][data-language="bash"]'
          )
        ).toContainText('bun run deploy --dry-run');
      });

      await test.step('history records the restore as a new revision', async () => {
        const api = wikiApi(origin, workspaceId);
        const revisions = await page.request.get(
          `${api.space(slug)}/page/revisions?path=${path}`,
          { failOnStatusCode: false }
        );
        expect(revisions.status()).toBe(200);
        const data = (await revisions.json()) as {
          revisions: { message: string | null; revision: number }[];
        };
        expect(
          data.revisions.map((row) => [row.revision, row.message])
        ).toEqual([
          [3, 'Restored revision 1'],
          [2, 'Switch to canary rollout'],
          [1, null],
        ]);

        const markdown = await page.request.get(
          `${api.page(slug, path)}&format=md`,
          {
            failOnStatusCode: false,
          }
        );
        expect(markdown.status()).toBe(200);
        expect(markdown.headers()['content-type']).toContain('text/markdown');
        expect(await markdown.text()).toContain('> [!WARNING]');
      });

      await test.step('the next edit starts from the restored revision', async () => {
        await page.getByRole('link', { name: 'Edit', exact: true }).click();
        await expect(
          page.getByRole('textbox', { name: 'Change message', exact: true })
        ).toHaveValue('');
        await expect(markdownSource(page)).toHaveValue(
          /Rotate the signing key before the rollout\./
        );
        await page.goBack();
        const result = await editPageFromReader(page, workspaceId, slug, {
          body: EDITED_BODY,
          message: 'Back to canary rollout',
          path,
        });
        expect(result.revision).toBe(4);
      });
    } finally {
      await cleanupWikiFixtures(request, { actors: [editor], workspace });
    }
  });
});
