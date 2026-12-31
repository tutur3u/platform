import { afterAll, beforeAll, expect, test } from 'bun:test';
import { Event, parseHTML } from 'linkedom';
import type {
  NotificationItem,
  NotificationsState,
} from '../../src/shared/notifications/calls';
import type { OwnAnswer } from '../../src/shared/own-calls';
import { I18nProvider } from '../src/ui/i18n';
import { NotificationsView } from '../src/ui/routes/notifications';
import { registerNotificationActionCases } from './notification-action-cases';
import { registerNotificationRenewalCases } from './notification-renewal-cases';

const { window, document } = parseHTML(
  '<!doctype html><html><head></head><body><div id="root"></div></body></html>'
);

const changeListeners = new Set<() => void>();
let handler: (
  name: string,
  value: unknown
) => Promise<OwnAnswer> = async () => ({
  ok: false,
  why: 'failed',
});

const before = new Map<string, PropertyDescriptor | undefined>();
const globals = {
  window,
  document,
  navigator: { language: 'en', onLine: true, userAgent: '' },
  HTMLElement: window.HTMLElement,
  Element: window.Element,
  Node: window.Node,
  HTMLFormElement: window.HTMLFormElement,
  tuturuuu: {
    call: (name: string, value: unknown) => handler(name, value),
    onChange: (listener: () => void) => {
      changeListeners.add(listener);
      return () => changeListeners.delete(listener);
    },
  },
};

beforeAll(() => {
  for (const [name, value] of Object.entries(globals)) {
    before.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
});

afterAll(() => {
  for (const [name, desc] of before)
    if (desc) Object.defineProperty(globalThis, name, desc);
    else Reflect.deleteProperty(globalThis, name);
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 120));

function waitForRow(title: string) {
  return new Promise<void>((resolve, reject) => {
    const observer = new window.MutationObserver(check);
    const timer = setTimeout(() => {
      observer.disconnect();
      reject(new Error('Notification row did not render'));
    }, 2000);
    function check() {
      if (!document.body.textContent?.includes(title)) return;
      clearTimeout(timer);
      observer.disconnect();
      resolve();
    }
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    check();
  });
}

const WS_ANNA_PERSONAL = '11111111-1111-4111-8111-111111111111';
const WS_ANNA_STUDIO = '22222222-2222-4222-8222-222222222222';
const WS_BEN_PERSONAL = '33333333-3333-4333-8333-333333333333';

const ANNA_ITEM: NotificationItem = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  type: 'task_assigned',
  app: 'tasks',
  title: 'Private task title on screen',
  description: 'Should disappear on lock, offline, or account change',
  createdAt: '2026-12-26T09:50:00.000Z',
  read: false,
  needsAction: false,
  canOpen: true,
  groupKey: null,
  actorName: 'Example Person',
  workspaceName: 'Studio',
};

const BEN_ITEM: NotificationItem = {
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
  type: 'mail_received',
  app: 'mail',
  title: 'Ben welcome message',
  description: 'Loaded cleanly without Anna workspace id',
  createdAt: '2026-12-26T09:55:00.000Z',
  read: false,
  needsAction: false,
  canOpen: true,
  groupKey: null,
  actorName: null,
  workspaceName: 'Ben Personal',
};

const ANNA_STATE: NotificationsState = {
  canRead: true,
  reason: 'ready',
  workspaces: [
    { id: WS_ANNA_PERSONAL, name: 'Personal', personal: true },
    { id: WS_ANNA_STUDIO, name: 'Studio', personal: false },
  ],
  activeWsId: null,
  initial: {
    filter: 'unread',
    wsId: null,
    items: [ANNA_ITEM],
    total: 1,
    hasMore: false,
    fetchedAt: Date.parse('2026-12-26T09:59:00.000Z'),
    isLastLook: false,
  },
};

