import { expect, type Page } from '@playwright/test';
import {
  createOfficeItem,
  officeItemApiPath,
  saveOfficeItem,
  test,
} from './helpers/office';

function markdown(page: Page) {
  return page.getByRole('textbox', { name: 'Markdown source', exact: true });
}

async function saveDeck(page: Page, apiPath: string) {
  const response = await saveOfficeItem(page, apiPath);
  expect(response.status()).toBe(200);
  const actions = page.getByRole('toolbar', { name: 'Deck actions' });
  await expect(actions.getByRole('status')).toHaveText('Saved');
  return ((await response.json()) as { revision: number }).revision;
}

test('saves Markdown, navigates a saved presentation, and restores an earlier revision', async ({
  office,
  page,
}) => {
  await office.enable('slides');
  const id = await createOfficeItem(page, office, 'slides', 'Launch deck');
  const apiPath = officeItemApiPath(office.workspaceId, id);
  const source = [
    '# Launch checklist',
    '',
    '<!-- notes -->',
    'Confirm the launch owner.',
    '',
    '---',
    '',
    '# What ships',
    '',
    '<!-- notes -->',
    'Leave time for questions.',
  ].join('\n');

  await markdown(page).fill(source);
  const saved = await saveDeck(page, apiPath);
  await page.reload();
  await expect(markdown(page)).toHaveValue(source);

  const [presenter] = await Promise.all([
    page.context().waitForEvent('page'),
    page.getByRole('link', { name: 'Present', exact: true }).click(),
  ]);
  const controls = presenter.getByRole('toolbar', {
    name: 'Presenter controls',
  });
  const previous = controls.getByRole('button', { name: 'Previous slide' });
  const next = controls.getByRole('button', { name: 'Next slide' });
  const notes = presenter.getByRole('region', { name: 'Speaker notes' });
  await expect(controls.getByText('Slide 1 of 2')).toBeVisible();
  await expect(previous).toBeDisabled();
  await expect(next).toBeEnabled();
  await expect(
    presenter.getByRole('heading', { name: 'Launch checklist' })
  ).toBeVisible();
  await expect(notes).toHaveText(/Confirm the launch owner\./u);
  await expect(notes).not.toContainText('Leave time for questions.');

  await next.click();
  await expect(controls.getByText('Slide 2 of 2')).toBeVisible();
  await expect(previous).toBeEnabled();
  await expect(next).toBeDisabled();
  await expect(
    presenter.getByText('End of deck', { exact: true })
  ).toBeVisible();
  await expect(
    presenter.getByRole('heading', { name: 'What ships' })
  ).toBeVisible();
  await expect(notes).toHaveText(/Leave time for questions\./u);
  await expect(notes).not.toContainText('Confirm the launch owner.');
  await presenter.reload();
  await expect(controls.getByText('Slide 2 of 2')).toBeVisible();
  await expect(notes).toContainText('Leave time for questions.');

  await previous.click();
  await expect(controls.getByText('Slide 1 of 2')).toBeVisible();
  await expect(previous).toBeDisabled();
  await expect(notes).toContainText('Confirm the launch owner.');
  await controls.getByRole('button', { name: 'Exit presentation' }).click();
  await expect(markdown(presenter)).toHaveValue(source);
  await presenter.close();

  const replacement = '# Replacement slide';
  await markdown(page).fill(replacement);
  const current = await saveDeck(page, apiPath);
  expect(current).toBe(saved + 1);
  await page.reload();
  await expect(markdown(page)).toHaveValue(replacement);

  // The editor has no revision-history control. Restore through the public
  // Office API using the same signed-in browser session, then read the UI.
  const restored = await page.request.post(`${apiPath}/restore`, {
    data: { revision: saved, base_revision: current },
    headers: { origin: new URL(page.url()).origin },
  });
  expect(restored.status()).toBe(200);
  await expect(restored.json()).resolves.toEqual({ revision: current + 1 });
  await page.reload();
  await expect(markdown(page)).toHaveValue(source);
  await expect(
    page
      .getByRole('region', { name: 'Preview', exact: true })
      .getByRole('heading', { name: 'Launch checklist' })
  ).toBeVisible();
});
