import { expect, type Page, test } from '@playwright/test';

// Runs against the meet-activities fixture (see meet-activities-ux.fixture.ts):
// the real polls panel in a stage pane, sized by the viewport, with a long
// answer poll, its Mira analysis and two choice polls.

const ANALYSIS = '[data-testid="meet-quiz-analysis"]';
const OPEN_POLL =
  'article[aria-label="Why does a plant cell not burst in pure water?"]';

async function open(page: Page, view = 'wide', theme = 'light') {
  await page.goto(`/?scene=polls&view=${view}&layout=stage&theme=${theme}`);
  await expect(page.getByTestId('polls-scene')).toBeVisible({
    timeout: 15_000,
  });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

async function box(page: Page, selector: string) {
  const rect = await page.locator(selector).first().boundingBox();
  if (!rect) throw new Error(`${selector} has no box`);
  return rect;
}

async function horizontalOverflow(page: Page) {
  return page.evaluate(() => {
    const root = document.scrollingElement;
    if (root && root.scrollWidth > window.innerWidth + 1) return 'page';
    for (const element of document.querySelectorAll<HTMLElement>('*')) {
      const style = getComputedStyle(element);
      if (!/auto|scroll/.test(style.overflowX)) continue;
      if (element.scrollWidth > element.clientWidth + 1)
        return element.className;
    }
    return null;
  });
}

test('a wide pane puts Mira analysis beside the answers and choice polls side by side', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1732, height: 1000 });
  await open(page);

  const answers = await box(page, `${OPEN_POLL} section[aria-label="Results"]`);
  const analysis = await box(page, ANALYSIS);
  expect(analysis.x).toBeGreaterThanOrEqual(answers.x + answers.width);
  expect(Math.abs(analysis.y - answers.y)).toBeLessThan(80);

  // The written answers flow into more than one column.
  const cards = page.locator(`${OPEN_POLL} ul[aria-label="Answers"] > li`);
  const lefts = new Set(
    await cards.evaluateAll((items) =>
      items.map((item) => Math.round(item.getBoundingClientRect().left))
    )
  );
  expect(lefts.size).toBeGreaterThan(1);

  // One toolbar row: New poll and Preview share a line.
  const newPoll = await box(page, 'button:has-text("New poll")');
  const preview = await box(page, 'button:has-text("Preview")');
  expect(Math.abs(newPoll.y - preview.y)).toBeLessThan(4);

  // The two choice polls sit next to each other under the open poll.
  const lunch = await box(
    page,
    'article[aria-label="Which topic should we review next?"]'
  );
  const tools = await box(
    page,
    'article[aria-label="Which tools did you use this week?"]'
  );
  expect(Math.abs(lunch.y - tools.y)).toBeLessThan(4);
  expect(await horizontalOverflow(page)).toBeNull();
});

test('the analysis column sticks only once the poll card is wide', async ({
  page,
}) => {
  const position = () =>
    page
      .locator(ANALYSIS)
      .evaluate((element) => getComputedStyle(element.parentElement!).position);
  await page.setViewportSize({ width: 1732, height: 1000 });
  await open(page);
  expect(await position()).toBe('sticky');
  await page.setViewportSize({ width: 700, height: 1000 });
  expect(await position()).toBe('static');
});

test.describe('phone', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test('a phone pane stacks one column with 44px targets and no sideways scroll', async ({
    page,
  }) => {
    for (const theme of ['light', 'dark']) {
      await open(page, 'wide', theme);
      const answers = await box(
        page,
        `${OPEN_POLL} section[aria-label="Results"]`
      );
      const analysis = await box(page, ANALYSIS);
      expect(analysis.y).toBeGreaterThanOrEqual(answers.y + answers.height);
      expect(await horizontalOverflow(page)).toBeNull();
      for (const name of ['New poll', 'Draft with Mira', 'Preview']) {
        const target = await box(page, `button:has-text("${name}")`);
        expect(target.height).toBeGreaterThanOrEqual(44);
      }
    }
  });
});

test('result bars grow in only when motion is allowed', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 900 });
  const animation = () =>
    page
      .locator(
        'article[aria-label="Which tools did you use this week?"] [data-slot="progress-indicator"]'
      )
      .first()
      .evaluate((element) => getComputedStyle(element).animationName);

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await open(page, 'results');
  expect(await animation()).not.toBe('none');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, 'results');
  expect(await animation()).toBe('none');
});
