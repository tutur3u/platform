import { Event } from 'linkedom';
import type { NotificationsState } from '../../src/shared/notifications/calls';
import { I18nProvider } from '../src/ui/i18n';
import { NotificationsView } from '../src/ui/routes/notifications';
import type { NotificationActionFixture } from './notifications-view.test';

type Asked = { filter: string; byClick: boolean };

export function registerNotificationRenewalCases(
  fixture: NotificationActionFixture
) {
  const { test, expect, document, changeListeners, settle, ANNA_ITEM } =
    fixture;

  /** `answers`: whether main gives a list, or says "not without a click". */
  async function opened(hasInitial: boolean, answers: (q: Asked) => boolean) {
    const { createRoot } = await import('react-dom/client');
    const asked: Asked[] = [];
    const listOf = (filter: 'unread' | 'all') => ({
      ...{ filter, wsId: null, items: [ANNA_ITEM], total: 1 },
      ...{ hasMore: false, fetchedAt: Date.now(), isLastLook: false },
    });
    fixture.handler = async (name, value) => {
      if (name === 'notifications.state')
        return {
          ok: true,
          value: {
            ...{ canRead: true, reason: 'ready', round: 1 },
            ...{ workspaces: [], activeWsId: null },
            initial: hasInitial ? listOf('unread') : null,
          } satisfies NotificationsState,
        };
      if (name !== 'notifications.load') return { ok: false, why: 'failed' };
      const query = value as Asked & { filter: 'unread' | 'all' };
      asked.push(query);
      return { ok: true, value: answers(query) ? listOf(query.filter) : null };
    };
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container as never);
    root.render(
      <I18nProvider>
        <NotificationsView />
      </I18nProvider>
    );
    await settle();
    return {
      asked,
      container,
      async click(label: string) {
        const button = [...container.querySelectorAll('button')].find(
          (each) =>
            each.textContent?.trim() === label ||
            each.getAttribute('aria-label') === label
        );
        expect(button).toBeDefined();
        button?.dispatchEvent(new Event('click', { bubbles: true }) as never);
        await settle();
      },
      async changes() {
        for (const listener of changeListeners) listener();
        await settle();
      },
      async close() {
        root.unmount();
        await settle();
        container.remove();
      },
    };
  }

  test('NotificationsView keeps its list without an error when a reload needs a click', async () => {
    const page = await opened(true, ({ byClick }) => byClick);
    try {
      const keeps = () => {
        expect(page.container.textContent).toContain(ANNA_ITEM.title);
        expect(page.container.querySelector('[role="alert"]')).toBeNull();
      };
      keeps();
      await page.changes();
      keeps();
      expect(page.asked.map(({ byClick }) => byClick)).toEqual([false, false]);

      // Another filter is a click. Its list then stays through a change too.
      await page.click('All');
      keeps();
      await page.changes();
      keeps();
      expect(
        page.asked.slice(2).map(({ filter, byClick }) => [filter, byClick])
      ).toEqual([
        ['all', true],
        ['all', false],
      ]);
      await page.click('Refresh notifications');
      keeps();
      expect(page.asked.at(-1)?.byClick).toBe(true);
    } finally {
      await page.close();
    }
  });

  test('NotificationsView without a list offers a click, and that one may renew', async () => {
    const page = await opened(false, ({ byClick }) => byClick);
    try {
      expect(page.asked.map(({ byClick }) => byClick)).toEqual([false]);
      await page.click('Try again');
      expect(page.asked.map(({ byClick }) => byClick)).toEqual([false, true]);
      expect(page.container.textContent).toContain(ANNA_ITEM.title);
    } finally {
      await page.close();
    }
  });
}
