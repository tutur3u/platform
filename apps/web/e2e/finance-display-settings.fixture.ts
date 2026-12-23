import { expect, type Locator, type Page, test } from '@playwright/test';

// Finance display settings in a real browser: the top-bar eye button,
// Settings > Finance, the Overview badge and Analytics share saved choices.
// Runs against packages/ui/fixtures/finance-pages (no sign-in, no network):
//   node node_modules/@playwright/test/cli.js test -c apps/web/playwright.finance-display.config.ts

const TEXT = {
  en: {
    audited: 'Audited balance mode',
    badgeAudited: 'Wallet balances: Audited',
    badgeLedger: 'Wallet balances: Ledger',
    hide: 'Hide numbers',
    include: 'Include Confidential',
    ledger: 'Ledger balance mode',
    show: 'Show numbers',
  },
  vi: {
    audited: 'Chế độ số dư đã kiểm tra',
    badgeAudited: 'Số dư ví: Đã kiểm tra',
    badgeLedger: 'Số dư ví: Sổ cái',
    hide: 'Ẩn số liệu',
    include: 'Bao gồm bảo mật',
    ledger: 'Chế độ số dư sổ cái',
    show: 'Hiển thị số liệu',
  },
} as const;
type Locale = keyof typeof TEXT;

const SIZES = [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
];
const HIDDEN = '•••••';
// Grouped amounts such as 62,000,000 or 62.000.000.
const AMOUNT = /\d{1,3}(?:[.,]\d{3}){2,}/;
const WITH_CONFIDENTIAL = /62[.,]000[.,]000/;
const WITHOUT_CONFIDENTIAL = /41[.,]000[.,]000/;

const open = (page: Page, name: string, locale: Locale = 'en', extra = '') =>
  page.goto(`/?page=${name}&persist=1&locale=${locale}${extra}`);

/** Every request the page made is answered and painted. */
const answered = (page: Page) =>
  expect(page.locator('html')).toHaveAttribute('data-requests', 'idle');

const amounts = (page: Page) =>
  page.getByRole('main').evaluate((main) => (main as HTMLElement).innerText);

/** Moves focus with Tab alone, the way a keyboard user gets there. */
async function tabTo(page: Page, target: Locator) {
  for (let i = 0; i < 12; i += 1) {
    await page.keyboard.press('Tab');
    if (await target.evaluate((node) => node === document.activeElement))
      return;
  }
  throw new Error('Tab never reached the control');
}

const focusStyle = (target: Locator) =>
  target.evaluate((node) => {
    for (const animation of node.getAnimations()) animation.finish();
    const { boxShadow, outlineStyle, outlineWidth } = getComputedStyle(node);
    return [boxShadow, outlineStyle, outlineWidth].join('|');
  });

/** Text that leaves the viewport, is cut off, or makes the page pan. */
const layoutErrors = (page: Page) =>
  page.evaluate(() => {
    const errors: string[] = [];
    const root = document.documentElement;
    if (root.scrollWidth > innerWidth)
      errors.push(`page is ${root.scrollWidth}px wide in ${innerWidth}px`);
    for (const node of document.querySelectorAll<HTMLElement>(
      'main button, main h1, main [data-slot="badge"], main [data-slot="settings-row-title"], main [data-slot="settings-row-description"]'
    )) {
      const box = node.getBoundingClientRect();
      if (!box.width) continue;
      const name = node.getAttribute('aria-label') ?? node.innerText;
      if (box.left < 0 || box.right > innerWidth + 0.5)
        errors.push(`"${name}" leaves the viewport`);
      if (
        node.dataset.slot !== 'switch' &&
        node.scrollWidth > node.clientWidth + 1
      )
        errors.push(`"${name}" is cut off`);
    }
    return errors;
  });

