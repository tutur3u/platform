import { expect, type Page, test } from '@playwright/test';
import { arenaBoard, createLiveRoom } from './meet-live-room-harness';

// Activities laid out by pane width, against the production fixture bundle:
// Quiz Arena in a pane that fills the window with the real room-service
// reducer (see meet-activities-live-room), and the shared document pane.

const ALL_ANSWER = { answerMode: 'all_answer', playMode: 'individual' };

async function box(page: Page, name: string) {
  const region = page.getByRole('region', { name }).first();
  await expect(region).toBeVisible();
  const rect = await region.boundingBox();
  if (!rect) throw new Error(`${name} has no box`);
  return rect;
}

test('a wide pane keeps the standings beside the board', async ({
  browser,
}) => {
  const room = createLiveRoom(2);
  room.seed({ action: 'arena.setup', board: arenaBoard(), config: ALL_ANSWER });
  const host = await room.join(browser, 0, { width: 1732, pane: 'wide' });
  const board = await box(host.page, 'Quiz board');
  const standings = await box(host.page, 'Leaderboard');
  expect(standings.x).toBeGreaterThanOrEqual(board.x + board.width);
  expect(standings.y).toBeLessThan(board.y + board.height);
  // The tiles grow with the pane.
  const tile = await host.page
    .getByRole('button', { name: 'Algebra, 100 points' })
    .boundingBox();
  expect(tile?.height).toBeGreaterThanOrEqual(72);
});

test('a phone pane stacks the board above the standings, and a running question puts host controls first', async ({
  browser,
}) => {
  const room = createLiveRoom(2);
  room.seed({ action: 'arena.setup', board: arenaBoard(), config: ALL_ANSWER });
  const host = await room.join(browser, 0, {
    width: 390,
    height: 844,
    pane: 'wide',
  });
  const board = await box(host.page, 'Quiz board');
  const standings = await box(host.page, 'Leaderboard');
  expect(standings.y).toBeGreaterThanOrEqual(board.y + board.height);
  expect(
    await host.page.evaluate(
      () => document.scrollingElement!.scrollWidth <= window.innerWidth
    )
  ).toBe(true);

  await host.page.getByRole('button', { name: 'Algebra, 100 points' }).click();
  const reveal = host.page.getByRole('button', { name: 'Reveal' });
  await expect(reveal).toBeVisible();
  const folded = host.page.getByRole('button', { name: /Quiz board/ });
  const revealBox = await reveal.boundingBox();
  const foldedBox = await folded.boundingBox();
  expect(revealBox!.y).toBeLessThan(foldedBox!.y);
});

test('a maximized document pane keeps the text flush-left at a reading measure', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1732, height: 1000 });
  await page.goto('/?theme=light&ui=sorbet');
  const scroll = page.getByTestId('doc-scroll');
  const surface = scroll.locator('.ProseMirror').first();
  await expect(surface).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  // Beside Q&A the pane is narrow, and the text uses the pane's width.
  const sideBySide = (await scroll.boundingBox())!;
  expect((await surface.boundingBox())!.width).toBeGreaterThan(
    sideBySide.width - 100
  );

  await page.getByRole('button', { name: 'Maximize Shared document' }).click();
  await expect
    .poll(async () => (await scroll.boundingBox())!.width)
    .toBeGreaterThan(1200);
  const pane = (await scroll.boundingBox())!;
  const text = (await surface.boundingBox())!;
  expect(text.x - pane.x).toBeLessThan(1);
  expect(text.width).toBeGreaterThanOrEqual(890);
  expect(text.width).toBeLessThanOrEqual(900);
});

test('whiteboard boards become cards three to a row on a wide pane and one per row on a phone', async ({
  page,
}) => {
  const lefts = () =>
    page
      .locator('[data-testid="boards-scene"] li')
      .evaluateAll((items) =>
        items.map((item) => Math.round(item.getBoundingClientRect().left))
      );
  await page.setViewportSize({ width: 1700, height: 800 });
  await page.goto('/?scene=boards&theme=light');
  await expect(page.getByTestId('boards-scene')).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  expect(new Set(await lefts()).size).toBe(3);

  await page.setViewportSize({ width: 390, height: 844 });
  expect(new Set(await lefts()).size).toBe(1);
  expect(
    await page.evaluate(
      () => document.scrollingElement!.scrollWidth <= window.innerWidth
    )
  ).toBe(true);
});
