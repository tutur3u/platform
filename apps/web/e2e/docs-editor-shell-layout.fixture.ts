import { expect, type Page, test } from '@playwright/test';

// Runs against packages/ui/fixtures/web-docs-editor (port 5215): Web's
// Documents editor inside the real dashboard Structure shell.
//   bunx vite build --config packages/ui/fixtures/web-docs-editor/vite.config.ts --outDir <dir>
//   bunx vite preview --config packages/ui/fixtures/web-docs-editor/vite.config.ts --outDir <dir>
//   bunx playwright test -c apps/web/playwright.docs-editor-shell.config.ts
// Every check reads computed geometry and hit-testing, so it holds across
// platforms and font rendering. DOCS_EDITOR_SHOTS=<dir> also saves screenshots.

const THEMES = ['light', 'dark'] as const;
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

type Box = { left: number; top: number; right: number; bottom: number };

async function open(page: Page, query: string) {
  await page.goto(`/?${query}`);
  await expect(page.locator('.ProseMirror')).toBeVisible();
  // The hover panel and drawer fade in; measure once every finite animation
  // and transition on the page has finished.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document
            .getAnimations()
            .filter(
              (animation) =>
                animation.playState === 'running' &&
                animation.effect?.getComputedTiming().iterations !== Infinity
            ).length
      )
    )
    .toBe(0);
}

/** The shell surfaces and the editor's chrome, as viewport boxes. */
function measure(page: Page) {
  return page.evaluate(() => {
    const box = (el: Element | null): Box | null => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    };
    const main = document.querySelector('main');
    const header = main?.querySelector('[data-docs-print-hide]') ?? null;
    const toolbar = main?.querySelector('div.sticky') ?? null;
    return {
      sidebar: box(document.querySelector('[data-slot="app-sidebar"]')),
      topBar: box(document.querySelector('[data-slot="mobile-top-bar"]')),
      editor: box(header?.parentElement ?? null),
      header: box(header),
      toolbar: box(toolbar),
      body: box(main?.querySelector('.ProseMirror') ?? null),
      viewport: { width: innerWidth, height: innerHeight },
    };
  });
}

/** True when the topmost element at (x, y) belongs to `selector`. */
function hitIs(page: Page, x: number, y: number, selector: string) {
  return page.evaluate(
    ([px, py, sel]) =>
      !!document
        .elementFromPoint(px as number, py as number)
        ?.closest(sel as string),
    [x, y, selector] as const
  );
}

const midY = (b: Box) => (b.top + b.bottom) / 2;

async function shoot(page: Page, name: string) {
  const dir = process.env.DOCS_EDITOR_SHOTS;
  const shot = await page.screenshot({
    path: dir ? `${dir}/${name}.png` : undefined,
  });
  await test.info().attach(name, { body: shot, contentType: 'image/png' });
}

/** Editor chrome and body start right of the sidebar and never under it. */
async function expectBesideSidebar(page: Page, name: string) {
  const m = await measure(page);
  expect(m.sidebar, 'sidebar').not.toBeNull();
  for (const part of ['header', 'toolbar', 'body'] as const) {
    expect(m[part], part).not.toBeNull();
    expect(m[part]!.left, `${name}: ${part} left`).toBeGreaterThanOrEqual(
      m.sidebar!.right - 1
    );
  }
}

