import { expect, type Page, test } from '@playwright/test';

// Runs against packages/meet-core/fixtures/meet-activities (vite, port 5213),
// which mounts the real StageLayoutView, shared-document editor and presence
// components. Only the transport is local (a remote Yjs/awareness peer).
//   bunx vite --config packages/meet-core/fixtures/meet-activities/vite.config.ts
//   bunx playwright test -c apps/web/playwright.meet-activities.config.ts

const DOC_PANE = 'section[data-pane-id][aria-label="Shared document"]';
const QA_PANE = 'section[data-pane-id][aria-label="Q&A"]';
const COLOR_CLASS =
  /\b(?:ring|border|bg|text)-(?:red|blue|green|sky|indigo|violet|purple|pink|amber|yellow|emerald|orange|rose|cyan|teal|lime|fuchsia)-\d{2,3}\b/;

async function stickyChromeBottom(page: Page) {
  return page.evaluate(() => {
    const scroller = document.querySelector('[data-testid="doc-scroll"]');
    if (!scroller) throw new Error('shared document scroller is missing');
    const top = scroller.getBoundingClientRect().top;
    let bottom = top;
    for (const element of scroller.querySelectorAll<HTMLElement>('*')) {
      if (getComputedStyle(element).position !== 'sticky') continue;
      const rect = element.getBoundingClientRect();
      if (rect.top <= top + 1 && rect.bottom > bottom) bottom = rect.bottom;
    }
    return bottom;
  });
}

test('multiplayer caret labels near the top flip below and clear the sticky toolbar', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?theme=dark&ui=sorbet');

  const topLabel = page.locator(
    '.collaboration-carets__label[data-user-id="u-player-2"]'
  );
  const lowerLabel = page.locator(
    '.collaboration-carets__label[data-user-id="u-player-3"]'
  );
  await expect(topLabel).toBeVisible();
  // Measure only after web fonts for the rendered labels have loaded.
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await expect(topLabel).toHaveAttribute('data-placement', 'bottom');
  await expect(lowerLabel).toHaveAttribute('data-placement', 'top');

  const toolbarBottom = await stickyChromeBottom(page);
  const labelTop = await topLabel.evaluate(
    (element) => element.getBoundingClientRect().top
  );
  expect(labelTop).toBeGreaterThanOrEqual(toolbarBottom);

  // Moving a remote caret under the sticky toolbar without a local scroll
  // must flip its label below too.
  await page.evaluate(() => {
    (
      window as unknown as {
        __moveRemoteCaret?: (id: string, block: number, offset: number) => void;
      }
    ).__moveRemoteCaret?.('u-player-3', 0, 1);
  });
  await expect(lowerLabel).toHaveAttribute('data-placement', 'bottom');
  const movedTop = await lowerLabel.evaluate(
    (element) => element.getBoundingClientRect().top
  );
  expect(movedTop).toBeGreaterThanOrEqual(toolbarBottom);

  // Scrolling the document keeps the flipped label clear of the toolbar.
  await page.locator('[data-testid="doc-scroll"]').evaluate((element) => {
    element.scrollTop = 4;
    element.dispatchEvent(new Event('scroll'));
  });
  await expect(topLabel).toHaveAttribute('data-placement', 'bottom');
  const scrolledTop = await topLabel.evaluate(
    (element) => element.getBoundingClientRect().top
  );
  expect(scrolledTop).toBeGreaterThanOrEqual(await stickyChromeBottom(page));
});

test('dark-mode focused pane marks focus with the primary token border and a soft primary ring', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?theme=dark&ui=sorbet');

  const qaPane = page.locator(QA_PANE);
  await expect(qaPane).toHaveAttribute('data-focused', 'true');
  const classes = (await qaPane.getAttribute('class')) ?? '';
  const tokens = classes.split(/\s+/);
  expect(tokens).toContain('border-primary');
  expect(tokens).toContain('ring-primary/30');
  expect(classes).not.toContain('border-ring');
  expect(classes).not.toMatch(COLOR_CLASS);

  // The unfocused document pane shares the same focus treatment.
  const docPane = page.locator(DOC_PANE);
  await expect(docPane).not.toHaveAttribute('data-focused', 'true');
  const docClasses = (await docPane.getAttribute('class')) ?? '';
  expect(docClasses).not.toMatch(COLOR_CLASS);
});

