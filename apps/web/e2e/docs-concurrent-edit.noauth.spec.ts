import { randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import { test } from './helpers/office';
import {
  postRestRow,
  serviceHeaders,
  SUPABASE_URL,
} from './helpers/supabase-rest';

// Two copies of one doc: the later save from a stale copy must never replace
// the text another editor already saved.

function documentApiPath(wsId: string, documentId: string) {
  return `/api/v1/workspaces/${wsId}/documents/${documentId}`;
}

/**
 * Types at the end of the doc and returns the save that carried `until`
 * (the full text), or the first save when `until` is omitted.
 */
async function typeAndSave(
  page: Page,
  apiPath: string,
  text: string,
  until?: string
) {
  const editor = page.locator('.ProseMirror');
  const [response] = await Promise.all([
    page.waitForResponse(
      (candidate) =>
        candidate.request().method() === 'PATCH' &&
        new URL(candidate.url()).pathname === apiPath &&
        (!until || (candidate.request().postData() ?? '').includes(until))
    ),
    (async () => {
      await editor.click();
      await page.keyboard.press('ControlOrMeta+End');
      await page.keyboard.type(text);
    })(),
  ]);
  return response;
}

test('a stale copy gets a conflict notice and the saved text survives', async ({
  browser,
  page,
  office,
  request,
}) => {
  const documentId = randomUUID();
  await postRestRow({
    request,
    table: 'workspace_documents',
    data: {
      id: documentId,
      ws_id: office.workspaceId,
      name: 'Shared doc',
      content: JSON.stringify({
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'Baseline' }] },
        ],
      }),
    },
  });
  const docPath = `/${office.workspaceId}/documents/${documentId}`;
  const apiPath = documentApiPath(office.workspaceId, documentId);

  const second = await browser.newContext({
    storageState: await page.context().storageState(),
  });
  try {
    const stale = await second.newPage();
    await page.goto(docPath);
    await stale.goto(docPath);
    for (const copy of [page, stale])
      await expect(copy.locator('.ProseMirror')).toContainText('Baseline');

    const saved = await typeAndSave(page, apiPath, ' Alpha wins', 'Alpha wins');
    expect(saved.status()).toBe(200);

    // The stale copy's first save is refused; it never saves after that.
    const rejected = await typeAndSave(stale, apiPath, ' Bravo stale');
    expect(rejected.status()).toBe(409);
    await expect(rejected.json()).resolves.toMatchObject({
      code: 'DOCUMENT_VERSION_CONFLICT',
    });

    const notice = stale.getByRole('alert').filter({
      hasText: 'This doc changed elsewhere',
    });
    await expect(notice).toBeVisible();
    await expect(
      notice.getByRole('button', { name: 'Copy my text', exact: true })
    ).toBeVisible();
    // The stale tab keeps its own text; nothing replaced it.
    await expect(stale.locator('.ProseMirror')).toContainText('Bravo stale');

    // Further typing in the stale tab sends nothing.
    let laterWrites = 0;
    stale.on('request', (candidate) => {
      if (
        candidate.method() === 'PATCH' &&
        new URL(candidate.url()).pathname === apiPath
      )
        laterWrites += 1;
    });
    await stale.keyboard.type(' more');
    await stale.waitForTimeout(2_000);
    expect(laterWrites).toBe(0);

    const stored = await request.get(
      `${SUPABASE_URL}/rest/v1/workspace_documents?id=eq.${documentId}&select=content`,
      { headers: serviceHeaders() }
    );
    expect(stored.status()).toBe(200);
    const [row] = (await stored.json()) as [{ content: unknown }];
    const content = JSON.stringify(row.content);
    expect(content).toContain('Alpha wins');
    expect(content).not.toContain('Bravo stale');

    await page.reload();
    await expect(page.locator('.ProseMirror')).toContainText('Alpha wins');
    await expect(page.locator('.ProseMirror')).not.toContainText('Bravo');

    await notice.getByRole('button', { name: 'Reload', exact: true }).click();
    await expect(stale.locator('.ProseMirror')).toContainText('Alpha wins');
  } finally {
    await second.close();
  }
});