for (const theme of THEMES) {
  test.describe(`docs editor in the dashboard shell (${theme})`, () => {
    test('hover panel paints above the editor header, toolbar and body', async ({
      page,
    }) => {
      await page.setViewportSize(DESKTOP);
      await open(page, `theme=${theme}&behavior=hover&open=1`);
      await shoot(page, `desktop-hover-open-${theme}`);
      const m = await measure(page);
      expect(m.sidebar!.right).toBeGreaterThan(200);
      // Sample the panel across each editor band, not only its edge.
      for (const part of ['header', 'toolbar', 'body'] as const) {
        const y = part === 'body' ? m.body!.top + 24 : midY(m[part]!);
        for (const x of [24, m.sidebar!.right / 2, m.sidebar!.right - 12])
          expect(
            await hitIs(page, x, y, '[data-slot="app-sidebar"]'),
            `${part} band at x=${Math.round(x)} shows the sidebar panel`
          ).toBe(true);
      }
    });

    test('hover rail at rest keeps the editor beside it', async ({ page }) => {
      await page.setViewportSize(DESKTOP);
      await open(page, `theme=${theme}&behavior=hover`);
      await shoot(page, `desktop-hover-rail-${theme}`);
      await expectBesideSidebar(page, 'rail');
    });

    for (const behavior of ['expanded', 'collapsed'] as const) {
      test(`${behavior} sidebar keeps the editor beside it`, async ({
        page,
      }) => {
        await page.setViewportSize(DESKTOP);
        await open(page, `theme=${theme}&behavior=${behavior}`);
        await shoot(page, `desktop-${behavior}-${theme}`);
        await expectBesideSidebar(page, behavior);
        const m = await measure(page);
        // The editor fills the column height without pushing the page.
        expect(m.editor!.bottom).toBeLessThanOrEqual(m.viewport.height + 1);
      });
    }

    test('toolbar and header stay put while the document scrolls', async ({
      page,
    }) => {
      await page.setViewportSize(DESKTOP);
      await open(page, `theme=${theme}&behavior=expanded`);
      const before = await measure(page);
      await page.mouse.move(
        (before.body!.left + before.body!.right) / 2,
        before.viewport.height - 120
      );
      await page.mouse.wheel(0, 1600);
      await expect
        .poll(async () => (await measure(page)).body!.top)
        .toBeLessThan(before.body!.top - 200);
      const after = await measure(page);
      expect(after.body!.top, 'document scrolled').toBeLessThan(
        before.body!.top - 200
      );
      expect(Math.abs(after.header!.top - before.header!.top)).toBeLessThan(1);
      // The toolbar sticks at -1px so its top border tucks under the column
      // edge: it may settle one pixel up, never further.
      expect(
        Math.abs(after.toolbar!.top - before.toolbar!.top)
      ).toBeLessThanOrEqual(1);
      expect(after.toolbar!.top).toBeGreaterThanOrEqual(
        after.header!.bottom - 1
      );
      await shoot(page, `desktop-scrolled-${theme}`);
    });

    test('phone top bar stays above the editor, which fits below it', async ({
      page,
    }) => {
      await page.setViewportSize(PHONE);
      await open(page, `theme=${theme}&behavior=hover`);
      await shoot(page, `phone-${theme}`);
      const m = await measure(page);
      expect(m.topBar).not.toBeNull();
      expect(
        await hitIs(
          page,
          m.viewport.width / 2,
          midY(m.topBar!),
          '[data-slot="mobile-top-bar"]'
        )
      ).toBe(true);
      expect(m.header!.top).toBeGreaterThanOrEqual(m.topBar!.bottom - 1);
      expect(m.editor!.left).toBeGreaterThanOrEqual(0);
      expect(m.editor!.right).toBeLessThanOrEqual(m.viewport.width);
      expect(m.editor!.bottom).toBeLessThanOrEqual(m.viewport.height + 1);
    });

    test('phone drawer covers the editor chrome', async ({ page }) => {
      await page.setViewportSize(PHONE);
      await open(page, `theme=${theme}&behavior=hover&open=1`);
      await shoot(page, `phone-drawer-${theme}`);
      const m = await measure(page);
      for (const part of ['header', 'toolbar'] as const)
        for (const x of [24, m.viewport.width / 2, m.viewport.width - 24])
          expect(
            await hitIs(
              page,
              x,
              midY(m[part]!),
              '[data-slot="app-sidebar"],[data-slot="sidebar-backdrop"]'
            ),
            `${part} band at x=${Math.round(x)} is covered by the drawer`
          ).toBe(true);
    });
  });
}
