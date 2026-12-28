import { Event } from 'linkedom';
import type {
  NotificationItem,
  NotificationsState,
} from '../../src/shared/notifications/calls';
import type { OwnAnswer } from '../../src/shared/own-calls';
import { I18nProvider } from '../src/ui/i18n';
import { NotificationsView } from '../src/ui/routes/notifications';
import type { NotificationActionFixture } from './notifications-view.test';

export function registerNotificationActionCases(fixture: NotificationActionFixture) {
  const {
    test,
    expect,
    document,
    globals,
    changeListeners,
    settle,
    ANNA_ITEM,
    BEN_ITEM,
    WS_ANNA_PERSONAL,
    WS_ANNA_STUDIO,
    WS_BEN_PERSONAL,
  } = fixture;

  test('NotificationsView: partial mark-read failure keeps count message and failed selection when quiet reload is refused', async () => {
    const { createRoot } = await import('react-dom/client');
    const thirtyItems: NotificationItem[] = Array.from(
      { length: 30 },
      (_, i) => ({
        id: `cccccccc-cccc-4ccc-8ccc-${String(i + 1).padStart(12, '0')}`,
        type: 'task_assigned',
        app: 'tasks',
        title: `Batch item ${i + 1}`,
        description: '',
        createdAt: new Date(
          Date.parse('2026-12-26T09:50:00.000Z') - i * 60_000
        ).toISOString(),
        read: false,
        needsAction: false,
        canOpen: true,
        groupKey: null,
        actorName: null,
        workspaceName: 'Studio',
      })
    );

    let quietReloadRefused = 0;
    fixture.handler = async (name, value) => {
      if (name === 'notifications.state') {
        return {
          ok: true,
          value: {
            canRead: true,
            reason: 'ready',
            workspaces: [{ id: WS_ANNA_STUDIO, name: 'Studio', personal: false }],
            activeWsId: null,
            initial: {
              filter: 'unread',
              wsId: null,
              items: thirtyItems,
              total: 30,
              hasMore: false,
              fetchedAt: Date.now(),
              isLastLook: false,
            },
          } satisfies NotificationsState,
        };
      }
      if (name === 'notifications.setRead') {
        const { ids } = value as { ids: string[]; read: boolean };
        return {
          ok: true,
          value: {
            updated: ids.slice(0, 28),
            failed: ids.slice(28),
          },
        };
      }
      if (name === 'notifications.load') {
        quietReloadRefused += 1;
        return { ok: false, why: 'not-allowed' };
      }
      return { ok: false, why: 'failed' };
    };

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container as never);
    try {
      root.render(
        <I18nProvider>
          <NotificationsView />
        </I18nProvider>
      );
      await settle();

      const firstCheckbox = container.querySelector<HTMLElement>(
        'button[role="checkbox"]'
      );
      firstCheckbox?.dispatchEvent(
        new Event('click', { bubbles: true }) as never
      );
      await settle();
      const selectAllBtn = [...container.querySelectorAll('button')].find(
        (b) => b.textContent?.trim() === 'Select all'
      );
      selectAllBtn?.dispatchEvent(new Event('click', { bubbles: true }) as never);
      await settle();
      expect(document.body.textContent).toContain('30 selected');

      const bulkReadBtn = [
        ...container.querySelectorAll('[data-notifications-bulk] button'),
      ].find((b) => b.textContent?.trim() === 'Mark as read');
      bulkReadBtn?.dispatchEvent(new Event('click', { bubbles: true }) as never);
      await settle();

      expect(quietReloadRefused).toBeGreaterThan(0);
      expect(document.body.textContent).toContain(
        'Updated 28, but 2 could not be updated. Try again in a minute.'
      );
      expect(document.body.textContent).not.toContain(
        'Your notifications couldn’t be loaded.'
      );
      expect(document.body.textContent).toContain('2 selected');
      expect(document.body.textContent).toContain('Batch item 29');
      expect(document.body.textContent).toContain('Batch item 30');
    } finally {
      root.unmount();
      await settle();
      container.remove();
    }
  });

  test('NotificationsView shows Sign in only when signed-out in EN and VI and calls apps.signIn({ app: null }) once on click', async () => {
    const { createRoot } = await import('react-dom/client');
    const blocked = ['this-mac', 'unsure', 'offline', 'locked'] as const;
    const languages = [
      {
        lang: 'en',
        prompt: 'Sign in to see your notifications.',
        button: 'Sign in',
      },
      {
        lang: 'vi',
        prompt: 'Hãy đăng nhập để xem thông báo.',
        button: 'Đăng nhập',
      },
    ] as const;

    const prevLang = globals.navigator.language;
    try {
      for (const { lang, prompt, button } of languages) {
        globals.navigator.language = lang;

        // 1. Signed-out: button appears under prompt, zero calls on draw,
        // one press sends exactly { app: null }, and refused leaves page intact.
        const signInCalls: unknown[] = [];
        fixture.handler = async (name, value) => {
          if (name === 'notifications.state') {
            return {
              ok: true,
              value: {
                canRead: false,
                reason: 'signed-out',
                workspaces: [],
                activeWsId: null,
                initial: null,
              } satisfies NotificationsState,
            };
          }
          if (name === 'apps.signIn') {
            signInCalls.push(value);
            return { ok: false, why: 'failed' };
          }
          return { ok: false, why: 'failed' };
        };

        const signedOutBox = document.createElement('div');
        document.body.appendChild(signedOutBox);
        const signedOutRoot = createRoot(signedOutBox as never);
        try {
          signedOutRoot.render(
            <I18nProvider>
              <NotificationsView />
            </I18nProvider>
          );
          await settle();

          expect(signInCalls).toHaveLength(0);
          expect(signedOutBox.textContent).toContain(prompt);
          const signInBtn = [...signedOutBox.querySelectorAll('button')].find(
            (b) => b.textContent?.trim() === button
          );
          expect(signInBtn).toBeDefined();

          signInBtn?.dispatchEvent(
            new Event('click', { bubbles: true }) as never
          );
          await settle();

          expect(signInCalls).toHaveLength(1);
          const sent = signInCalls[0];
          expect(sent).toEqual({ app: null });
          expect(Object.keys(sent as Record<string, unknown>)).toEqual(['app']);

          // Refused call leaves the signed-out view untouched with no error.
          expect(signedOutBox.querySelector('[role="alert"]')).toBeNull();
          expect(
            signedOutBox.querySelector('[data-notifications-state="signed-out"]')
          ).not.toBeNull();
          expect(signedOutBox.textContent).toContain(prompt);
          expect(signedOutBox.textContent).toContain(button);
        } finally {
          signedOutRoot.unmount();
          await settle();
          signedOutBox.remove();
        }

        // 2. No other blocked reason renders the Sign in button.
        for (const reason of blocked) {
          const otherCalls: unknown[] = [];
          fixture.handler = async (name, value) => {
            if (name === 'notifications.state') {
              return {
                ok: true,
                value: {
                  canRead: false,
                  reason,
                  workspaces: [],
                  activeWsId: null,
                  initial: null,
                } satisfies NotificationsState,
              };
            }
            if (name === 'apps.signIn') otherCalls.push(value);
            return { ok: false, why: 'failed' };
          };

          const box = document.createElement('div');
          document.body.appendChild(box);
          const root = createRoot(box as never);
          try {
            root.render(
              <I18nProvider>
                <NotificationsView />
              </I18nProvider>
            );
            await settle();

            const signInBtn = [...box.querySelectorAll('button')].find(
              (b) => b.textContent?.trim() === button
            );
            expect(signInBtn).toBeUndefined();
            expect(otherCalls).toHaveLength(0);
          } finally {
            root.unmount();
            await settle();
            box.remove();
          }
        }
      }
    } finally {
      globals.navigator.language = prevLang;
    }
  });

  test('NotificationsView ignores a refused in-flight Mark all as read after switching to This Mac or another account and reloads once readable', async () => {
    const { createRoot } = await import('react-dom/client');
    let phase: 'anna' | 'this-mac' | 'anna-back' | 'ben' = 'anna';
    let loadCalls = 0;
    const markGates: Array<(answer: OwnAnswer) => void> = [];

    fixture.handler = async (name) => {
      if (name === 'notifications.state') {
        if (phase === 'this-mac') {
          return {
            ok: true,
            value: {
              canRead: false,
              reason: 'this-mac',
              workspaces: [],
              activeWsId: null,
              initial: null,
            } satisfies NotificationsState,
          };
        }
        if (phase === 'anna') {
          return {
            ok: true,
            value: {
              canRead: true,
              reason: 'ready',
              workspaces: [
                { id: WS_ANNA_PERSONAL, name: 'Personal', personal: true },
              ],
              activeWsId: null,
              initial: {
                filter: 'unread',
                wsId: null,
                items: [{ ...ANNA_ITEM, title: 'Anna unread 1' }],
                total: 1,
                hasMore: false,
                fetchedAt: Date.now(),
                isLastLook: false,
              },
            } satisfies NotificationsState,
          };
        }
        if (phase === 'anna-back') {
          return {
            ok: true,
            value: {
              canRead: true,
              reason: 'ready',
              workspaces: [
                { id: WS_ANNA_PERSONAL, name: 'Personal', personal: true },
              ],
              activeWsId: null,
              initial: null,
            } satisfies NotificationsState,
          };
        }
        return {
          ok: true,
          value: {
            canRead: true,
            reason: 'ready',
            workspaces: [{ id: WS_BEN_PERSONAL, name: 'Ben', personal: true }],
            activeWsId: null,
            initial: null,
          } satisfies NotificationsState,
        };
      }
      if (name === 'notifications.markAllRead') {
        return new Promise<OwnAnswer>((resolve) => {
          markGates.push(resolve);
        });
      }
      if (name === 'notifications.load') {
        loadCalls += 1;
        const base = phase === 'ben' ? BEN_ITEM : ANNA_ITEM;
        // The page shows what it was given and asks once more at once: same list.
        const title = {
          anna: 'Anna unread 1',
          'this-mac': 'Never shown',
          'anna-back': 'Reloaded after This Mac',
          ben: 'Ben fresh item',
        }[phase];
        return {
          ok: true,
          value: {
            filter: 'unread',
            wsId: null,
            items: [{ ...base, title }],
            total: 1,
            hasMore: false,
            fetchedAt: Date.now(),
            isLastLook: false,
          },
        };
      }
      return { ok: false, why: 'failed' };
    };

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container as never);
    try {
      root.render(
        <I18nProvider>
          <NotificationsView />
        </I18nProvider>
      );
      await settle();
      expect(container.textContent).toContain('Anna unread 1');

      // Part A: Mark all as read in flight -> switch to This Mac -> refused.
      const markAllBtn = () =>
        [...container.querySelectorAll('button')].find(
          (b) => b.textContent?.trim() === 'Mark all as read'
        );
      markAllBtn()?.dispatchEvent(new Event('click', { bubbles: true }) as never);
      await settle();
      expect(markGates).toHaveLength(1);

      phase = 'this-mac';
      for (const listener of changeListeners) listener();
      await settle();
      expect(
        container.querySelector('[data-notifications-state="this-mac"]')
      ).not.toBeNull();
      expect(container.textContent).not.toContain('Anna unread 1');

      markGates[0]?.({ ok: false, why: 'not-allowed' });
      await settle();
      expect(container.querySelector('[role="alert"]')).toBeNull();
      expect(container.textContent).not.toContain(
        'Could not mark notifications as read.'
      );
      expect(container.textContent).not.toContain('Marked all as read.');

      // Once readable again, list loads cleanly.
      const loadsBeforeReturn = loadCalls;
      phase = 'anna-back';
      for (const listener of changeListeners) listener();
      await settle();
      expect(loadCalls).toBeGreaterThan(loadsBeforeReturn);
      expect(container.textContent).toContain('Reloaded after This Mac');

      // Part B: Mark all as read in flight -> switch to another account -> refused.
      markAllBtn()?.dispatchEvent(new Event('click', { bubbles: true }) as never);
      await settle();
      expect(markGates).toHaveLength(2);

      const loadsBeforeBen = loadCalls;
      phase = 'ben';
      for (const listener of changeListeners) listener();
      await settle();
      expect(loadCalls).toBeGreaterThan(loadsBeforeBen);
      expect(container.textContent).toContain('Ben fresh item');

      markGates[1]?.({ ok: false, why: 'not-allowed' });
      await settle();
      expect(container.querySelector('[role="alert"]')).toBeNull();
      expect(container.textContent).not.toContain(
        'Could not mark notifications as read.'
      );
      expect(container.textContent).not.toContain('Marked all as read.');
      expect(container.textContent).toContain('Ben fresh item');
    } finally {
      root.unmount();
      await settle();
      container.remove();
    }
  });
}
