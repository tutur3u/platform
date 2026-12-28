import { expect, type Page, test } from '@playwright/test';
import enMessages from '../../meet/messages/en.json';
import viMessages from '../../meet/messages/vi.json';

// Real layout of the call's phone header, bar, More menu and the pre-join
// stages, against packages/meet-core/fixtures/meet-activities/phone-scene.tsx.

const MESSAGES = {
  en: enMessages.meet.call,
  vi: viMessages.meet.call,
} as const;
const call = MESSAGES.en;
// The visible height with the browser's bars shown, then hidden.
const PHONES = [
  [320, 454],
  [320, 568],
  [390, 664],
  [390, 797],
  [430, 739],
  [430, 885],
] as const;
const RECENT_KEY = 'meet:recent-reaction-emoji';

test.use({ hasTouch: true, isMobile: true });

const open = (page: Page, query: string) =>
  page.goto(`/settings.html?${query}`);

/** Space between an element and the bottom edge of the visible page, in px. */
const gapBelow = (page: Page, selector: string) =>
  page
    .locator(selector)
    .evaluate(
      (element) => window.innerHeight - element.getBoundingClientRect().bottom
    );

const pageOverflow = (page: Page) =>
  page.evaluate(() => {
    const { scrollWidth, scrollHeight } = document.documentElement;
    return {
      x: scrollWidth - window.innerWidth,
      y: scrollHeight - window.innerHeight,
    };
  });

const JOIN_BAR = 'form[aria-labelledby="prejoin-title"] > :last-child';

test.describe('before joining', () => {
  for (const [width, height] of [...PHONES, [768, 954]] as const)
    for (const query of [
      'scene=prejoin',
      'scene=prejoin&guest=1&locale=vi',
      'scene=prejoin&phase=waiting',
      'scene=prejoin&phase=error&locale=vi',
      'scene=prejoin&guest=1&long=1',
    ])
      test(`Join sits at the bottom edge at ${width}x${height} (${query})`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height });
        await open(page, query);
        await expect(page.locator(JOIN_BAR)).toBeVisible();
        expect(Math.abs(await gapBelow(page, JOIN_BAR))).toBeLessThan(1);
        expect((await pageOverflow(page)).x).toBeLessThanOrEqual(0);
        // Scrolled to the end, the last line above Join is clear of it.
        await page.evaluate(() =>
          window.scrollTo(0, document.body.scrollHeight)
        );
        expect(Math.abs(await gapBelow(page, JOIN_BAR))).toBeLessThan(1);
        const covered = await page.locator(JOIN_BAR).evaluate((bar) => {
          const details = bar.previousElementSibling as HTMLElement;
          return (
            details.getBoundingClientRect().bottom -
            bar.getBoundingClientRect().top
          );
        });
        expect(covered).toBeLessThanOrEqual(0);
      });

  test('a short stage fits a small phone without scrolling', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 454 });
    await open(page, 'scene=prejoin');
    await expect(page.locator(JOIN_BAR)).toBeVisible();
    expect((await pageOverflow(page)).y).toBeLessThanOrEqual(0);
  });

  test('the preview takes the height the details leave', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 797 });
    await open(page, 'scene=prejoin');
    const preview = await page
      .getByRole('region', { name: call.prejoin.preview })
      .boundingBox();
    expect(preview?.height).toBeGreaterThan(350);
  });

  for (const query of ['scene=prejoin', 'scene=prejoin&guest=1&long=1'])
    test(`Join shows at once on a phone held sideways (${query})`, async ({
      page,
    }) => {
      for (const [width, height] of [
        [667, 331],
        [844, 340],
        [932, 380],
      ] as const) {
        await page.setViewportSize({ width, height });
        await open(page, query);
        await expect(page.locator(JOIN_BAR)).toBeVisible();
        expect(Math.abs(await gapBelow(page, JOIN_BAR))).toBeLessThan(1);
        // The preview's own buttons are clear of Join too.
        const devices = await page
          .getByRole('button', { name: call.prejoin.devices })
          .boundingBox();
        const bar = await page.locator(JOIN_BAR).boundingBox();
        expect((devices?.y ?? 0) + (devices?.height ?? 0)).toBeLessThanOrEqual(
          bar?.y ?? 0
        );
      }
    });

  test('a focused name field stays clear of Join while the page is short', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 360 });
    await open(page, 'scene=prejoin&guest=1');
    const field = page.getByRole('textbox');
    await field.focus();
    await field.scrollIntoViewIfNeeded();
    const box = await field.boundingBox();
    const bar = await page.locator(JOIN_BAR).boundingBox();
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(bar?.y ?? 0);
  });

  test('an admitted guest finds Join at the bottom edge', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 664 });
    await open(page, 'scene=guest-confirm');
    const join = page.getByRole('button', { name: call.prejoin.guest_join });
    const box = await join.boundingBox();
    expect(664 - ((box?.y ?? 0) + (box?.height ?? 0))).toBe(12);
    expect(box?.height).toBeGreaterThanOrEqual(44);
  });

  test('a wide screen keeps Join under the details, beside the preview', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, 'scene=prejoin');
    const preview = await page
      .getByRole('region', { name: call.prejoin.preview })
      .boundingBox();
    const join = await page.locator(JOIN_BAR).boundingBox();
    expect(join?.x).toBeGreaterThan((preview?.x ?? 0) + (preview?.width ?? 0));
    expect(join?.y).toBeLessThan((preview?.y ?? 0) + (preview?.height ?? 0));
  });
});

