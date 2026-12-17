import { expect, type Page } from '@playwright/test';
import { createOfficeItem, officeItemApiPath, test } from './helpers/office';

async function expectNotFound(page: Page, path: string) {
  const response = await page.goto(path);
  expect(response?.status(), path).toBe(404);
  await expect(
    page.getByRole('heading', { name: 'We couldn’t find that page' })
  ).toBeVisible();
}

for (const editor of ['sheets', 'slides'] as const) {
  test(`${editor} opens in a workspace with no Office flags and denies a signed-in non-member`, async ({
    baseURL,
    browser,
    office,
    page,
  }) => {
    const path = office.editorPath(editor);
    const title = `Members-only ${editor} file`;
    const id = await createOfficeItem(page, office, editor, title);

    const outsider = await browser.newContext({ baseURL });
    try {
      await office.signIn(outsider);
      const outsiderPage = await outsider.newPage();
      await expectNotFound(outsiderPage, path);
      await expectNotFound(outsiderPage, `${path}/${id}`);
      const direct = await outsider.request.get(
        officeItemApiPath(office.workspaceId, id)
      );
      expect(direct.status()).toBe(404);
      expect(await direct.text()).not.toContain(title);
    } finally {
      await outsider.close();
    }
  });
}
