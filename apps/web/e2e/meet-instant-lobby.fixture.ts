import { expect, type Page, test } from '@playwright/test';

// Runs against packages/ui/fixtures/meetings-page with the meetings-page
// Playwright config. Covers the instant-meeting pre-join stage: it opens on
// the click with no interstitial, and the skeleton and ready states share one
// geometry so nothing moves when the room answers.

const THEMES = ['light', 'dark'] as const;
const WIDTHS = [390, 1440] as const;
const MIC_BLOCKED = 'Microphone unavailable. Check browser permissions.';

/**
 * Boxes of the parts that must not move between skeleton and ready, measured
 * once the microphone preview is live, or once its refusal hint shows.
 */
async function boxes(page: Page, denied = false) {
  if (denied) await expect(page.getByText(MIC_BLOCKED)).toBeVisible();
  else
    await expect(
      page.getByRole('button', { name: 'Mute microphone' })
    ).toBeVisible();
  return page.evaluate(() => {
    const box = (element: Element | null) => {
      const rect = element?.getBoundingClientRect();
      return rect
        ? [rect.x, rect.y, rect.width, rect.height].map(Math.round)
        : null;
    };
    const form = document.querySelector('form');
    return {
      preview: box(document.querySelector('section[aria-label]')),
      title: box(document.querySelector('#prejoin-title')),
      summary: box(form?.children[1] ?? null),
      join: box(form?.querySelector('button[type="submit"]') ?? null),
    };
  });
}

for (const theme of THEMES)
  for (const width of WIDTHS) {
    test(`skeleton and ready share one layout (${theme}, ${width}px)`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/?ui=sorbet&theme=${theme}&view=lobby&state=skeleton`);
      await expect(
        page.getByRole('button', { name: 'Join now' })
      ).toBeEnabled();
      const skeleton = await boxes(page);
      await page.goto(`/?ui=sorbet&theme=${theme}&view=lobby&state=ready`);
      await expect(page.getByText('No one else is here yet')).toBeVisible();
      const ready = await boxes(page);
      expect(skeleton.preview).not.toBeNull();
      expect(ready).toEqual(skeleton);
      // People already inside take the same row.
      await page.goto(`/?ui=sorbet&theme=${theme}&view=lobby&state=populated`);
      await expect(page.getByText(/2 people in the call/u)).toBeVisible();
      expect(await boxes(page)).toEqual(skeleton);
    });
  }

// Each state is a separate page load, so this pins geometry only; the single
// capture request across the handoff is owned by preview-handoff.test.tsx.
for (const width of WIDTHS)
  test(`a refused microphone keeps one layout (${width}px)`, async ({
    page,
  }) => {
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () =>
        Promise.reject(new DOMException('denied', 'NotAllowedError'));
    });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/?ui=sorbet&view=lobby&state=skeleton');
    const skeleton = await boxes(page, true);
    await page.goto('/?ui=sorbet&view=lobby&state=ready');
    await expect(page.getByText('No one else is here yet')).toBeVisible();
    const ready = await boxes(page, true);
    expect(skeleton.preview).not.toBeNull();
    expect(ready).toEqual(skeleton);
  });

test('New meeting opens an interactive pre-join stage at once', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?ui=sorbet&view=instant&delay=800');
  const create = page.getByRole('button', { name: 'New meeting', exact: true });
  await expect(create).toBeVisible();
  const elapsed = await page.evaluate(async () => {
    const button = [...document.querySelectorAll('button')].find(
      (element) => element.textContent?.trim() === 'New meeting'
    );
    const started = performance.now();
    button?.click();
    // The stage is interactive when its Join button exists and is enabled.
    await new Promise<void>((resolve) => {
      const check = () => {
        const join = document.querySelector<HTMLButtonElement>(
          '[role="dialog"] button[type="submit"]'
        );
        if (join && !join.disabled) resolve();
        else requestAnimationFrame(check);
      };
      check();
    });
    return performance.now() - started;
  });
  test.info().annotations.push({
    type: 'click-to-interactive-ms',
    description: elapsed.toFixed(1),
  });
  console.log(`click to interactive pre-join stage: ${elapsed.toFixed(1)} ms`);
  expect(elapsed).toBeLessThan(200);
  await expect(page.getByText('Setting up your meeting')).toHaveCount(0);
  await expect(page.getByText('Presence only')).toHaveCount(0);
  // Join pressed before the meeting exists is kept, then the room opens.
  await page.getByRole('button', { name: 'Join now' }).click();
  await expect(page.getByRole('button', { name: /Join now/ })).toBeDisabled();
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as { __pushed?: string }).__pushed)
    )
    .toMatch(/^\/r\/[0-9a-z-]+\?native=0$/u);
  // The stage stays up, and nothing throws, once the meeting exists.
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(errors).toEqual([]);
});

// A member's stage before Join opens no room session, so nothing can fill the
// participants line: it stays an empty row of the same height instead of a
// loading placeholder that never resolves. Pressing Join starts reaching the
// room, and only then does the placeholder show, in the same row.
for (const width of WIDTHS)
  test(`a member's resting pre-join stage shows no endless placeholder (${width}px)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/?ui=sorbet&view=lobby&state=resting');
    const join = page.getByRole('button', { name: 'Join now' });
    await expect(join).toBeEnabled();
    const placeholder = page.locator('form [data-slot="loading-region"]');
    const resting = await boxes(page);
    await page.waitForTimeout(3000);
    await expect(placeholder).toHaveCount(0);
    expect(resting.summary?.[3]).toBe(24);
    await join.click();
    await expect(placeholder).toHaveCount(1);
    const pressed = await boxes(page);
    expect(pressed.summary).toEqual(resting.summary);
    expect(pressed.join).toEqual(resting.join);
  });