test.describe('in the call', () => {
  for (const [width, height] of PHONES)
    test(`the bar ends at the bottom edge and the header has three plain buttons at ${width}x${height}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await open(page, 'scene=phone-call&unread=3');
      const controls = page.locator('[data-slot="call-phone-header-controls"]');
      await expect(controls.getByRole('button')).toHaveCount(3);
      expect(await gapBelow(page, '[data-slot="call-control-frame"]')).toBe(0);
      expect(await pageOverflow(page)).toEqual({ x: 0, y: 0 });
      const look = await controls.evaluate((group) => {
        const style = getComputedStyle(group);
        const boxes = [...group.querySelectorAll('button')].map((button) =>
          button.getBoundingClientRect()
        );
        return {
          border: style.borderTopWidth,
          background: style.backgroundColor,
          sizes: boxes.map((box) => Math.min(box.width, box.height)),
          gaps: boxes
            .slice(1)
            .map((box, index) => Math.round(box.left - boxes[index]!.right)),
        };
      });
      expect(look.border).toBe('0px');
      expect(look.background).toBe('rgba(0, 0, 0, 0)');
      for (const size of look.sizes) expect(size).toBeGreaterThanOrEqual(44);
      expect(look.gaps).toEqual([8, 8]);
    });

  for (const width of [320, 390])
    test(`200% text causes no sideways scroll at ${width} px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 568 });
      await open(page, 'scene=phone-call&unread=3');
      await page.evaluate(() => {
        document.documentElement.style.fontSize = '200%';
      });
      const controls = page.locator('[data-slot="call-phone-header-controls"]');
      await expect(controls).toBeVisible();
      await expect.poll(async () => (await pageOverflow(page)).x).toBe(0);
      for (const button of await controls.getByRole('button').all()) {
        const box = await button.boundingBox();
        expect(box?.x).toBeGreaterThanOrEqual(0);
        expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
        expect(box?.height).toBeGreaterThanOrEqual(44);
      }
      // The unread count leaves the icon under it readable.
      const badge = await controls
        .getByRole('button', { name: call.chat })
        .getByText('3')
        .boundingBox();
      expect(badge?.width).toBeLessThanOrEqual(26);
    });

  const barButtons = (page: Page) =>
    page
      .locator('[data-slot="call-control-bar"] button:visible')
      .evaluateAll((all) =>
        all.map((button) => {
          const { left, right, width } = button.getBoundingClientRect();
          return { left, right, width };
        })
      );
  const gapsOf = (boxes: { left: number; right: number }[]) =>
    boxes.slice(1).map((box, index) => box.left - boxes[index]!.right);

  for (const [width, height] of [
    ...PHONES,
    [568, 320],
    [667, 331],
    [767, 900],
  ] as const)
    test(`the bar's five controls sit together, 8 px apart, at ${width}x${height}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await open(page, 'scene=phone-call');
      await expect.poll(async () => (await barButtons(page)).length).toBe(5);
      const boxes = await barButtons(page);
      for (const gap of gapsOf(boxes)) expect(gap).toBeCloseTo(8, 0);
      for (const box of boxes) expect(box.width).toBeGreaterThanOrEqual(44);
      expect(boxes[0]!.left).toBeCloseTo(width - boxes[4]!.right, 0);
      expect((await pageOverflow(page)).x).toBe(0);
    });

  for (const [width, height] of [
    [844, 340],
    [932, 380],
  ] as const)
    test(`a phone held sideways keeps Leave with the other controls at ${width}x${height}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await open(page, 'scene=phone-call');
      const controls = page.locator(
        '[data-slot="call-bar-controls"] button:visible, [data-slot="call-bar-leave"] button'
      );
      await expect(controls.last()).toBeVisible();
      const boxes = await controls.evaluateAll((all) =>
        all.map((button) => {
          const { left, right } = button.getBoundingClientRect();
          return { left, right };
        })
      );
      expect(boxes.length).toBeGreaterThan(6);
      for (const gap of gapsOf(boxes)) expect(gap).toBeCloseTo(8, 0);
      const middle = (boxes[0]!.left + boxes.at(-1)!.right) / 2;
      expect(Math.abs(middle - width / 2)).toBeLessThan(24);
      expect((await pageOverflow(page)).x).toBe(0);
    });

  for (const width of [280, 320, 390, 430])
    for (const text of ['125%', '150%', '200%'])
      test(`the bar's gap shrinks evenly and never goes under 4 px at ${width} px with ${text} text`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 664 });
        await open(page, 'scene=phone-call');
        await page.evaluate((size) => {
          document.documentElement.style.fontSize = size;
          window.dispatchEvent(new Event('resize'));
        }, text);
        // The minimum gap can already fit while ResizeObserver is still
        // moving controls into More. Check one row snapshot per attempt.
        await expect(async () => {
          const boxes = await barButtons(page);
          expect(boxes.length).toBeGreaterThanOrEqual(3);
          const gaps = gapsOf(boxes);
          expect(Math.min(...gaps)).toBeGreaterThan(3.9);
          expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(0.5);
          expect(Math.max(...gaps)).toBeLessThanOrEqual(8.5);
          expect(boxes[0]!.left).toBeGreaterThanOrEqual(0);
          expect(boxes.at(-1)!.right).toBeLessThanOrEqual(width);
          expect((await pageOverflow(page)).x).toBe(0);
        }).toPass({ timeout: 5000 });
      });

  test('a tablet keeps Leave at the trailing edge', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    await open(page, 'scene=phone-call');
    const leave = await page
      .locator('[data-slot="call-control-bar"]')
      .getByRole('button', { name: call.leave, exact: true })
      .boundingBox();
    expect((leave?.x ?? 0) + (leave?.width ?? 0)).toBeGreaterThan(800);
  });

  for (const recent of [
    [],
    ['\u{1F984}'],
    ['\u{1F984}', '\u{1F680}', '\u{1F35C}'],
  ])
    for (const width of [320, 390, 430, 767, 768])
      test(`reactions stay on one row with ${recent.length} recent emoji at ${width} px`, async ({
        page,
      }) => {
        await page.addInitScript(
          ([key, value]) => localStorage.setItem(key!, value!),
          [RECENT_KEY, JSON.stringify(recent)]
        );
        await page.setViewportSize({ width, height: 700 });
        await open(page, 'scene=phone-call');
        await page.locator('[data-call-more-trigger]').click();
        const menu = page.getByRole('dialog', { name: call.more_actions });
        const group = menu.getByRole('group', {
          name: call.reactions,
          exact: true,
        });
        const buttons = group.getByRole('button');
        await expect(buttons).toHaveCount(7 + recent.length);
        const tops = await buttons.evaluateAll((all) =>
          all.map((button) => Math.round(button.getBoundingClientRect().top))
        );
        expect(new Set(tops).size).toBe(1);
        // "+" is in view before any scrolling, and stays there after it.
        const more = group.getByRole('button', { name: call.reaction_more });
        const inside = async () => {
          const box = await more.boundingBox();
          const frame = await menu.boundingBox();
          return (
            (box?.x ?? 0) + (box?.width ?? 0) <=
            (frame?.x ?? 0) + (frame?.width ?? 0)
          );
        };
        expect(await inside()).toBe(true);
        const row = group.locator('[data-slot="call-reaction-row"]');
        const hidden = await row.evaluate(
          (element) => element.scrollWidth - element.clientWidth
        );
        if (width === 320) expect(hidden).toBeGreaterThan(0);
        // The fade shows on exactly the side that has more.
        if (hidden > 1) {
          await expect(row).toHaveAttribute('data-more-after', '');
          await expect(row).not.toHaveAttribute('data-more-before', '');
          // One button is cut in half at the edge, so the row never looks
          // complete while there is more.
          const shown = await row.evaluate((element) => {
            const edge = element.getBoundingClientRect().right;
            return [...element.children].map((child) => {
              const box = child.getBoundingClientRect();
              return (edge - box.left) / box.width;
            });
          });
          expect(shown.some((part) => part > 0.4 && part < 0.6)).toBe(true);
          await row.evaluate((element) => {
            element.scrollLeft = element.scrollWidth;
          });
          await expect(row).toHaveAttribute('data-more-before', '');
          await expect(row).not.toHaveAttribute('data-more-after', '');
          expect(await inside()).toBe(true);
        } else await expect(row).not.toHaveAttribute('data-more-after', '');
        expect((await pageOverflow(page)).x).toBe(0);
      });

  for (const [width, name] of [
    [320, call.reaction_wow],
    [390, call.reaction_celebrate],
  ] as const)
    test(`a tap on the half-cut reaction sends it at ${width} px`, async ({
      page,
    }) => {
      await page.addInitScript(
        (key) =>
          localStorage.setItem(key, '["\u{1F984}","\u{1F680}","\u{1F35C}"]'),
        RECENT_KEY
      );
      await page.setViewportSize({ width, height: 700 });
      await open(page, 'scene=phone-call');
      await page.locator('[data-call-more-trigger]').click();
      const menu = page.getByRole('dialog', { name: call.more_actions });
      const row = menu.locator('[data-slot="call-reaction-row"]');
      await expect(row).toHaveAttribute('data-more-after', '');
      // Raw coordinates: locator.tap() would scroll the button into view.
      const edge = await row.evaluate(
        (element) => element.getBoundingClientRect().right
      );
      const box = await menu.getByRole('button', { name }).boundingBox();
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeGreaterThan(edge);
      await page.touchscreen.tap(
        ((box?.x ?? 0) + edge) / 2,
        (box?.y ?? 0) + (box?.height ?? 0) / 2
      );
      // Sending a reaction closes More.
      await expect(menu).toBeHidden();
    });

  test('arrow keys reach every reaction and bring it into view', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await open(page, 'scene=phone-call');
    await page.locator('[data-call-more-trigger]').click();
    const menu = page.getByRole('dialog', { name: call.more_actions });
    await menu.getByRole('button', { name: call.reaction_like }).focus();
    for (const key of ['heart', 'clap', 'laugh', 'wow', 'celebrate'] as const) {
      await page.keyboard.press('ArrowRight');
      const button = menu.getByRole('button', {
        name: call[`reaction_${key}`],
      });
      await expect(button).toBeFocused();
      await expect(button).toBeInViewport({ ratio: 0.95 });
    }
    await page.keyboard.press('ArrowRight');
    await expect(
      menu.getByRole('button', { name: call.reaction_more })
    ).toBeFocused();
  });

  for (const [width, height] of [...PHONES, [767, 900]] as const)
    test(`More is as wide as the screen and scrolls to its last item at ${width}x${height}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await open(page, 'scene=phone-call&locale=vi');
      await page.locator('[data-call-more-trigger]').click();
      const menu = page.getByRole('dialog', {
        name: MESSAGES.vi.more_actions,
      });
      await expect(menu).toBeVisible();
      await expect
        .poll(async () => {
          const box = await menu.boundingBox();
          return [box?.x, width - (box?.x ?? 0) - (box?.width ?? 0)];
        })
        .toEqual([8, 8]);
      const last = menu.getByRole('button').last();
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport({ ratio: 1 });
    });

  for (const [width, inMore] of [
    [390, 1],
    [1440, 0],
  ] as const)
    test(`Meeting info is offered once at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await open(page, 'scene=phone-call');
      const info = { name: call.meeting_info.button, exact: true };
      await expect(page.getByRole('button', info)).toHaveCount(1 - inMore);
      await page.locator('[data-call-more-trigger]').click();
      const menu = page.getByRole('dialog', { name: call.more_actions });
      await expect(menu).toBeVisible();
      await expect(menu.getByRole('button', info)).toHaveCount(inMore);
    });
});

test.describe('with a mouse', () => {
  test.use({ hasTouch: false, isMobile: false });

  test('reactions wrap instead of hiding behind a swipe', async ({ page }) => {
    await page.addInitScript(
      (key) =>
        localStorage.setItem(key, '["\u{1F984}","\u{1F680}","\u{1F35C}"]'),
      RECENT_KEY
    );
    await page.setViewportSize({ width: 900, height: 800 });
    await open(page, 'scene=phone-call');
    await page.locator('[data-call-more-trigger]').click();
    const group = page
      .getByRole('dialog', { name: call.more_actions })
      .getByRole('group', { name: call.reactions, exact: true });
    const buttons = group.getByRole('button');
    await expect(buttons).toHaveCount(10);
    // One read of the group and its buttons: the menu scales as it opens.
    const { rows, spill } = await group.evaluate((element) => {
      const boxes = [...element.querySelectorAll('button')].map((button) =>
        button.getBoundingClientRect()
      );
      return {
        rows: new Set(boxes.map((box) => Math.round(box.top))).size,
        spill:
          Math.max(...boxes.map((box) => box.right)) -
          element.getBoundingClientRect().right,
      };
    });
    expect(rows).toBe(2);
    expect(spill).toBeLessThan(1);
  });
});
