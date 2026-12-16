import { expect, type Page, test } from '@playwright/test';
import meetMessages from '../../meet/messages/en.json';

// Runs against packages/meet-core/fixtures/meet-activities (vite, port 5213):
//   bunx vite --config packages/meet-core/fixtures/meet-activities/vite.config.ts
//   bunx playwright test -c apps/web/playwright.meet-activities.config.ts settings-dialog-stability.fixture.ts
//
// Choosing a settings section must swap only the panel. The probe samples the
// backdrop every 100 ms and watches the document with a MutationObserver: a
// remounted dialog shows up as a new overlay or dialog node, a removed node, or
// an overlay whose opacity dips while its fade-in replays.

const ACCOUNT_ID = '00000000-0000-4000-8000-0000000000a1';
const account = meetMessages['satellite-account-settings'];
const call = meetMessages.meet.call;
const settings = meetMessages.meet.settings;

type FrameReport = {
  dialogNodes: number;
  minOverlayOpacity: number;
  overlayNodes: number;
  removed: string[];
  samples: number;
  states: string[];
};

async function startFrameProbe(page: Page) {
  await page.evaluate(() => {
    const ids = new WeakMap<Node, number>();
    let next = 0;
    const id = (node: Node | null) => {
      if (!node) return 0;
      if (!ids.has(node)) ids.set(node, ++next);
      return ids.get(node) ?? 0;
    };
    const overlay = () =>
      document.querySelector('[data-slot="dialog-overlay"]');
    const dialog = () => document.querySelector('[role="dialog"]');
    const samples: {
      dialog: number;
      opacity: number;
      overlay: number;
      state: string;
    }[] = [];
    const removed: string[] = [];
    const watched = [overlay(), dialog()];
    const observer = new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.removedNodes)
          for (const target of watched)
            if (target && (node === target || node.contains(target)))
              removed.push(
                (target as Element).getAttribute('data-slot') ??
                  (target as Element).getAttribute('role') ??
                  'node'
              );
    });
    observer.observe(document.body, { childList: true, subtree: true });
    const sample = () => {
      const scrim = overlay();
      samples.push({
        dialog: id(dialog()),
        opacity: scrim ? Number(getComputedStyle(scrim).opacity) : 0,
        overlay: id(scrim),
        state: scrim?.getAttribute('data-state') ?? 'missing',
      });
    };
    sample();
    const timer = window.setInterval(sample, 100);
    (
      window as unknown as { __settingsFrameSamples: () => number }
    ).__settingsFrameSamples = () => samples.length;
    (
      window as unknown as { __settingsFrame: () => FrameReport }
    ).__settingsFrame = () => {
      window.clearInterval(timer);
      sample();
      observer.disconnect();
      return {
        dialogNodes: new Set(samples.map((entry) => entry.dialog)).size,
        minOverlayOpacity: Math.min(...samples.map((entry) => entry.opacity)),
        overlayNodes: new Set(samples.map((entry) => entry.overlay)).size,
        removed,
        samples: samples.length,
        states: [...new Set(samples.map((entry) => entry.state))],
      };
    };
  });
}

async function stopFrameProbe(page: Page) {
  return page.evaluate(() =>
    (
      window as unknown as { __settingsFrame: () => FrameReport }
    ).__settingsFrame()
  );
}

/**
 * Waits until the probe has sampled the frame `count` more times, so each
 * section stays under observation long enough to catch a late remount or a
 * replayed fade-in.
 */
async function observeFrames(page: Page, count = 3) {
  const sampleCount = () =>
    page.evaluate(() =>
      (
        window as unknown as { __settingsFrameSamples: () => number }
      ).__settingsFrameSamples()
    );
  const target = (await sampleCount()) + count;
  await expect.poll(sampleCount).toBeGreaterThanOrEqual(target);
}

/** Waits until the dialog's open animation has finished. */
async function waitForSettledOverlay(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const scrim = document.querySelector('[data-slot="dialog-overlay"]');
        return scrim ? Number(getComputedStyle(scrim).opacity) : 0;
      })
    )
    .toBe(1);
}

function expectStableFrame(report: FrameReport) {
  expect(report.samples).toBeGreaterThanOrEqual(10);
  expect(report.overlayNodes).toBe(1);
  expect(report.dialogNodes).toBe(1);
  expect(report.removed).toEqual([]);
  expect(report.states).toEqual(['open']);
  expect(report.minOverlayOpacity).toBeGreaterThanOrEqual(0.99);
}

test('Meet settings: the shared satellite host keeps its backdrop while moving through sections', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.route('**/api/meet-mira/account', (route) =>
    route.fulfill({
      json: { accountId: ACCOUNT_ID, confirmable: true, confirmed: true },
    })
  );
  await page.route('**/api/**', (route) =>
    route.request().url().includes('/api/meet-mira/account')
      ? route.fallback()
      : route.fulfill({ json: { error: 'fixture' }, status: 404 })
  );
  await page.goto(
    '/settings.html?settingsDialog=open&settingsTab=appearance&theme=dark'
  );
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await waitForSettledOverlay(page);
  await startFrameProbe(page);

  for (const [label, panel] of [
    [account.security, page.getByText(account.security_passkeys).first()],
    [
      settings.pages.my_mira.title,
      page.getByRole('switch', {
        name: meetMessages.meet.mira_consent.allow_in_meetings,
      }),
    ],
    [
      settings.pages.appearance.title,
      page.getByText(settings.pages.appearance.description).first(),
    ],
  ] as const) {
    await dialog.getByRole('button', { exact: true, name: label }).click();
    await expect(panel).toBeVisible();
    await expect(page).toHaveURL(/settingsTab=/);
    await observeFrames(page);
  }

  expectStableFrame(await stopFrameProbe(page));
});

test('Meet Activities: the in-call settings shell keeps its backdrop while moving through sections', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?scene=polish&locale=en&theme=dark&ui=sorbet');
  await page
    .getByRole('button', { name: new RegExp(`^${call.activities.button}`) })
    .click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await waitForSettledOverlay(page);
  await startFrameProbe(page);

  const main = dialog.locator('main');
  for (const [label, panel] of [
    [call.polls.title, main.getByText(call.activities.descriptions.polls)],
    [
      call.class_timer,
      dialog.getByPlaceholder(
        call.class_timer_preset.replace('{minutes}', '15')
      ),
    ],
    [call.activities.all, dialog.getByText(call.activities.all_description)],
  ] as const) {
    await dialog
      .getByRole('navigation')
      .getByRole('button', { exact: true, name: label })
      .click();
    await expect(panel.first()).toBeVisible();
    await observeFrames(page);
  }

  expectStableFrame(await stopFrameProbe(page));
});