test('every activity pane shows one consistent set of window controls', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?theme=dark&ui=sorbet');

  // Each pane shows exactly one full screen control: the pane-level one for the
  // document, and Q&A's own header action (the pane-level one is suppressed).
  const fullscreenCount = { [DOC_PANE]: 1, [QA_PANE]: 1 } as const;
  for (const pane of [DOC_PANE, QA_PANE]) {
    await expect(
      page.locator(`${pane} > header button[aria-label^="Close "]`)
    ).toHaveCount(1);
    const names = await page
      .locator(`${pane} > header button`)
      .evaluateAll((buttons) =>
        buttons.map((button) => button.getAttribute('aria-label') ?? '')
      );
    // No control appears twice in one header.
    expect(new Set(names).size).toBe(names.length);
    // Exactly one maximize and one close, and one full screen where it exists.
    expect(names.filter((name) => /^Maximize /.test(name))).toHaveLength(1);
    expect(names.filter((name) => /^Close /.test(name))).toHaveLength(1);
    expect(names.filter((name) => /full screen/i.test(name))).toHaveLength(
      fullscreenCount[pane]
    );
  }
});

test('members close an activity from its X in one tap, with no menu or native dialog', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  let nativeDialog = false;
  page.on('dialog', () => {
    nativeDialog = true;
  });
  await page.goto('/?theme=dark&ui=sorbet');

  const qaPane = page.locator(QA_PANE);
  await qaPane.getByRole('button', { name: 'Close Q&A' }).click();
  await expect(page.getByRole('menuitem')).toHaveCount(0);
  await expect(qaPane).toHaveCount(0);
  expect(nativeDialog).toBe(false);
});

test('hosts see "Close for everyone" in the same menu and it closes the activity', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?theme=dark&ui=sorbet&role=host');

  const qaPane = page.locator(QA_PANE);
  await qaPane.getByRole('button', { name: 'Close Q&A' }).click();
  await expect(
    page.getByRole('menuitem', { name: 'Close for me', exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('menuitem', { name: 'Close for everyone', exact: true })
  ).toBeVisible();
  await page
    .getByRole('menuitem', { name: 'Close for everyone', exact: true })
    .click();
  await expect(qaPane).toHaveCount(0);
  const closed = await page.evaluate(
    () =>
      (window as unknown as { __closedForEveryone?: string[] })
        .__closedForEveryone ?? []
  );
  expect(closed).toEqual(['tool:live-qa']);
});

test('activity headers and the dock show presence without duplicating activity chips on tiles', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?theme=dark&ui=sorbet');

  // One presence row per activity header, using the same component.
  await expect(
    page.locator(`${DOC_PANE} [data-activity-presence="document"]`)
  ).toBeVisible();
  await expect(
    page.locator(`${QA_PANE} [data-activity-presence="tool:live-qa"]`)
  ).toBeVisible();
  await expect(
    page.locator(
      '[data-activity-presence="tool:live-qa"] [aria-label="Player 3 (following)"]'
    )
  ).toBeVisible();
  await expect(page.locator('[data-activity-presence]')).toHaveCount(2);

  // Compact indicator on the Activities dock.
  await expect(page.locator('[data-activities-dock-presence]')).toBeVisible();
  await expect(
    page.locator('[data-activities-dock-presence] [data-presence-avatar]')
  ).toHaveCount(2);

  // The document header identifies its participant. The tile shows their name only.
  await expect(
    page.locator(
      `${DOC_PANE} [data-activity-presence="document"] [aria-label="Player 2"]`
    )
  ).toBeVisible();
  const tile = page.getByTestId(
    'participant-00000000-0000-4000-8000-000000000001-camera'
  );
  await expect(tile.getByText('Player 2', { exact: true })).toBeVisible();
  await expect(tile.locator('[data-participant-activity]')).toHaveCount(0);
});
