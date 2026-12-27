import { afterAll, beforeAll, expect, test } from 'bun:test';
import { Event, parseHTML } from 'linkedom';
import type {
  NotificationItem,
  NotificationsState,
} from '../../src/shared/notifications/calls';
import type { OwnAnswer } from '../../src/shared/own-calls';
import { I18nProvider } from '../src/ui/i18n';
import { NotificationsView } from '../src/ui/routes/notifications';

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

const WS_ANNA_PERSONAL = '11111111-1111-4111-8111-111111111111';
const WS_ANNA_STUDIO = '22222222-2222-4222-8222-222222222222';
const WS_BEN_PERSONAL = '33333333-3333-4333-8333-333333333333';

const ANNA_ITEM: NotificationItem = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  type: 'task_assigned',
  app: 'tasks',
  title: 'Private task title on screen',
  description: 'Should disappear on lock, This Mac, or account change',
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

test('NotificationsView clears kept rows on lock, This Mac during failed toggle, workspace switch across accounts, and fast unsure->ready transition', async () => {
  const { createRoot } = await import('react-dom/client');
  let mode: 'anna' | 'locked' | 'this-mac' | 'ben' | 'fast-switch' = 'anna';
  let fastStep = 0;
  const benGate: { release: (() => void) | null } = { release: null };
  const loadCalls: Array<Record<string, unknown>> = [];

  handler = async (name, value) => {
    if (mode === 'locked') return { ok: false, why: 'failed' };
    if (name === 'notifications.state') {
      if (mode === 'this-mac') {
        await new Promise((resolve) => setTimeout(resolve, 25));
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
      if (mode === 'this-mac') return { ok: false, why: 'not-allowed' };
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
      mode = 'this-mac';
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
    await settle();
    expect(document.body.textContent).toContain('Private task title on screen');

    // 1. App locks while a list is visible: state fails -> rows & workspaces cleared.
    mode = 'locked';
    for (const listener of changeListeners) listener();
    await settle();
    expect(document.body.textContent).not.toContain(
      'Private task title on screen'
    );
    expect(document.body.textContent).not.toContain('Mark Studio as read');

    // Restore Anna and test This Mac during failed toggle.
    mode = 'anna';
    for (const listener of changeListeners) listener();
    await settle();
    expect(document.body.textContent).toContain('Private task title on screen');

    // 2. Switching to "This Mac" while mark-read fails must clear kept list.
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
      'Switch to your Tuturuuu account'
    );

    // 3. Anna selects workspace "Studio", then Ben signs in with only "Ben Personal":
    // wsId must reset to null so Ben's list loads without error.
    mode = 'anna';
    for (const listener of changeListeners) listener();
    await settle();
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
    await settle();
    expect(loadCalls.at(-1)?.wsId).toBe(null);
    expect(document.body.textContent).toContain('Ben welcome message');
    expect(document.body.textContent).not.toContain(
      'Your notifications couldn’t be loaded.'
    );

    // 4. Two quick changes: first answer "unsure" (canRead: false), second "ready"
    // with initial: null -> old title must NOT stay on screen while new list loads.
    mode = 'anna';
    for (const listener of changeListeners) listener();
    await settle();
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
    await settle();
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
  handler = async (name, value) => {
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
      handler = async (name, value) => {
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
        handler = async (name, value) => {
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

  handler = async (name) => {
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