for (const size of SIZES) {
  test.describe(`${size.width}px`, () => {
    test.use({ viewport: size });

    for (const locale of ['en', 'vi'] as const) {
      const text = TEXT[locale];

      test(`fits every surface in ${locale}`, async ({ page }) => {
        for (const name of ['overview', 'analytics', 'settings']) {
          await open(page, name, locale);
          await expect(page.getByText(HIDDEN).first()).toBeVisible();
          expect(await layoutErrors(page), `${name}, hidden`).toEqual([]);

          await page.getByRole('button', { name: text.show }).click();
          await expect(page.getByText(AMOUNT).first()).toBeVisible();
          expect(await layoutErrors(page), `${name}, shown`).toEqual([]);
          await page.getByRole('button', { name: text.hide }).click();
        }
      });

      test(`shows the whole balance badge in ${locale}`, async ({ page }) => {
        await open(page, 'settings', locale);
        const badge = page.locator('[data-slot="badge"]');
        await expect(badge).toHaveText(text.badgeLedger);
        await page.getByRole('tab', { name: text.audited }).click();
        await expect(badge).toHaveText(text.badgeAudited);
        expect(
          await badge.evaluate((node) => {
            const box = node.getBoundingClientRect();
            const label = document.createRange();
            label.selectNodeContents(node);
            const words = label.getBoundingClientRect();
            return (
              words.left >= box.left &&
              words.right <= box.right &&
              box.right <= innerWidth
            );
          })
        ).toBe(true);
      });
    }

    test('the eye button is named, reachable and works from the keyboard', async ({
      page,
    }) => {
      await open(page, 'overview');
      const show = page.getByRole('button', { name: 'Show numbers' });
      const hide = page.getByRole('button', { name: 'Hide numbers' });
      await expect(show).toHaveCount(1);
      await expect(show).toHaveAttribute('title', 'Show numbers');
      const box = (await show.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(24);

      const resting = await focusStyle(show);
      await tabTo(page, show);
      expect(await focusStyle(show)).not.toBe(resting);

      await page.keyboard.press('Space');
      await expect(hide).toBeFocused();
      await expect(page.getByText(WITH_CONFIDENTIAL).first()).toBeVisible();
      await page.keyboard.press('Enter');
      await expect(show).toBeFocused();
      await expect(page.getByText(HIDDEN).first()).toBeVisible();
      expect(await amounts(page)).not.toMatch(AMOUNT);
    });

    test('every setting works from the keyboard and applies at once', async ({
      page,
    }) => {
      await open(page, 'settings');
      const hide = page.getByRole('switch', { name: TEXT.en.hide });
      const include = page.getByRole('switch', { name: TEXT.en.include });
      const ledger = page.getByRole('tab', { name: TEXT.en.ledger });
      const audited = page.getByRole('tab', { name: TEXT.en.audited });
      await expect(include).toBeVisible();

      const resting = await focusStyle(hide);
      await tabTo(page, hide);
      expect(await focusStyle(hide)).not.toBe(resting);
      await page.keyboard.press('Space');
      await expect(hide).not.toBeChecked();
      // The top bar and the Overview behind the settings follow.
      await expect(
        page.getByRole('button', { name: 'Hide numbers' })
      ).toBeVisible();
      await expect(page.getByText(WITH_CONFIDENTIAL).first()).toBeVisible();

      await tabTo(page, include);
      await page.keyboard.press('Space');
      await expect(include).not.toBeChecked();
      await expect(page.getByText(WITHOUT_CONFIDENTIAL).first()).toBeVisible();
      await expect(page.getByText(WITH_CONFIDENTIAL)).toHaveCount(0);

      await tabTo(page, ledger);
      await page.keyboard.press('ArrowRight');
      await expect(audited).toBeFocused();
      await expect(audited).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('[data-slot="badge"]')).toHaveText(
        TEXT.en.badgeAudited
      );
    });

    test('settings rows sit flush with a hairline between them', async ({
      page,
    }) => {
      await open(page, 'settings');
      const rows = page.locator(
        '[data-slot="settings-card"] [data-slot="settings-row"]'
      );
      await expect(rows).toHaveCount(4);
      const seams = await rows.evaluateAll((nodes) =>
        nodes.slice(1).map((node, i) => {
          const above = nodes[i]!;
          return {
            gap: Math.round(
              node.getBoundingClientRect().top -
                above.getBoundingClientRect().bottom
            ),
            line:
              parseFloat(getComputedStyle(above).borderBottomWidth) +
              parseFloat(getComputedStyle(node).borderTopWidth),
          };
        })
      );
      expect(seams).toEqual(Array(3).fill({ gap: 0, line: 1 }));
    });

    test('choices survive navigation and reload', async ({ page }) => {
      await open(page, 'settings');
      await page.getByRole('switch', { name: TEXT.en.hide }).click();
      await page.getByRole('switch', { name: TEXT.en.include }).click();
      await page.getByRole('tab', { name: TEXT.en.audited }).click();

      for (const name of ['overview', 'analytics']) {
        await open(page, name);
        await page.reload();
        await expect(
          page.getByRole('button', { name: 'Hide numbers' })
        ).toHaveCount(1);
        await expect(
          page.getByText(WITHOUT_CONFIDENTIAL).first()
        ).toBeVisible();
        await expect(page.getByText(WITH_CONFIDENTIAL)).toHaveCount(0);
        await expect(page.getByText(HIDDEN)).toHaveCount(0);
      }

      await page.getByRole('button', { name: 'Hide numbers' }).click();
      await open(page, 'settings');
      await expect(
        page.getByRole('switch', { name: TEXT.en.hide })
      ).toBeChecked();
      await expect(
        page.getByRole('switch', { name: TEXT.en.include })
      ).not.toBeChecked();
      await expect(
        page.getByRole('tab', { name: TEXT.en.audited })
      ).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('[data-slot="badge"]')).toHaveText(
        TEXT.en.badgeAudited
      );
    });

    test('hidden amounts never flash while a page loads', async ({ page }) => {
      await page.addInitScript((source) => {
        const amount = new RegExp(source);
        const seen: string[] = [];
        Object.assign(window, { seenAmounts: seen });
        new MutationObserver(() => {
          const found = document.body?.textContent?.match(amount);
          if (found) seen.push(found[0]);
        }).observe(document, {
          characterData: true,
          childList: true,
          subtree: true,
        });
      }, AMOUNT.source);
      const seen = () =>
        page.evaluate(
          () => (window as unknown as { seenAmounts: string[] }).seenAmounts
        );

      for (const name of ['overview', 'analytics']) {
        await open(page, name);
        await expect(page.getByText(HIDDEN).first()).toBeVisible();
        await answered(page);
        expect(await seen(), name).toEqual([]);
      }
      // The observer does see amounts once they are shown.
      await page.getByRole('button', { name: 'Show numbers' }).click();
      await expect.poll(async () => (await seen()).length).toBeGreaterThan(0);
    });
  });
}

test('a viewer without permission gets no confidential switch', async ({
  page,
}) => {
  await open(page, 'settings', 'en', '&permission=denied');
  await expect(page.getByRole('switch', { name: TEXT.en.hide })).toBeVisible();
  await answered(page);
  await expect(page.getByRole('switch')).toHaveCount(1);
});
