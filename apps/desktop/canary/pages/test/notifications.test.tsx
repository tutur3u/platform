import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { renderToString } from 'react-dom/server';
import type {
  NotificationItem,
  NotificationsPage,
  NotificationWorkspace,
} from '../../src/shared/notifications/calls';
import type { OwnAnswer } from '../../src/shared/own-calls';
import { en, vi } from '../src/ui/app/texts/notifications';
import { I18nProvider } from '../src/ui/i18n';
import {
  NotificationsScreen,
  type NotificationsScreenProps,
} from '../src/ui/routes/notifications';
import {
  getNotificationsState,
  loadNotifications,
  markAllNotificationsRead,
  openNotification,
  openNotificationSettings,
  openNotificationsWeb,
  setNotificationsRead,
} from '../src/ui/routes/notifications/api';

const GLOBALS = ['window', 'navigator', 'document'] as const;
const saved = new Map<string, PropertyDescriptor | undefined>();

function setGlobal(name: (typeof GLOBALS)[number], value: unknown) {
  if (!saved.has(name))
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, value });
}

afterEach(() => {
  for (const [name, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
  saved.clear();
});

const NOW = new Date('2026-12-26T10:00:00.000Z');
const WS_PERSONAL: NotificationWorkspace = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Personal',
  personal: true,
};
const WS_STUDIO: NotificationWorkspace = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Studio',
  personal: false,
};

const SAMPLE_ITEMS: readonly NotificationItem[] = [
  {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
    type: 'workspace_invite',
    app: 'workspaces',
    title: 'Invited to Example Team',
    description: 'Open to review this invitation',
    createdAt: '2026-12-26T09:50:00.000Z',
    read: false,
    needsAction: true,
    canOpen: true,
    groupKey: null,
    actorName: 'Example Person',
    workspaceName: 'Studio',
  },
  {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
    type: 'task_assigned',
    app: 'tasks',
    title: 'Review https://example.test/link <script>alert(1)</script>',
    description: 'Sample task assigned to you',
    createdAt: '2026-12-26T08:00:00.000Z',
    read: false,
    needsAction: false,
    canOpen: true,
    groupKey: 's1',
    actorName: null,
    workspaceName: 'Personal',
  },
  {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
    type: 'task_assigned',
    app: 'tasks',
    title: 'Older event 1 on same task',
    description: '',
    createdAt: '2026-12-26T07:30:00.000Z',
    read: false,
    needsAction: false,
    canOpen: true,
    groupKey: 's1',
    actorName: null,
    workspaceName: 'Personal',
  },
  {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
    type: 'task_assigned',
    app: 'tasks',
    title: 'Older event 2 on same task',
    description: '',
    createdAt: '2026-12-26T07:00:00.000Z',
    read: false,
    needsAction: false,
    canOpen: true,
    groupKey: 's1',
    actorName: null,
    workspaceName: 'Personal',
  },
  {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5',
    type: 'mail_received',
    app: 'mail',
    title: 'Weekly design notes',
    description: 'Two new comments on the draft',
    createdAt: '2026-12-25T09:00:00.000Z',
    read: false,
    needsAction: false,
    canOpen: true,
    groupKey: null,
    actorName: 'An Le',
    workspaceName: 'Personal',
  },
];

const SAMPLE_PAGE: NotificationsPage = {
  filter: 'unread',
  wsId: null,
  items: SAMPLE_ITEMS,
  total: 5,
  hasMore: false,
  fetchedAt: Date.parse('2026-12-26T09:59:00.000Z'),
  isLastLook: false,
};

const NOOP = () => {};

function baseProps(
  overrides: Partial<NotificationsScreenProps> = {}
): NotificationsScreenProps {
  return {
    reason: 'ready',
    filter: 'unread',
    groupBy: 'time',
    wsId: null,
    workspaces: [WS_PERSONAL, WS_STUDIO],
    page: SAMPLE_PAGE,
    loading: false,
    refreshing: false,
    loadingMore: false,
    loadFailed: false,
    markAllPending: false,
    bulkPending: false,
    pendingIds: new Set(),
    selected: new Set(),
    shortcutsOpen: false,
    announcement: '',
    notice: null,
    actionError: null,
    now: NOW,
    onFilter: NOOP,
    onGroupBy: NOOP,
    onWorkspace: NOOP,
    onRefresh: NOOP,
    onLoadMore: NOOP,
    onMarkAllRead: NOOP,
    onMarkSectionRead: NOOP,
    onToggleRow: NOOP,
    onOpenRow: NOOP,
    onToggleSelect: NOOP,
    onSelectAll: NOOP,
    onClearSelection: NOOP,
    onBulkRead: NOOP,
    onShortcutsOpen: NOOP,
    onOpenSettings: NOOP,
    onOpenWeb: NOOP,
    ...overrides,
  };
}

