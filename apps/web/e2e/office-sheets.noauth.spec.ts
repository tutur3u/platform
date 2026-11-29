import { readFile } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';
import {
  createOfficeItem,
  officeItemApiPath,
  saveOfficeItem,
  test,
} from './helpers/office';

function cellContents(page: Page) {
  return page.getByRole('textbox', { name: 'Cell contents', exact: true });
}

async function selectCell(page: Page, address: string) {
  const reference = page.getByRole('textbox', {
    name: 'Cell reference',
    exact: true,
  });
  await reference.fill(address);
  await reference.press('Enter');
  await expect(reference).toHaveValue(address);
  return page.getByRole('grid').getByRole('gridcell', { selected: true });
}

async function enterCell(page: Page, address: string, value: string) {
  await selectCell(page, address);
  await cellContents(page).fill(value);
  await cellContents(page).press('Enter');
}

async function expectCell(page: Page, address: string, text: string) {
  await expect(await selectCell(page, address)).toHaveText(text);
}

async function saveSheet(page: Page, apiPath: string) {
  const response = await saveOfficeItem(page, apiPath);
  expect(response.status()).toBe(200);
  await expect(
    page.getByRole('button', { name: 'Saved', exact: true })
  ).toBeVisible();
  return ((await response.json()) as { revision: number }).revision;
}

async function importCsv(page: Page, name: string, buffer: Buffer) {
  await page.getByRole('button', { name: 'File', exact: true }).click();
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page
      .getByRole('menuitem', { name: 'Import CSV or XLSX', exact: true })
      .click(),
  ]);
  await chooser.setFiles({ name, mimeType: 'text/csv', buffer });
  await expect(
    page.getByRole('menu', { name: 'File', exact: true })
  ).toBeHidden();
}

test.beforeEach(async ({ office }) => {
  await office.enable('sheets');
});

test('resolves a circular formula and reloads saved values and formulas', async ({
  page,
  office,
}) => {
  const id = await createOfficeItem(page, office, 'sheets', 'Formula workbook');
  const apiPath = officeItemApiPath(office.workspaceId, id);
  await enterCell(page, 'A1', '7');
  await enterCell(page, 'B1', '=A1*2');
  await expectCell(page, 'B1', '14');

  await enterCell(page, 'A1', '=B1');
  await expectCell(page, 'A1', '#CIRC!');
  await expectCell(page, 'B1', '#CIRC!');

  await enterCell(page, 'A1', '9');
  await expectCell(page, 'A1', '9');
  await expectCell(page, 'B1', '18');
  await expect(
    page.getByRole('grid').getByText('#CIRC!', { exact: true })
  ).toHaveCount(0);
  await saveSheet(page, apiPath);

  await page.reload();
  await expectCell(page, 'A1', '9');
  await expectCell(page, 'B1', '18');
  await expect(cellContents(page)).toHaveValue('=A1*2');
});

test('imports CSV and round-trips its downloaded bytes to a second worksheet', async ({
  page,
  office,
}) => {
  const id = await createOfficeItem(page, office, 'sheets', 'CSV workbook');
  const apiPath = officeItemApiPath(office.workspaceId, id);
  const csv = 'Name,Count\r\n"Alpha, beta",007\r\nCafé,12';
  await importCsv(page, 'inventory.csv', Buffer.from(csv));

  const imported = page.getByRole('tab', { name: 'inventory', exact: true });
  await imported.click();
  await expectCell(page, 'A2', 'Alpha, beta');
  await expectCell(page, 'B2', '007');
  await expectCell(page, 'A3', 'Café');

  await page.getByRole('button', { name: 'File', exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: 'Export CSV', exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.csv$/u);
  const exported = await readFile(await download.path());
  expect(exported.toString('utf8')).toBe(
    '\uFEFF"Name","Count"\r\n"Alpha, beta","007"\r\n"Café","12"'
  );

  await importCsv(page, 'roundtrip.csv', exported);
  await page.getByRole('tab', { name: 'roundtrip', exact: true }).click();
  await expectCell(page, 'A2', 'Alpha, beta');
  await expectCell(page, 'B2', '007');
  await expectCell(page, 'A3', 'Café');
  await saveSheet(page, apiPath);
  await page.reload();
  await page.getByRole('tab', { name: 'roundtrip', exact: true }).click();
  await expectCell(page, 'A3', 'Café');
});

test('preserves the stale draft and the winning revision across browser contexts', async ({
  browser,
  page,
  office,
}) => {
  const id = await createOfficeItem(page, office, 'sheets', 'Shared workbook');
  const apiPath = officeItemApiPath(office.workspaceId, id);
  await enterCell(page, 'A1', 'Baseline');
  const baseline = await saveSheet(page, apiPath);

  const second = await browser.newContext({
    storageState: await page.context().storageState(),
  });
  try {
    const stale = await second.newPage();
    await stale.goto(page.url());
    await expectCell(stale, 'A1', 'Baseline');
    await enterCell(stale, 'B1', 'Stale draft');

    await enterCell(page, 'A1', 'Winning edit');
    const winning = await saveSheet(page, apiPath);
    expect(winning).toBe(baseline + 1);

    const rejected = await saveOfficeItem(stale, apiPath);
    expect(rejected.status()).toBe(409);
    await expect(rejected.json()).resolves.toEqual({
      current_revision: winning,
    });
    const conflict = stale.getByRole('alert').filter({
      hasText: 'A newer version is available',
    });
    await expect(conflict).toContainText('Your draft is still in this tab.');
    await expectCell(stale, 'A1', 'Baseline');
    await expectCell(stale, 'B1', 'Stale draft');

    const [latest] = await Promise.all([
      second.waitForEvent('page'),
      conflict.getByRole('link', { name: 'Open latest version' }).click(),
    ]);
    await expectCell(latest, 'A1', 'Winning edit');
    await expectCell(latest, 'B1', '');

    await enterCell(latest, 'B1', 'Stale draft');
    expect(await saveSheet(latest, apiPath)).toBe(winning + 1);
    await latest.reload();
    await expectCell(latest, 'A1', 'Winning edit');
    await expectCell(latest, 'B1', 'Stale draft');
  } finally {
    await second.close();
  }
});