test('NotificationsView clears kept rows on lock, Offline mode during failed toggle, workspace switch across accounts, and fast unsure->ready transition', async () => {
  const { createRoot } = await import('react-dom/client');
  let mode: 'anna' | 'locked' | 'offline' | 'ben' | 'fast-switch' = 'anna';
  let fastStep = 0;
  const benGate: { release: (() => void) | null } = { release: null };
  const loadCalls: Array<Record<string, unknown>> = [];

  handler = async (name, value) => {
    if (mode === 'locked') return { ok: false, why: 'failed' };
    if (name === 'notifications.state') {
      if (mode === 'offline') {
        await new Promise((resolve) => setTimeout(resolve, 25));
        return {
          ok: true,
          value: {
            canRead: false,
            reason: 'offline',
            workspaces: [],
            activeWsId: null,
            initial: null,
          } satisfies NotificationsState,
        };
      }
      if (mode === 'fast-switch') {
        fastStep += 1;
        if (fastStep === 1) {
          // First state returns canRead: false AFTER the second state already started.
          await new Promise((resolve) => setTimeout(resolve, 20));
          return {
            ok: true,
            value: {
              canRead: false,
              reason: 'unsure',
              workspaces: [],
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
            workspaces: [
              { id: WS_BEN_PERSONAL, name: 'Ben Personal', personal: true },
            ],
            activeWsId: null,
            initial: null,
          } satisfies NotificationsState,
        };
      }
      if (mode === 'ben') {
        return {
          ok: true,
          value: {
            canRead: true,
            reason: 'ready',
            workspaces: [
              { id: WS_BEN_PERSONAL, name: 'Ben Personal', personal: true },
            ],
            activeWsId: null,
            initial: null,
          } satisfies NotificationsState,
        };
      }
      return { ok: true, value: ANNA_STATE };
    }
    if (name === 'notifications.load') {
      const q = (value ?? {}) as Record<string, unknown>;
      loadCalls.push(q);
      if (mode === 'offline') return { ok: false, why: 'not-allowed' };
      if (mode === 'fast-switch') {
        await new Promise<void>((resolve) => {
          benGate.release = resolve;
        });
        return {
          ok: true,
          value: {
            filter: 'unread',
            wsId: null,
            items: [BEN_ITEM],
            total: 1,
            hasMore: false,
            fetchedAt: Date.now(),
            isLastLook: false,
          },
        };
      }
      if (mode === 'ben') {
        if (q.wsId && q.wsId !== WS_BEN_PERSONAL)
          return { ok: false, why: 'not-allowed' };
        return {
          ok: true,
          value: {
            filter: 'unread',
            wsId: null,
            items: [BEN_ITEM],
            total: 1,
            hasMore: false,
            fetchedAt: Date.now(),
            isLastLook: false,
          },
        };
      }
      return { ok: true, value: ANNA_STATE.initial };
    }
    if (name === 'notifications.setRead') {
      mode = 'offline';
      for (const listener of changeListeners) listener();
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
    await waitForRow('Private task title on screen');
    expect(document.body.textContent).toContain('Private task title on screen');

    // 1. App locks while a list is visible: state fails -> rows & workspaces cleared.
    mode = 'locked';
    for (const listener of changeListeners) listener();
    await settle();
    expect(document.body.textContent).not.toContain(
      'Private task title on screen'
    );
    expect(document.body.textContent).not.toContain('Mark Studio as read');

    // Restore Anna and test Offline mode during failed toggle.
    mode = 'anna';
    for (const listener of changeListeners) listener();
    await waitForRow('Private task title on screen');
    expect(document.body.textContent).toContain('Private task title on screen');

    // 2. Going offline while mark-read fails must clear kept list.
    const markBtn = container.querySelector(
      'button[aria-label="Mark as read"]'
    );
    expect(markBtn).not.toBeNull();
    markBtn?.dispatchEvent(new Event('click', { bubbles: true }) as never);
    await settle();
    expect(document.body.textContent).not.toContain(
      'Private task title on screen'
    );
    expect(document.body.textContent).toContain(
      'Notifications will appear once you reconnect.'
    );

    // 3. Anna selects workspace "Studio", then Ben signs in with only "Ben Personal":
    // wsId must reset to null so Ben's list loads without error.
    mode = 'anna';
    for (const listener of changeListeners) listener();
    await waitForRow('Private task title on screen');
    const select = container.querySelector('select');
    expect(select).not.toBeNull();
    if (select) {
      for (const opt of select.querySelectorAll('option')) {
        if (opt.getAttribute('value') === WS_ANNA_STUDIO)
          opt.setAttribute('selected', '');
        else opt.removeAttribute('selected');
      }
      select.dispatchEvent(new Event('change', { bubbles: true }) as never);
    }
    await settle();
    expect(loadCalls.at(-1)?.wsId).toBe(WS_ANNA_STUDIO);
    loadCalls.length = 0;
    mode = 'ben';
    for (const listener of changeListeners) listener();
    await waitForRow('Ben welcome message');
    expect(loadCalls.at(-1)?.wsId).toBe(null);
    expect(document.body.textContent).toContain('Ben welcome message');
    expect(document.body.textContent).not.toContain(
      'Your notifications couldn’t be loaded.'
    );

    // 4. Two quick changes: first answer "unsure" (canRead: false), second "ready"
    // with initial: null -> old title must NOT stay on screen while new list loads.
    mode = 'anna';
    for (const listener of changeListeners) listener();
    await waitForRow('Private task title on screen');
    expect(document.body.textContent).toContain('Private task title on screen');

    mode = 'fast-switch';
    fastStep = 0;
    for (const listener of changeListeners) listener();
    for (const listener of changeListeners) listener();
    await settle();
    expect(document.body.textContent).not.toContain(
      'Private task title on screen'
    );
    benGate.release?.();
    await waitForRow('Ben welcome message');
    expect(document.body.textContent).toContain('Ben welcome message');
  } finally {
    root.unmount();
    await settle();
    container.remove();
  }
});

test('NotificationsView: E key does nothing, every advertised key respects main real click rule, 31-item bulk keeps remaining selected, return cooldown preserves >30 rows, and late canRead:false refetches when newer state is ready', async () => {
  const { createRoot } = await import('react-dom/client');
  const setReadBatches: string[][] = [];
  const openedIds: string[] = [];
  const refusedCalls: string[] = [];
  let loadCount = 0;
  // Mirrors main/pages/view.ts: only mouse click, Enter, or Space grants a single-use click.
  let clickCredit = false;

  // Build 31 unread items for bulk >30 and >30-row return-preservation tests.
  const manyItems: NotificationItem[] = Array.from({ length: 31 }, (_, i) => ({
    id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(i + 1).padStart(12, '0')}`,
    type: 'task_assigned',
    app: 'tasks',
    title: `Task item ${i + 1}`,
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
  }));

  let lateResolve!: (ans: OwnAnswer) => void;
  let stateCall = 0;

  handler = async (name, value) => {
    if (name === 'notifications.state') {
      stateCall += 1;
      if (stateCall === 2) {
        // Delayed canRead: false that resolves AFTER stateCall 3 has finished loading.
        return new Promise<OwnAnswer>((resolve) => {
          lateResolve = resolve;
        });
      }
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
            items: manyItems,
            total: 31,
            hasMore: false,
            fetchedAt: Date.now(),
            isLastLook: false,
          },
        } satisfies NotificationsState,
      };
    }
    if (name === 'notifications.load') {
      loadCount += 1;
      return {
        ok: true,
        value: {
          filter: 'unread',
          wsId: null,
          items: manyItems,
          total: 31,
          hasMore: false,
          fetchedAt: Date.now(),
          isLastLook: false,
        },
      };
    }
    if (
      name === 'notifications.setRead' ||
      name === 'notifications.open' ||
      name === 'notifications.markAllRead'
    ) {
      if (!clickCredit) {
        refusedCalls.push(name);
        return { ok: false, why: 'not-allowed' };
      }
      clickCredit = false;
      if (name === 'notifications.setRead') {
        const { ids } = value as { ids: string[]; read: boolean };
        setReadBatches.push(ids);
        return { ok: true, value: { updated: ids, failed: [] } };
      }
      if (name === 'notifications.open') {
        const { id } = value as { id: string };
        openedIds.push(id);
        return { ok: true, value: { opened: true } };
      }
      return { ok: true, value: { marked: true, wsId: null } };
    }
    return { ok: false, why: 'failed' };
  };

  const pressKey = (
    target: EventTarget | null | undefined,
    key: string,
    shiftKey = false
  ) => {
    clickCredit = key === 'Enter' || key === ' ';
    const ev = Object.assign(
      new Event('keydown', { bubbles: true, cancelable: true }),
      {
        key,
        shiftKey,
        metaKey: false,
        ctrlKey: false,
        altKey: false,
      }
    );
    target?.dispatchEvent(ev as never);
  };

  const clickEl = (target: EventTarget | null | undefined) => {
    clickCredit = true;
    target?.dispatchEvent(new Event('click', { bubbles: true }) as never);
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
    expect(document.body.textContent).toContain('Task item 1');
    expect(document.body.textContent).toContain('Task item 31');

    // 1. With 31 rows loaded (> 30), focus/visibilitychange must NOT reload and shorten the list.
    const loadsBeforeReturn = loadCount;
    window.dispatchEvent(new Event('focus') as never);
    document.dispatchEvent(new Event('visibilitychange') as never);
    await settle();
    expect(loadCount).toBe(loadsBeforeReturn);

    // 2. Pressing E on a row must NOT send setRead (not a main-allowed click key).
    const rows = () =>
      container.querySelectorAll<HTMLElement>('[data-notification-row]');
    expect(rows().length).toBe(31);
    pressKey(rows()[0], 'e');
    pressKey(rows()[0], 'E');
    await settle();
    expect(setReadBatches.length).toBe(0);
    expect(refusedCalls.length).toBe(0);

    // 3. Every advertised navigation & selection key (ArrowDown, ArrowUp, J, K, X, Space,
    // Shift+X, Escape) works without calling any refused IPC; Enter opens with its real click credit.
    pressKey(rows()[0], 'ArrowDown');
    await settle();
    expect(rows()[1]?.getAttribute('data-active')).toBe('true');

    pressKey(rows()[1], 'ArrowUp');
    await settle();
    expect(rows()[0]?.getAttribute('data-active')).toBe('true');

    pressKey(rows()[0], 'j');
    await settle();
    expect(rows()[1]?.getAttribute('data-active')).toBe('true');

    pressKey(rows()[1], 'k');
    await settle();
    expect(rows()[0]?.getAttribute('data-active')).toBe('true');

    pressKey(rows()[0], ' ');
    await settle();
    expect(document.body.textContent).toContain('1 selected');

    pressKey(rows()[0], ' ');
    await settle();
    expect(document.body.textContent).not.toContain('selected');

    pressKey(rows()[0], 'x');
    await settle();
    expect(document.body.textContent).toContain('1 selected');

    pressKey(rows()[1], 'X', true);
    await settle();
    expect(document.body.textContent).toContain('2 selected');

    pressKey(document, 'Escape');
    await settle();
    expect(document.body.textContent).not.toContain('selected');
    expect(setReadBatches.length).toBe(0);

    pressKey(rows()[0], 'Enter');
    await settle();
    expect(openedIds.length).toBe(1);
    expect(refusedCalls.length).toBe(0);

    // 4. Restore 31 rows via two onChange notifications (stateCall 2 delayed + stateCall 3 ready).
    for (const listener of changeListeners) listener();
    for (const listener of changeListeners) listener();
    await settle();
    expect(document.body.textContent).toContain('Task item 31');

    // 5. Late canRead: false arrives AFTER stateCall 3 already loaded -> clears & refetches cleanly.
    const loadsBeforeLate = loadCount;
    lateResolve({
      ok: true,
      value: {
        canRead: false,
        reason: 'unsure',
        workspaces: [],
        activeWsId: null,
        initial: null,
      } satisfies NotificationsState,
    });
    await settle();
    expect(loadCount).toBeGreaterThan(loadsBeforeLate);
    expect(document.body.textContent).toContain('Task item 1');

    // 6. J, K, and X still work right after a mouse click on a row's checkbox,
    // and Page carries `relative` so sr-only live region does not cause double scroll.
    const pageEl = container.querySelector('[data-page]');
    expect(pageEl?.getAttribute('class')).toContain('relative');

    const firstCheckbox = container.querySelector<HTMLElement>(
      'button[role="checkbox"]'
    );
    clickEl(firstCheckbox);
    await settle();
    expect(document.body.textContent).toContain('1 selected');

    // Press X on the focused checkbox -> unselects; press J -> moves to row 2; K -> row 1.
    pressKey(firstCheckbox, 'x');
    await settle();
    expect(document.body.textContent).not.toContain('selected');
    pressKey(firstCheckbox, 'j');
    await settle();
    expect(rows()[1]?.getAttribute('data-active')).toBe('true');
    const secondCheckbox = container.querySelectorAll<HTMLElement>(
      'button[role="checkbox"]'
    )[1];
    pressKey(secondCheckbox, 'k');
    await settle();
    expect(rows()[0]?.getAttribute('data-active')).toBe('true');

    // 7. Select all 31 rows and bulk mark read:
    // sends 30 (main's max), keeps 1 remaining selected, and tells the person 1 is left.
    clickEl(firstCheckbox);
    await settle();
    const selectAllBtn = [...container.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Select all'
    );
    expect(selectAllBtn).toBeDefined();
    clickEl(selectAllBtn);
    await settle();
    expect(document.body.textContent).toContain('31 selected');

    const bulkReadBtn = [
      ...container.querySelectorAll('[data-notifications-bulk] button'),
    ].find((b) => b.textContent?.trim() === 'Mark as read');
    expect(bulkReadBtn).toBeDefined();
    clickEl(bulkReadBtn);
    await settle();
    expect(setReadBatches.at(-1)?.length).toBe(30);
    expect(document.body.textContent).toContain('1 selected');
    expect(document.body.textContent).toContain('1 more left');
    expect(refusedCalls.length).toBe(0);
  } finally {
    root.unmount();
    await settle();
    container.remove();
  }
});

const actionFixture = {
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
  set handler(next: typeof handler) {
    handler = next;
  },
};
export type NotificationActionFixture = typeof actionFixture;

registerNotificationActionCases(actionFixture);
registerNotificationRenewalCases(actionFixture);