function draw(
  language: 'en' | 'vi',
  overrides: Partial<NotificationsScreenProps> = {}
) {
  setGlobal('navigator', { language });
  setGlobal('document', { documentElement: { lang: '' } });
  return renderToString(
    <I18nProvider>
      <NotificationsScreen {...baseProps(overrides)} />
    </I18nProvider>
  );
}

describe('Notifications page (Parts 1 + 2)', () => {
  test('EN and VI share exact notifications.* keys', () => {
    expect(Object.keys(vi)).toEqual(Object.keys(en));
    for (const key of Object.keys(en))
      expect(key.startsWith('notifications.')).toBe(true);
  });

  test('renders native list in EN and VI without focus rings, px sizes, duplicate unread count, HTML injection or invite accept buttons', () => {
    const htmlEn = draw('en');
    expect(htmlEn).toContain('Notifications');
    expect(htmlEn).toContain('Unread');
    expect(htmlEn).toContain('All');
    expect(htmlEn).toContain('By time');
    expect(htmlEn).toContain('By app');
    expect(htmlEn).toContain('Mark all as read');
    expect(htmlEn).toContain('Mark section as read');
    expect(htmlEn).toContain('Open on website');
    expect(htmlEn).toContain('Needs action');
    expect(htmlEn).toContain('Today');
    expect(htmlEn).toContain('Yesterday');
    // Interpolated placeholders must actually contain values, never blank strings.
    expect(htmlEn).toContain('10m ago');
    expect(htmlEn).toContain('2h ago');
    expect(htmlEn).toContain('+2 more');
    // Shortcut hints rendered, without E (main only treats mouse/Enter/Space as clicks).
    expect(htmlEn).toContain('Shortcuts');
    expect(htmlEn).not.toContain('>E<');
    expect(htmlEn).not.toContain('Mark read / unread');
    // Plain text only: script tag escaped and no anchor link generated from text.
    expect(htmlEn).not.toContain('<script>');
    expect(htmlEn).not.toContain('<a ');
    // No focus rings or px font/spacing sizes added in Notifications route source.
    for (const file of ['index.tsx', 'shortcuts.tsx']) {
      const source = readFileSync(
        new URL(`../src/ui/routes/notifications/${file}`, import.meta.url),
        'utf8'
      );
      expect(source).not.toContain('focus-visible:ring');
      expect(source).not.toContain('focus:ring');
      expect(source).not.toMatch(/\[\d+px\]/);
    }
    // Workspace invites never show accept/decline buttons here.
    expect(htmlEn).not.toContain('>Accept<');
    expect(htmlEn).not.toContain('>Decline<');

    const htmlVi = draw('vi');
    expect(htmlVi).toContain('Thông báo');
    expect(htmlVi).toContain('Chưa đọc');
    expect(htmlVi).toContain('Theo thời gian');
    expect(htmlVi).toContain('Theo ứng dụng');
    expect(htmlVi).toContain('Đánh dấu tất cả đã đọc');
    expect(htmlVi).toContain('Mở trên trang web');
  });

  test('groups by app and shows bulk selection toolbar when rows are selected', () => {
    const byApp = draw('en', { groupBy: 'app' });
    expect(byApp).toContain('aria-label="Needs action"');
    expect(byApp).toContain('aria-label="Tasks"');
    expect(byApp).toContain('aria-label="Mail"');
    expect(byApp).not.toContain('aria-label="Today"');

    const withSelection = draw('en', {
      filter: 'all',
      selected: new Set([
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
      ]),
    });
    expect(withSelection).toContain('data-notifications-bulk=""');
    expect(withSelection).toContain('2 selected');
    expect(withSelection).toContain('Select all');
    expect(withSelection).toContain('Mark as read');
    expect(withSelection).toContain('Mark as unread');
  });

  test('mark all read button names the selected workspace when scoped', () => {
    const htmlEn = draw('en', { wsId: WS_STUDIO.id });
    expect(htmlEn).toContain('Mark Studio as read');
    const htmlVi = draw('vi', { wsId: WS_STUDIO.id });
    expect(htmlVi).toContain('Đánh dấu Studio đã đọc');
  });

  test('supports id-less last-look rows with fallback mail title, As of stamp, and no open/mark/select buttons', () => {
    const lastLookPage: NotificationsPage = {
      filter: 'unread',
      wsId: null,
      items: [
        {
          id: null,
          type: 'mail_received',
          app: 'mail',
          title: '',
          description: '',
          createdAt: '2026-12-26T09:00:00.000Z',
          read: false,
          needsAction: false,
          canOpen: false,
          groupKey: null,
          actorName: null,
          workspaceName: null,
        },
      ],
      total: 1,
      hasMore: false,
      fetchedAt: Date.parse('2026-12-26T09:30:00.000Z'),
      isLastLook: true,
    };
    const htmlEn = draw('en', { page: lastLookPage });
    expect(htmlEn).toContain('New mail');
    expect(htmlEn).toContain('As of ');
    expect(htmlEn).not.toContain('Mark as read');
    expect(htmlEn).not.toContain('role="checkbox"');
    expect(htmlEn).toContain('data-notification-row="last-look"');

    const htmlVi = draw('vi', { page: lastLookPage });
    expect(htmlVi).toContain('Thư mới');
    expect(htmlVi).toContain('Nội dung lúc ');
  });

  test('renders loading, empty, hasMore, error and unavailable states clearly without empty flash when page is null', () => {
    const loadingHtml = draw('en', {
      reason: 'unsure',
      page: null,
      loading: true,
    });
    expect(loadingHtml).toContain('data-notifications-state="loading"');
    expect(loadingHtml).toContain('data-waiting=""');

    // When ready with page === null (in-flight reload), never flash "All caught up".
    const pendingHtml = draw('en', { page: null, loading: false });
    expect(pendingHtml).not.toContain('All caught up');
    expect(pendingHtml).toContain('data-notifications-state="loading"');

    expect(
      draw('en', { page: { ...SAMPLE_PAGE, items: [], total: 0 } })
    ).toContain('All caught up');
    const moreHtml = draw('en', {
      page: { ...SAMPLE_PAGE, items: [], total: 35, hasMore: true },
    });
    expect(moreHtml).not.toContain('All caught up');
    expect(moreHtml).toContain('Load more');

    const errEn = draw('en', {
      reason: 'unsure',
      page: null,
      loadFailed: true,
    });
    expect(errEn).toContain('Your notifications couldn’t be loaded.');
    expect(errEn).toContain('Try again');
    expect(draw('vi', { page: null, loadFailed: true })).toContain(
      'Không tải được thông báo.'
    );

    expect(draw('en', { reason: 'this-mac', page: null })).toContain(
      'Switch to your Tuturuuu account'
    );
    const offlineHtml = draw('en', { reason: 'offline', page: null });
    expect(offlineHtml).toContain('You are offline');
    expect(offlineHtml).toContain('Try again');
    expect(draw('en', { reason: 'locked', page: null })).toContain(
      'Unlock Tuturuuu'
    );
  });

  test('IPC wrapper calls only notifications.* endpoints', async () => {
    const calls: [string, unknown][] = [];
    setGlobal('window', {
      tuturuuu: {
        call: async (name: string, value: unknown): Promise<OwnAnswer> => {
          calls.push([name, value]);
          return { ok: true, value: {} };
        },
      },
    });
    await getNotificationsState();
    await loadNotifications({ filter: 'unread', wsId: null, offset: 0 });
    await setNotificationsRead(['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'], true);
    await markAllNotificationsRead(null);
    await openNotification('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');
    await openNotificationSettings();
    await openNotificationsWeb();
    expect(calls.map(([name]) => name)).toEqual([
      'notifications.state',
      'notifications.load',
      'notifications.setRead',
      'notifications.markAllRead',
      'notifications.open',
      'notifications.open',
      'notifications.open',
    ]);
  });
});
