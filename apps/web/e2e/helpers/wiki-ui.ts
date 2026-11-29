import { expect, type Page } from '@playwright/test';
import { wikiUrl } from './wiki-fixtures';

/**
 * User-level steps for the Wiki dashboard. Each step drives the real UI and
 * checks the API response it triggers, so a failure names the broken layer.
 */

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Creates a space through the "New space" dialog and lands on its home. */
export async function createSpaceFromHome(
  page: Page,
  wsId: string,
  { slug, title }: { slug: string; title: string }
) {
  await page.goto(wikiUrl(wsId).base, { waitUntil: 'domcontentloaded' });
  await expect(
    page.getByRole('heading', { level: 1, name: 'Wiki', exact: true })
  ).toBeVisible({ timeout: 60_000 });

  await page.getByRole('button', { name: 'New space', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Create a space' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Name', { exact: true }).fill(title);
  // The address follows the name until edited; pin it so the URL is known.
  const address = dialog.getByLabel('Address', { exact: true });
  await address.fill(slug);
  await expect(address).toHaveValue(slug);

  const created = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname ===
        `/api/v1/workspaces/${wsId}/wiki/spaces`
  );
  await dialog
    .getByRole('button', { name: 'Create space', exact: true })
    .click();
  const response = await created;
  expect(response.status(), await response.text()).toBe(201);

  await expect(page).toHaveURL(
    new RegExp(`${escapeRegExp(wikiUrl(wsId).space(slug))}$`),
    { timeout: 60_000 }
  );
  await expect(
    page.getByRole('heading', { level: 1, name: title, exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'No pages yet', exact: true })
  ).toBeVisible();
}

function waitForPagePut(page: Page, wsId: string, slug: string) {
  return page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' &&
      new URL(response.url()).pathname ===
        `/api/v1/workspaces/${wsId}/wiki/spaces/${slug}/pages`
  );
}

export function markdownSource(page: Page) {
  return page.getByRole('textbox', { name: 'Markdown source', exact: true });
}

/**
 * The editor form titled `heading`. Cache Components keeps previously visited
 * routes mounted but hidden, so an earlier editor can still be in the DOM;
 * scoping to the form with the visible heading targets the one on screen.
 */
function editorForm(page: Page, heading: 'Edit page' | 'New page') {
  return page.locator('form').filter({
    has: page.getByRole('heading', { level: 1, name: heading, exact: true }),
  });
}

/**
 * Creates a page from the space home's "New page" button and waits for the
 * reader. Returns the put result (`created`, revision 1).
 */
export async function createPageFromSpace(
  page: Page,
  wsId: string,
  slug: string,
  {
    body,
    path,
    title,
  }: {
    body: string | ((page: Page) => Promise<void>);
    path: string;
    title: string;
  }
) {
  await page.goto(wikiUrl(wsId).space(slug), { waitUntil: 'domcontentloaded' });
  await page
    .getByRole('link', { name: 'New page', exact: true })
    .first()
    .click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'New page', exact: true })
  ).toBeVisible({ timeout: 60_000 });

  const editor = editorForm(page, 'New page');
  await editor.getByLabel('Title', { exact: true }).fill(title);
  await expect(
    editor.getByText(`Path: ${path}`, { exact: true })
  ).toBeVisible();
  if (typeof body === 'string') await markdownSource(page).fill(body);
  else await body(page);

  const saved = waitForPagePut(page, wsId, slug);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const response = await saved;
  const text = await response.text();
  expect(response.status(), text).toBe(201);
  const result = JSON.parse(text) as {
    path: string;
    revision: number;
    status: string;
  };
  expect(result).toMatchObject({ path, revision: 1, status: 'created' });

  await expect(page).toHaveURL(
    new RegExp(`${escapeRegExp(wikiUrl(wsId).page(slug, path))}$`),
    { timeout: 60_000 }
  );
  await expect(
    page.getByRole('heading', { level: 1, name: title, exact: true })
  ).toBeVisible();
  return result;
}

/** Opens the editor from the reader, replaces the body and saves. */
export async function editPageFromReader(
  page: Page,
  wsId: string,
  slug: string,
  { body, message, path }: { body: string; message: string; path: string }
) {
  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  await expect(page).toHaveURL(
    new RegExp(`${escapeRegExp(wikiUrl(wsId).edit(slug, path))}$`)
  );
  await expect(
    page.getByRole('heading', { level: 1, name: 'Edit page', exact: true })
  ).toBeVisible({ timeout: 60_000 });

  const editor = editorForm(page, 'Edit page');
  await markdownSource(page).fill(body);
  await expect(
    editor.getByText('Unsaved changes', { exact: true })
  ).toBeVisible();
  await editor.getByLabel('Change message', { exact: true }).fill(message);

  const saved = waitForPagePut(page, wsId, slug);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const response = await saved;
  const text = await response.text();
  expect(response.status(), text).toBe(200);
  const result = JSON.parse(text) as { revision: number; status: string };
  expect(result.status).toBe('updated');
  await expect(page).toHaveURL(
    new RegExp(`${escapeRegExp(wikiUrl(wsId).page(slug, path))}$`),
    { timeout: 60_000 }
  );
  return result;
}

/** The rendered Markdown body of the page being read. */
export function renderedBody(page: Page) {
  return page.locator('article .wiki-markdown');
}
