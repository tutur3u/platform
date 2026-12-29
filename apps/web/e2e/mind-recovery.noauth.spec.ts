import { expect, test } from '@playwright/test';
import { DASHBOARD_URL, TEST_USER } from './helpers/constants';
import { assertSafeE2EEnvironment } from './helpers/environment';
import { resetAppRateLimitStateForTests } from './helpers/rate-limits';

const accounts = '/api/v1/auth/accounts';
const second = 'user1@tuturuuu.com';
const boardId = '11111111-1111-4111-8111-111111111111';
const title = 'Reading plan';
const unavailable = 'This content is unavailable or you don’t have access.';

for (const action of ['switch', 'logout'] as const) {
  test(
    'a second window cancels a Mind export on ' + action,
    async ({ page, baseURL }) => {
      assertSafeE2EEnvironment();
      const origin = new URL(baseURL!).origin;
      for (const email of action === 'switch'
        ? [second, TEST_USER.email]
        : [TEST_USER.email]) {
        await resetAppRateLimitStateForTests(page.request, {
          email,
          completeOnboarding: true,
          locale: 'en',
        });
        const saved = await page.request.post(accounts + '/current', {
          headers: { origin },
          data: { route: DASHBOARD_URL },
        });
        expect(saved.ok()).toBe(true);
      }
      const listed = page.waitForResponse(
        (r) => new URL(r.url()).pathname === accounts && r.ok()
      );
      await page.goto(DASHBOARD_URL, { waitUntil: 'domcontentloaded' });
      await listed;
      const mind = await page.context().newPage();
      // Exercise a receiver without BroadcastChannel, independently of the sender.
      if (action === 'logout')
        await mind.addInitScript(() => {
          Object.defineProperty(window, 'BroadcastChannel', {
            value: undefined,
            configurable: true,
          });
        });
      else
        await mind.addInitScript(() => {
          window.addEventListener(
            'storage',
            (event) => {
              if (event.key === 'tuturuuu:session-ending')
                event.stopImmediatePropagation();
            },
            true
          );
        });
      const pending = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const finished = Promise.withResolvers<void>();
      let reads = 0;
      let downloads = 0;
      mind.on('download', () => {
        downloads++;
      });
      await mind.route(
        '**/mind/boards/' + boardId + '/graph',
        async (route) => {
          const late = ++reads > 1;
          if (late) {
            pending.resolve();
            await release.promise;
          }
          try {
            const wsId = '22222222-2222-4222-8222-222222222222';
            await route.fulfill({
              json: {
                recoveryScope: { actorId: TEST_USER.id, workspaceId: wsId },
                board: { id: boardId, title, wsId, nodeCount: 0, edgeCount: 0 },
                nodes: [],
                edges: [],
                groups: [],
                links: [],
                tags: [],
              },
            });
          } finally {
            if (late) finished.resolve();
          }
        }
      );
      try {
        await mind.goto(DASHBOARD_URL + '/mind/boards/' + boardId, {
          waitUntil: 'domcontentloaded',
        });
        await expect(mind.getByRole('heading', { name: title })).toBeVisible();
        await mind.evaluate(() => {
          window.addEventListener('focus', () => {
            document.documentElement.dataset.refocused = 'yes';
          });
        });
        await mind.getByRole('button', { name: 'Download JSON' }).click();
        await pending.promise;
        const menu = page.locator('[data-account-menu]');
        await page
          .locator('button[data-slot="account-trigger"]:visible')
          .first()
          .press('Enter');
        for (const tab of [page, mind])
          expect(await tab.evaluate(() => document.visibilityState)).toBe(
            'visible'
          );
        const result = page.waitForResponse(
          (r) =>
            new URL(r.url()).pathname === accounts + '/' + action &&
            r.request().method() === 'POST'
        );
        if (action === 'switch') {
          await menu.getByRole('menuitem', { name: /switch account/i }).hover();
          await page.getByRole('menuitem').filter({ hasText: second }).click();
        } else {
          await menu
            .getByRole('menuitem', { name: /^(sign out|log ?out)$/i })
            .click();
        }
        expect((await (await result).json()).success).toBe(true);
        await expect(mind.getByText(unavailable)).toBeVisible();
        release.resolve();
        await finished.promise;
        await mind.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => resolve())
              )
            )
        );
        await expect(mind.getByText(unavailable)).toBeVisible();
        await expect(mind.getByText(title)).toHaveCount(0);
        await expect(
          mind.getByRole('button', { name: 'Download JSON' })
        ).toHaveCount(0);
        expect(
          await mind.evaluate(() => document.documentElement.dataset.refocused)
        ).toBeUndefined();
        expect(downloads).toBe(0);
        expect(reads).toBe(2);
      } finally {
        release.resolve();
        await mind.close();
      }
    }
  );
}
