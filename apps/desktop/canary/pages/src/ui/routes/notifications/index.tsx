import {
  Bell,
  Check,
  CheckCheck,
  CircleAlert,
  CircleDot,
  Clock,
  ExternalLink,
  Inbox,
  Lock,
  Mail,
  MessageSquare,
  RefreshCw,
  Settings,
  User,
  Users,
  WifiOff,
  X,
} from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  NOTIFICATION_MAX_BATCH,
  NOTIFICATION_PAGE_SIZE,
  type NotificationApp,
  type NotificationFilter,
  type NotificationsPage,
  type NotificationsReason,
  type NotificationWorkspace,
} from '../../../../../src/shared/notifications/calls';
import { Page, PageTitle } from '../../components/page';
import { useI18n } from '../../i18n';
import type { MessageKey } from '../../i18n/en';
import { call } from '../../this-mac';
import {
  getNotificationsState,
  loadNotifications,
  markAllNotificationsRead,
  onNotificationsChanged,
  openNotification,
  openNotificationSettings,
  openNotificationsWeb,
  setNotificationsRead,
} from './api';
import {
  fallbackTitleKey,
  formatAsOfTime,
  formatNotificationTime,
  groupNotificationsByApp,
  groupNotificationsByTime,
  type NotificationGroupBy,
  type NotificationRow,
  type NotificationSectionKey,
} from './sections';
import {
  NotificationShortcutHints,
  NotificationShortcutsDialog,
} from './shortcuts';

const SECTION_LABEL: Record<NotificationSectionKey, MessageKey> = {
  needsAction: 'notifications.section.needsAction',
  today: 'notifications.section.today',
  yesterday: 'notifications.section.yesterday',
  earlier: 'notifications.section.earlier',
  tasks: 'notifications.app.tasks',
  mail: 'notifications.app.mail',
  chat: 'notifications.app.chat',
  track: 'notifications.app.track',
  workspaces: 'notifications.app.workspaces',
  account: 'notifications.app.account',
};

const APP_LABEL: Record<NotificationApp, MessageKey> = {
  tasks: 'notifications.app.tasks',
  mail: 'notifications.app.mail',
  chat: 'notifications.app.chat',
  track: 'notifications.app.track',
  workspaces: 'notifications.app.workspaces',
  account: 'notifications.app.account',
};

const REASON_LABEL: Record<
  Exclude<NotificationsReason, 'ready'>,
  MessageKey
> = {
  'signed-out': 'notifications.reason.signedOut',
  offline: 'notifications.reason.offline',
  'this-mac': 'notifications.reason.thisMac',
  locked: 'notifications.reason.locked',
  unsure: 'notifications.reason.unsure',
};

const ROW_SELECTOR = '[data-notification-row]';
const INTERACTIVE_TARGET =
  'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="listbox"], [role="menu"]';

function AppGlyph({ app }: { app: NotificationApp }) {
  const props = { 'aria-hidden': true as const, className: 'size-4' };
  switch (app) {
    case 'tasks':
      return <CheckCheck {...props} />;
    case 'mail':
      return <Mail {...props} />;
    case 'chat':
      return <MessageSquare {...props} />;
    case 'track':
      return <Clock {...props} />;
    case 'workspaces':
      return <Users {...props} />;
    case 'account':
      return <User {...props} />;
  }
}

function ReasonGlyph({
  reason,
}: {
  reason: Exclude<NotificationsReason, 'ready'>;
}) {
  const props = { 'aria-hidden': true as const, className: 'size-5' };
  if (reason === 'offline') return <WifiOff {...props} />;
  if (reason === 'locked') return <Lock {...props} />;
  return <Bell {...props} />;
}

const RETURN_COOLDOWN_MS = 10_000;

export type NotificationsScreenProps = {
  reason: NotificationsReason;
  filter: NotificationFilter;
  groupBy: NotificationGroupBy;
  wsId: string | null;
  workspaces: readonly NotificationWorkspace[];
  page: NotificationsPage | null;
  loading: boolean;
  refreshing: boolean;
  loadingMore: boolean;
  loadFailed: boolean;
  markAllPending: boolean;
  bulkPending: boolean;
  pendingIds: ReadonlySet<string>;
  selected: ReadonlySet<string>;
  shortcutsOpen: boolean;
  announcement: string;
  notice: string | null;
  actionError: string | null;
  now?: Date;
  onFilter(next: NotificationFilter): void;
  onGroupBy(next: NotificationGroupBy): void;
  onWorkspace(wsId: string | null): void;
  onRefresh(): void;
  onLoadMore(): void;
  onMarkAllRead(): void;
  onMarkSectionRead(rows: readonly NotificationRow[]): void;
  onToggleRow(row: NotificationRow): void;
  onOpenRow(row: NotificationRow): void;
  onToggleSelect(
    rowKey: string,
    range: boolean,
    orderedLiveKeys: readonly string[]
  ): void;
  onSelectAll(orderedLiveKeys: readonly string[]): void;
  onClearSelection(): void;
  onBulkRead(read: boolean, rows: readonly NotificationRow[]): void;
  onShortcutsOpen(open: boolean): void;
  onOpenSettings(): void;
  onOpenWeb(): void;
  onSignIn?: () => void;
};

/**
 * Pure presentation for native Notifications (Parts 1 + 2).
 * No second sidebar, no duplicate unread count badge, no focus rings added,
 * plain-text rendering only, Desktop typography rules, Time/App grouping,
 * multi-select, full website keyboard shortcuts, and id-less last-look support.
 */
export function NotificationsScreen({
  reason,
  filter,
  groupBy,
  wsId,
  workspaces,
  page,
  loading,
  refreshing,
  loadingMore,
  loadFailed,
  markAllPending,
  bulkPending,
  pendingIds,
  selected,
  shortcutsOpen,
  announcement,
  notice,
  actionError,
  now,
  onFilter,
  onGroupBy,
  onWorkspace,
  onRefresh,
  onLoadMore,
  onMarkAllRead,
  onMarkSectionRead,
  onToggleRow,
  onOpenRow,
  onToggleSelect,
  onSelectAll,
  onClearSelection,
  onBulkRead,
  onShortcutsOpen,
  onOpenSettings,
  onOpenWeb,
  onSignIn,
}: NotificationsScreenProps) {
  const { t, language } = useI18n();
  const canRead = reason === 'ready';
  const listRef = useRef<HTMLDivElement>(null);
  const [activeKey, setActiveKey] = useState<string | null>(null);

  const activeWorkspace = useMemo(
    () => (wsId ? (workspaces.find((ws) => ws.id === wsId) ?? null) : null),
    [wsId, workspaces]
  );

  const sections = useMemo(() => {
    if (!page) return [];
    return groupBy === 'app'
      ? groupNotificationsByApp(page.items)
      : groupNotificationsByTime(page.items, now);
  }, [page, groupBy, now]);

  const orderedRows = useMemo(
    () => sections.flatMap((section) => section.rows),
    [sections]
  );

  const orderedLiveKeys = useMemo(
    () =>
      orderedRows.filter((row) => row.lead.id !== null).map((row) => row.key),
    [orderedRows]
  );

  const visibleSelectedRows = useMemo(
    () =>
      orderedRows.filter(
        (row) => row.lead.id !== null && selected.has(row.key)
      ),
    [orderedRows, selected]
  );

  const hasLiveUnread = useMemo(
    () => Boolean(page?.items.some((item) => item.id !== null && !item.read)),
    [page]
  );

  const currentActiveKey =
    activeKey && orderedRows.some((row) => row.key === activeKey)
      ? activeKey
      : (orderedRows[0]?.key ?? null);

  const focusRowByKey = useCallback((key: string | undefined) => {
    if (!key) return;
    setActiveKey(key);
    const elements = [
      ...(listRef.current?.querySelectorAll<HTMLElement>(ROW_SELECTOR) ?? []),
    ];
    const target = elements.find((el) => el.dataset.rowKey === key);
    target?.focus?.();
    target?.scrollIntoView?.({ block: 'nearest' });
  }, []);

  const handleListKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      const rowEl = target?.closest<HTMLElement>(ROW_SELECTOR);
      const isRowCheckbox = target?.getAttribute('role') === 'checkbox';
      if (!rowEl || (rowEl !== target && !isRowCheckbox)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const key = rowEl.dataset.rowKey ?? '';
      const index = orderedRows.findIndex((row) => row.key === key);
      const row = orderedRows[index];
      if (!row) return;
      const move = (nextIndex: number) => {
        const clamped = Math.max(
          0,
          Math.min(orderedRows.length - 1, nextIndex)
        );
        focusRowByKey(orderedRows[clamped]?.key);
      };

      switch (event.key) {
        case 'ArrowDown':
        case 'j':
        case 'J':
          move(index + 1);
          break;
        case 'ArrowUp':
        case 'k':
        case 'K':
          move(index - 1);
          break;
        case 'Home':
          move(0);
          break;
        case 'End':
          move(orderedRows.length - 1);
          break;
        case 'Enter':
          if (rowEl !== target) return;
          if (row.lead.id !== null && row.lead.canOpen) onOpenRow(row);
          break;
        case 'x':
        case 'X':
          if (row.lead.id !== null)
            onToggleSelect(row.key, event.shiftKey, orderedLiveKeys);
          break;
        case ' ':
          if (rowEl !== target) return;
          if (row.lead.id !== null)
            onToggleSelect(row.key, false, orderedLiveKeys);
          break;
        default:
          return;
      }
      event.preventDefault();
    },
    [orderedRows, orderedLiveKeys, focusRowByKey, onOpenRow, onToggleSelect]
  );

  // Page-wide shortcuts (`?` for help dialog, `Esc` to clear selection, `J`/`K`
  // to enter the list when focus is on the document body).
  const pageKeyRef = useRef<(event: globalThis.KeyboardEvent) => void>(
    () => {}
  );
  pageKeyRef.current = (event) => {
    if (
      event.defaultPrevented ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey
    )
      return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (shortcutsOpen || target?.closest(INTERACTIVE_TARGET)) return;
    if (event.key === '?') {
      onShortcutsOpen(true);
      event.preventDefault();
      return;
    }
    if (event.key === 'Escape' && visibleSelectedRows.length > 0) {
      onClearSelection();
      event.preventDefault();
      return;
    }
    if (
      (event.key === 'j' || event.key === 'J' || event.key === 'ArrowDown') &&
      !target?.closest(ROW_SELECTOR) &&
      orderedRows.length > 0
    ) {
      focusRowByKey(currentActiveKey ?? orderedRows[0]?.key);
      event.preventDefault();
    }
  };

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) =>
      pageKeyRef.current(event);
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const markAllLabel = activeWorkspace
    ? t('notifications.markWorkspaceRead', { workspace: activeWorkspace.name })
    : t('notifications.markAllRead');

  return (
    <Page className="relative mx-auto max-w-4xl space-y-6 pb-16">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <PageTitle>{t('notifications.title')}</PageTitle>
          {page?.isLastLook && (
            <span className="rounded-md bg-muted px-2 py-0.5 text-muted-foreground text-xs leading-snug tabular-nums">
              {t('notifications.asOf', {
                time: formatAsOfTime(page.fetchedAt, language, now),
              })}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onOpenWeb}
            className="gap-1.5 text-muted-foreground text-sm leading-snug hover:text-foreground"
          >
            <ExternalLink aria-hidden="true" className="size-3.5" />
            <span>{t('notifications.openWebsite')}</span>
          </Button>
          {canRead && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t('notifications.refresh')}
              disabled={refreshing || loading}
              onClick={onRefresh}
            >
              <RefreshCw
                aria-hidden="true"
                className={refreshing ? 'size-4 animate-spin' : 'size-4'}
              />
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t('notifications.settings')}
            onClick={onOpenSettings}
          >
            <Settings aria-hidden="true" className="size-4" />
          </Button>
        </div>
      </header>

      {canRead && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label={t('notifications.title')}
                className="inline-flex rounded-lg bg-muted/60 p-0.5"
              >
                <Button
                  type="button"
                  size="sm"
                  variant={filter === 'unread' ? 'secondary' : 'ghost'}
                  aria-pressed={filter === 'unread'}
                  onClick={() => onFilter('unread')}
                  className="h-8 px-2.5 text-sm leading-snug"
                >
                  {t('notifications.unread')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={filter === 'all' ? 'secondary' : 'ghost'}
                  aria-pressed={filter === 'all'}
                  onClick={() => onFilter('all')}
                  className="h-8 px-2.5 text-sm leading-snug"
                >
                  {t('notifications.all')}
                </Button>
              </div>

              <div
                role="group"
                aria-label={t('notifications.groupBy')}
                className="inline-flex rounded-lg bg-muted/60 p-0.5"
              >
                <Button
                  type="button"
                  size="sm"
                  variant={groupBy === 'time' ? 'secondary' : 'ghost'}
                  aria-pressed={groupBy === 'time'}
                  onClick={() => onGroupBy('time')}
                  className="h-8 px-2.5 text-sm leading-snug"
                >
                  {t('notifications.groupTime')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={groupBy === 'app' ? 'secondary' : 'ghost'}
                  aria-pressed={groupBy === 'app'}
                  onClick={() => onGroupBy('app')}
                  className="h-8 px-2.5 text-sm leading-snug"
                >
                  {t('notifications.groupApp')}
                </Button>
              </div>

              {workspaces.length > 1 && (
                <label className="inline-flex items-center">
                  <span className="sr-only">
                    {t('notifications.scopeLabel')}
                  </span>
                  <select
                    aria-label={t('notifications.scopeLabel')}
                    value={wsId ?? ''}
                    onChange={(event) =>
                      onWorkspace(event.target.value || null)
                    }
                    className="h-8 max-w-44 truncate rounded-md border bg-background px-2.5 text-foreground text-sm leading-snug outline-none"
                  >
                    <option value="">{t('notifications.allWorkspaces')}</option>
                    {workspaces.map((ws) => (
                      <option key={ws.id} value={ws.id}>
                        {ws.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={markAllPending || loading || !hasLiveUnread}
              onClick={onMarkAllRead}
              className="h-8 shrink-0 gap-1.5 whitespace-nowrap text-sm leading-snug"
            >
              <CheckCheck aria-hidden="true" className="size-3.5" />
              <span className="max-w-52 truncate">{markAllLabel}</span>
            </Button>
          </div>

          {visibleSelectedRows.length > 0 && (
            <div
              data-notifications-bulk=""
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/60 px-3 py-2"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-sm leading-snug tabular-nums">
                  {t('notifications.selectedCount', {
                    count: visibleSelectedRows.length,
                  })}
                </span>
                {visibleSelectedRows.length < orderedLiveKeys.length && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => onSelectAll(orderedLiveKeys)}
                    className="h-7 px-2 text-sm leading-snug"
                  >
                    {t('notifications.selectAll')}
                  </Button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={bulkPending}
                  onClick={() => onBulkRead(true, visibleSelectedRows)}
                  className="h-7 gap-1 px-2.5 text-sm leading-snug"
                >
                  <Check aria-hidden="true" className="size-3.5" />
                  <span>{t('notifications.markRead')}</span>
                </Button>
                {filter !== 'unread' && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={bulkPending}
                    onClick={() => onBulkRead(false, visibleSelectedRows)}
                    className="h-7 gap-1 px-2.5 text-sm leading-snug"
                  >
                    <CircleDot aria-hidden="true" className="size-3.5" />
                    <span>{t('notifications.markUnread')}</span>
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={t('notifications.clearSelection')}
                  onClick={onClearSelection}
                  className="h-7 px-2 text-muted-foreground text-sm leading-snug hover:text-foreground"
                >
                  <X aria-hidden="true" className="size-3.5" />
                  <span>{t('notifications.clearSelection')}</span>
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {notice && (
        <p
          role="status"
          className="rounded-lg bg-muted/60 px-3 py-2 text-pretty text-muted-foreground text-sm leading-snug tabular-nums"
        >
          {notice}
        </p>
      )}

      {actionError && (
        <p
          role="alert"
          className="rounded-lg bg-destructive/10 px-3 py-2 text-destructive text-pretty text-sm leading-snug"
        >
          {actionError}
        </p>
      )}

      {loading && !page ? (
        <div
          data-waiting=""
          data-notifications-state="loading"
          aria-busy="true"
          className="space-y-3 py-2"
        >
          {['w-9/12', 'w-7/12', 'w-10/12', 'w-8/12'].map((width) => (
            <div
              key={width}
              aria-hidden="true"
              className="flex items-start gap-3 rounded-lg bg-muted/30 p-3"
            >
              <Skeleton className="size-8 shrink-0 rounded-full" />
              <div className="min-w-0 flex-1 space-y-2">
                <Skeleton className={`h-3.5 ${width}`} />
                <Skeleton className="h-3 w-5/12" />
              </div>
              <Skeleton className="h-3 w-10 shrink-0" />
            </div>
          ))}
          <span role="status" className="sr-only">
            {t('notifications.loading')}
          </span>
        </div>
      ) : loadFailed && !page ? (
        <div
          role="alert"
          data-notifications-state="error"
          className="grid min-h-72 place-content-center justify-items-center gap-3 rounded-xl border border-dashed p-6 text-center"
        >
          <span className="flex size-11 items-center justify-center rounded-xl bg-muted text-destructive">
            <CircleAlert aria-hidden="true" className="size-5" />
          </span>
          <p className="text-pretty font-medium text-base leading-snug">
            {t('notifications.error.load')}
          </p>
          <Button
            type="button"
            size="sm"
            onClick={onRefresh}
            className="text-sm leading-snug"
          >
            {t('notifications.error.retry')}
          </Button>
        </div>
      ) : reason !== 'ready' ? (
        <div
          data-notifications-state={reason}
          className="grid min-h-72 place-content-center justify-items-center gap-3 rounded-xl border border-dashed p-6 text-center"
        >
          <span className="flex size-11 items-center justify-center rounded-xl bg-muted text-muted-foreground">
            <ReasonGlyph reason={reason} />
          </span>
          <p className="max-w-sm text-pretty text-muted-foreground text-base leading-relaxed">
            {t(REASON_LABEL[reason])}
          </p>
          {reason === 'signed-out' && (
            <Button
              type="button"
              size="sm"
              onClick={onSignIn}
              className="text-sm leading-snug"
            >
              {t('apps.signIn')}
            </Button>
          )}
          {reason === 'offline' && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onRefresh}
              className="text-sm leading-snug"
            >
              {t('notifications.error.retry')}
            </Button>
          )}
        </div>
      ) : !page ? (
        <div
          data-waiting=""
          data-notifications-state="loading"
          aria-busy="true"
          className="min-h-72"
        >
          <span role="status" className="sr-only">
            {t('notifications.loading')}
          </span>
        </div>
      ) : sections.length === 0 && page.hasMore ? (
        <div
          data-notifications-state="more"
          className="grid min-h-72 place-content-center justify-items-center gap-3 rounded-xl border border-dashed p-6 text-center"
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loadingMore}
            onClick={onLoadMore}
            className="text-sm leading-snug"
          >
            {t('notifications.loadMore')}
          </Button>
        </div>
      ) : sections.length === 0 ? (
        <div
          data-notifications-state="empty"
          className="grid min-h-72 place-content-center justify-items-center gap-3 rounded-xl border border-dashed p-6 text-center"
        >
          <span className="flex size-11 items-center justify-center rounded-xl bg-muted text-muted-foreground">
            {filter === 'unread' ? (
              <CheckCheck aria-hidden="true" className="size-5" />
            ) : (
              <Inbox aria-hidden="true" className="size-5" />
            )}
          </span>
          <p className="text-pretty font-medium text-base leading-snug">
            {filter === 'unread'
              ? t('notifications.empty.unread')
              : t('notifications.empty.all')}
          </p>
          {filter === 'unread' && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => onFilter('all')}
              className="text-sm leading-snug"
            >
              {t('notifications.showAll')}
            </Button>
          )}
        </div>
      ) : (
        <div
          ref={listRef}
          onKeyDown={handleListKeyDown}
          data-notifications-state="ready"
          className="space-y-6"
        >
          {sections.map((section) => {
            const sectionUnreadRows = section.rows.filter(
              (row) => row.lead.id !== null && row.unread
            );
            return (
              <section
                key={section.key}
                aria-label={t(SECTION_LABEL[section.key])}
                className="space-y-2"
              >
                <div className="flex items-center justify-between gap-2 px-1">
                  <h2 className="text-balance text-muted-foreground text-xs leading-snug">
                    {t(SECTION_LABEL[section.key])}
                  </h2>
                  {sectionUnreadRows.length > 0 && (
                    <button
                      type="button"
                      disabled={bulkPending}
                      onClick={() => onMarkSectionRead(sectionUnreadRows)}
                      className="rounded px-1.5 py-0.5 text-muted-foreground text-xs leading-snug outline-none hover:bg-accent/50 hover:text-foreground disabled:opacity-50"
                    >
                      {t('notifications.markSectionRead')}
                    </button>
                  )}
                </div>
                <ul className="space-y-1">
                  {section.rows.map((row) => {
                    const { lead } = row;
                    const isLive = lead.id !== null;
                    const isRowPending = row.ids.some((id) =>
                      pendingIds.has(id)
                    );
                    const isSelected = isLive && selected.has(row.key);
                    const isActive = currentActiveKey === row.key;
                    const canOpen = isLive && lead.canOpen;
                    const title = lead.title || t(fallbackTitleKey(lead.type));
                    const timeText = formatNotificationTime(
                      lead.createdAt,
                      language,
                      t,
                      now
                    );
                    const appText = t(APP_LABEL[lead.app]);

                    const body = (
                      <>
                        <span className="mt-2 flex size-2 shrink-0 items-center justify-center">
                          {row.unread && (
                            <span
                              aria-hidden="true"
                              className="size-2 rounded-full bg-primary"
                            />
                          )}
                        </span>
                        <span
                          aria-hidden="true"
                          className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"
                        >
                          <AppGlyph app={lead.app} />
                        </span>
                        <div className="min-w-0 max-w-[40rem] flex-1 space-y-1">
                          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                            <p
                              className={
                                row.unread
                                  ? 'min-w-0 break-words text-pretty font-medium text-base leading-snug text-foreground'
                                  : 'min-w-0 break-words text-pretty text-base leading-snug text-muted-foreground'
                              }
                            >
                              {title}
                            </p>
                            {timeText && (
                              <span className="shrink-0 text-muted-foreground text-xs leading-snug tabular-nums">
                                {timeText}
                              </span>
                            )}
                          </div>
                          {lead.description && (
                            <p className="line-clamp-2 break-words text-pretty text-muted-foreground text-sm leading-relaxed">
                              {lead.description}
                            </p>
                          )}
                          <div className="flex flex-wrap items-center gap-2 pt-0.5 text-muted-foreground text-xs leading-snug">
                            <span>{appText}</span>
                            {lead.actorName && <span>{lead.actorName}</span>}
                            {!activeWorkspace && lead.workspaceName && (
                              <span>{lead.workspaceName}</span>
                            )}
                            {row.extraCount > 0 && (
                              <span className="tabular-nums">
                                {t('notifications.stackMore', {
                                  count: row.extraCount,
                                })}
                              </span>
                            )}
                          </div>
                        </div>
                      </>
                    );

                    return (
                      <li
                        key={row.key}
                        tabIndex={isActive ? 0 : -1}
                        data-notification-row={lead.id ?? 'last-look'}
                        data-row-key={row.key}
                        data-active={isActive ? 'true' : undefined}
                        data-selected={isSelected ? 'true' : undefined}
                        onFocus={() => setActiveKey(row.key)}
                        className={
                          isSelected
                            ? 'flex items-start gap-2 rounded-lg bg-accent/60 px-2.5 py-2.5 outline-none'
                            : 'flex items-start gap-2 rounded-lg px-2.5 py-2.5 outline-none hover:bg-accent/40 data-[active=true]:bg-accent/30'
                        }
                      >
                        {isLive ? (
                          <button
                            type="button"
                            role="checkbox"
                            aria-checked={isSelected}
                            aria-label={t('notifications.selectRowNamed', {
                              title,
                            })}
                            onClick={(event) =>
                              onToggleSelect(
                                row.key,
                                event.shiftKey,
                                orderedLiveKeys
                              )
                            }
                            className={
                              isSelected
                                ? 'mt-1.5 flex size-4 shrink-0 items-center justify-center rounded border border-primary bg-primary text-primary-foreground outline-none'
                                : 'mt-1.5 flex size-4 shrink-0 items-center justify-center rounded border border-muted-foreground/40 bg-background outline-none hover:border-foreground'
                            }
                          >
                            {isSelected && (
                              <Check aria-hidden="true" className="size-3" />
                            )}
                          </button>
                        ) : (
                          <span
                            aria-hidden="true"
                            className="mt-1.5 size-4 shrink-0"
                          />
                        )}

                        {canOpen ? (
                          <button
                            type="button"
                            onClick={() => onOpenRow(row)}
                            className="flex min-w-0 flex-1 items-start gap-2.5 rounded-md text-left outline-none"
                          >
                            {body}
                          </button>
                        ) : (
                          <div className="flex min-w-0 flex-1 items-start gap-2.5">
                            {body}
                          </div>
                        )}

                        {isLive && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            disabled={isRowPending || bulkPending}
                            aria-label={
                              row.unread
                                ? t('notifications.markRead')
                                : t('notifications.markUnread')
                            }
                            title={
                              row.unread
                                ? t('notifications.markRead')
                                : t('notifications.markUnread')
                            }
                            onClick={() => onToggleRow(row)}
                            className="size-8 shrink-0 text-muted-foreground hover:text-foreground"
                          >
                            {row.unread ? (
                              <Check aria-hidden="true" className="size-4" />
                            ) : (
                              <CircleDot
                                aria-hidden="true"
                                className="size-4"
                              />
                            )}
                          </Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}

          {page.hasMore && (
            <div className="flex justify-center pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={loadingMore}
                onClick={onLoadMore}
                className="text-sm leading-snug"
              >
                {t('notifications.loadMore')}
              </Button>
            </div>
          )}

          <NotificationShortcutHints onShowAll={() => onShortcutsOpen(true)} />
        </div>
      )}

      <NotificationShortcutsDialog
        open={shortcutsOpen}
        onOpenChange={onShortcutsOpen}
      />
      <div aria-live="polite" className="sr-only">
        {announcement}
      </div>
    </Page>
  );
}

/** Stateful native Notifications route bound to main's isolated call table. */
export function NotificationsView() {
  const { t } = useI18n();
  const [reason, setReason] = useState<NotificationsReason>('unsure');
  const [workspaces, setWorkspaces] = useState<
    readonly NotificationWorkspace[]
  >([]);
  const [filter, setFilter] = useState<NotificationFilter>('unread');
  const [groupBy, setGroupBy] = useState<NotificationGroupBy>('time');
  const [wsId, setWsId] = useState<string | null>(null);
  const [page, setPage] = useState<NotificationsPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [markAllPending, setMarkAllPending] = useState(false);
  const [bulkPending, setBulkPending] = useState(false);
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(new Set());
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const stateTurn = useRef(0);
  const listTurn = useRef(0);
  const lastSelectedKey = useRef<string | null>(null);
  const lastFetchedAt = useRef(0);
  const filterRef = useRef(filter);
  const wsIdRef = useRef(wsId);
  const pageRef = useRef(page);
  const reasonRef = useRef(reason);
  filterRef.current = filter;
  wsIdRef.current = wsId;
  pageRef.current = page;
  reasonRef.current = reason;

  const clearSelection = useCallback(
    (announce = false) => {
      setSelected(new Set());
      lastSelectedKey.current = null;
      if (announce)
        setAnnouncement(t('notifications.announced.selectionCleared'));
    },
    [t]
  );

  const fetchList = useCallback(
    async (
      nextFilter: NotificationFilter,
      nextWsId: string | null,
      options: {
        offset?: number;
        refresh?: boolean;
        quiet?: boolean;
        keepActionError?: boolean;
      } = {}
    ) => {
      const turn = ++listTurn.current;
      const stateAtStart = stateTurn.current;
      const offset = options.offset ?? 0;
      const prevLength = pageRef.current?.items.length ?? 0;
      if (offset > 0) setLoadingMore(true);
      else if (options.quiet) setRefreshing(true);
      else setLoading(true);
      setLoadFailed(false);
      if (!options.keepActionError) {
        setActionError(null);
        setNotice(null);
      }
      try {
        const next = await loadNotifications({
          filter: nextFilter,
          wsId: nextWsId,
          offset,
          refresh: options.refresh ?? false,
        });
        if (turn !== listTurn.current || stateAtStart !== stateTurn.current)
          return;
        // If "Load more" returned a disjoint slice after cache wipe, reload from start.
        if (offset > 0 && next.items.length < prevLength) {
          void fetchList(nextFilter, nextWsId, {
            offset: 0,
            refresh: true,
            quiet: true,
            keepActionError: options.keepActionError,
          });
          return;
        }
        lastFetchedAt.current = Date.now();
        setPage(next);
      } catch {
        if (turn !== listTurn.current || stateAtStart !== stateTurn.current)
          return;
        if (pageRef.current && reasonRef.current === 'ready') {
          if (!options.keepActionError)
            setActionError(t('notifications.error.load'));
        } else setLoadFailed(true);
      } finally {
        if (turn === listTurn.current) {
          setLoading(false);
          setRefreshing(false);
          setLoadingMore(false);
        }
      }
    },
    [t]
  );

  const wipeLocal = useCallback((cancelLoads: boolean) => {
    if (cancelLoads) listTurn.current += 1;
    wsIdRef.current = null;
    lastSelectedKey.current = null;
    lastFetchedAt.current = 0;
    setWorkspaces([]);
    setWsId(null);
    setPage(null);
    setSelected(new Set());
    setNotice(null);
    setActionError(null);
    if (cancelLoads) {
      setLoading(false);
      setRefreshing(false);
      setLoadingMore(false);
    }
  }, []);

  const syncState = useCallback(async () => {
    const turn = ++stateTurn.current;
    setLoadFailed(false);
    try {
      const next = await getNotificationsState();
      if (!next.canRead) {
        // Always clear kept data immediately on canRead: false, even if another
        // state call has already started. If a newer state already reached ready
        // and loaded, reload once so the screen never stays blank.
        const isLatest = turn === stateTurn.current;
        const newerAlreadyReady = !isLatest && reasonRef.current === 'ready';
        wipeLocal(isLatest);
        if (isLatest) setReason(next.reason);
        else if (newerAlreadyReady)
          void fetchList(filterRef.current, wsIdRef.current, { refresh: true });
        return;
      }
      if (turn !== stateTurn.current) return;
      setReason(next.reason);
      setWorkspaces(next.workspaces);
      // Reset workspace filter if the selected workspace does not belong to this person.
      const validWsId =
        wsIdRef.current &&
        next.workspaces.some((ws) => ws.id === wsIdRef.current)
          ? wsIdRef.current
          : null;
      if (validWsId !== wsIdRef.current) {
        wsIdRef.current = validWsId;
        setWsId(validWsId);
        setSelected(new Set());
        lastSelectedKey.current = null;
      }
      const currentFilter = filterRef.current;
      if (next.initial && currentFilter === 'unread' && validWsId === null) {
        // Show the last known list at once, then refresh quietly.
        lastFetchedAt.current = Date.now();
        setPage(next.initial);
        setLoading(false);
        void fetchList('unread', null, { refresh: true, quiet: true });
      } else {
        setPage(null);
        void fetchList(currentFilter, validWsId, { refresh: true });
      }
    } catch {
      // A locked app refuses all calls: always clear kept rows before checking turn.
      const isLatest = turn === stateTurn.current;
      const newerAlreadyReady = !isLatest && reasonRef.current === 'ready';
      wipeLocal(isLatest);
      if (!isLatest) {
        if (newerAlreadyReady)
          void fetchList(filterRef.current, wsIdRef.current, { refresh: true });
        return;
      }
      setReason('unsure');
      setLoadFailed(true);
    }
  }, [fetchList, wipeLocal]);

  useEffect(() => {
    void syncState();
    return onNotificationsChanged(() => {
      void syncState();
    });
  }, [syncState]);

  // Quietly refresh once when returning to the page, unless loaded moments ago
  // or more than the first page is currently loaded (so Load more isn't cut).
  useEffect(() => {
    const onReturn = () => {
      const current = pageRef.current;
      if (
        document.visibilityState !== 'visible' ||
        reasonRef.current !== 'ready' ||
        current === null ||
        current.items.length > NOTIFICATION_PAGE_SIZE ||
        Date.now() - lastFetchedAt.current < RETURN_COOLDOWN_MS
      )
        return;
      lastFetchedAt.current = Date.now();
      void fetchList(filterRef.current, wsIdRef.current, {
        refresh: true,
        quiet: true,
        keepActionError: true,
      });
    };
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('focus', onReturn);
    return () => {
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('focus', onReturn);
    };
  }, [fetchList]);

  const handleFilter = (next: NotificationFilter) => {
    if (next === filter) return;
    clearSelection();
    setFilter(next);
    setPage(null);
    void fetchList(next, wsId, { refresh: true });
  };

  const handleGroupBy = (next: NotificationGroupBy) => {
    if (next === groupBy) return;
    clearSelection();
    setGroupBy(next);
  };

  const handleWorkspace = (nextWsId: string | null) => {
    if (nextWsId === wsId) return;
    clearSelection();
    wsIdRef.current = nextWsId;
    setWsId(nextWsId);
    setPage(null);
    void fetchList(filter, nextWsId, { refresh: true });
  };

  const handleRefresh = () => {
    if (reasonRef.current !== 'ready') {
      setLoading(true);
      void syncState();
      return;
    }
    void fetchList(filter, wsId, { refresh: true, quiet: page !== null });
  };

  const handleLoadMore = () => {
    if (!page || loadingMore) return;
    void fetchList(filter, wsId, { offset: page.items.length, refresh: true });
  };

  const applyReadUpdate = useCallback(
    (updated: readonly string[], read: boolean) => {
      const done = new Set(updated);
      const current = pageRef.current;
      const remaining =
        current && current.filter === 'unread' && read
          ? current.items.filter(
              (item) => item.id === null || !done.has(item.id)
            )
          : null;
      const needsNextPage = Boolean(
        current && remaining && remaining.length === 0 && current.hasMore
      );
      setPage((prev) => {
        if (!prev) return prev;
        const items =
          prev.filter === 'unread' && read
            ? prev.items.filter(
                (item) => item.id === null || !done.has(item.id)
              )
            : prev.items.map((item) =>
                item.id !== null && done.has(item.id) ? { ...item, read } : item
              );
        return { ...prev, items };
      });
      if (needsNextPage && current)
        void fetchList(current.filter, current.wsId, {
          offset: 0,
          refresh: true,
          keepActionError: true,
        });
    },
    [fetchList]
  );

  const runReadBatch = useCallback(
    async (
      ids: readonly string[],
      read: boolean,
      isBulk: boolean
    ): Promise<readonly string[]> => {
      const unique = [...new Set(ids)];
      const batch = unique.slice(0, NOTIFICATION_MAX_BATCH);
      const remaining = unique.length - batch.length;
      if (batch.length === 0) return [];
      setActionError(null);
      setNotice(null);
      if (isBulk) setBulkPending(true);
      setPendingIds((prev) => new Set([...prev, ...batch]));
      try {
        const result = await setNotificationsRead(batch, read);
        if (result.updated.length > 0) {
          applyReadUpdate(result.updated, read);
          if (remaining > 0) {
            const msg = t('notifications.announced.markedRemaining', {
              updated: result.updated.length,
              remaining,
            });
            setNotice(msg);
            setAnnouncement(msg);
          } else {
            setAnnouncement(
              t(
                read
                  ? 'notifications.announced.markedRead'
                  : 'notifications.announced.markedUnread'
              )
            );
          }
        }
        if (result.failed.length > 0) {
          setActionError(
            result.updated.length > 0
              ? t('notifications.error.markSome', {
                  updated: result.updated.length,
                  failed: result.failed.length,
                })
              : t('notifications.error.markOne')
          );
          if (reasonRef.current === 'ready')
            void fetchList(filterRef.current, wsIdRef.current, {
              refresh: true,
              quiet: true,
              keepActionError: true,
            });
        }
        return result.updated;
      } catch {
        if (reasonRef.current === 'ready') {
          setActionError(t('notifications.error.markOne'));
          void fetchList(filterRef.current, wsIdRef.current, {
            refresh: true,
            quiet: true,
            keepActionError: true,
          });
        }
        return [];
      } finally {
        if (isBulk) setBulkPending(false);
        setPendingIds((prev) => {
          const next = new Set(prev);
          for (const id of batch) next.delete(id);
          return next;
        });
      }
    },
    [applyReadUpdate, fetchList, t]
  );

  const handleToggleRow = (row: NotificationRow) => {
    const read = row.unread;
    const rawIds = read
      ? row.unreadIds
      : row.lead.id !== null
        ? [row.lead.id]
        : [];
    void runReadBatch(rawIds, read, false);
  };

  const handleToggleSelect = (
    rowKey: string,
    range: boolean,
    orderedLiveKeys: readonly string[]
  ) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (range && lastSelectedKey.current) {
        const start = orderedLiveKeys.indexOf(lastSelectedKey.current);
        const end = orderedLiveKeys.indexOf(rowKey);
        if (start !== -1 && end !== -1) {
          const [from, to] = start < end ? [start, end] : [end, start];
          for (let idx = from; idx <= to; idx += 1) {
            const key = orderedLiveKeys[idx];
            if (key) next.add(key);
          }
          lastSelectedKey.current = rowKey;
          return next;
        }
      }
      if (next.has(rowKey)) next.delete(rowKey);
      else next.add(rowKey);
      lastSelectedKey.current = rowKey;
      return next;
    });
  };

  const handleSelectAll = (orderedLiveKeys: readonly string[]) => {
    setSelected(new Set(orderedLiveKeys));
    lastSelectedKey.current = orderedLiveKeys.at(-1) ?? null;
  };

  const handleBulkRead = async (
    read: boolean,
    rows: readonly NotificationRow[]
  ) => {
    const ids = rows.flatMap((row) =>
      read
        ? row.unreadIds
        : row.lead.id !== null && row.lead.read
          ? [row.lead.id]
          : []
    );
    const updated = new Set(await runReadBatch(ids, read, true));
    // Keep any rows whose ids were not all updated (e.g. > 30 selected) selected.
    setSelected((prev) => {
      const next = new Set(prev);
      for (const row of rows) {
        const rowTargetIds = read
          ? row.unreadIds
          : row.lead.id !== null
            ? [row.lead.id]
            : [];
        if (
          rowTargetIds.length === 0 ||
          rowTargetIds.every((id) => updated.has(id))
        )
          next.delete(row.key);
      }
      if (next.size === 0) lastSelectedKey.current = null;
      return next;
    });
  };

  const handleMarkSectionRead = (rows: readonly NotificationRow[]) => {
    const ids = rows.flatMap((row) => row.unreadIds);
    void runReadBatch(ids, true, true);
  };

  const handleMarkAllRead = async () => {
    if (markAllPending) return;
    const scopeWsId = wsIdRef.current;
    const stateAtStart = stateTurn.current;
    setMarkAllPending(true);
    setActionError(null);
    try {
      await markAllNotificationsRead(scopeWsId);
      if (
        stateAtStart !== stateTurn.current ||
        wsIdRef.current !== scopeWsId ||
        reasonRef.current !== 'ready'
      )
        return;
      clearSelection();
      setAnnouncement(t('notifications.announced.markedAll'));
      setPage((current) => {
        if (!current) return current;
        return current.filter === 'unread'
          ? { ...current, items: [], total: 0, hasMore: false }
          : {
              ...current,
              items: current.items.map((item) => ({ ...item, read: true })),
            };
      });
    } catch {
      if (stateAtStart === stateTurn.current && reasonRef.current === 'ready')
        setActionError(t('notifications.error.markAll'));
    } finally {
      setMarkAllPending(false);
    }
  };

  const handleOpenRow = async (row: NotificationRow) => {
    if (row.lead.id === null || !row.lead.canOpen) return;
    setActionError(null);
    try {
      // Single click = single IPC call; main opens the item and marks it read.
      await openNotification(row.lead.id);
      if (row.unreadIds.length > 0) applyReadUpdate(row.unreadIds, true);
    } catch {
      setActionError(t('notifications.error.open'));
    }
  };

  const handleOpenSettings = () => {
    void openNotificationSettings().catch(() => {});
  };

  const handleOpenWeb = () => {
    void openNotificationsWeb().catch(() => {});
  };

  const handleSignIn = () => {
    void call('apps.signIn', { app: null });
  };

  return (
    <NotificationsScreen
      reason={reason}
      filter={filter}
      groupBy={groupBy}
      wsId={wsId}
      workspaces={workspaces}
      page={page}
      loading={loading}
      refreshing={refreshing}
      loadingMore={loadingMore}
      loadFailed={loadFailed}
      markAllPending={markAllPending}
      bulkPending={bulkPending}
      pendingIds={pendingIds}
      selected={selected}
      shortcutsOpen={shortcutsOpen}
      announcement={announcement}
      notice={notice}
      actionError={actionError}
      onFilter={handleFilter}
      onGroupBy={handleGroupBy}
      onWorkspace={handleWorkspace}
      onRefresh={handleRefresh}
      onLoadMore={handleLoadMore}
      onMarkAllRead={() => void handleMarkAllRead()}
      onMarkSectionRead={handleMarkSectionRead}
      onToggleRow={handleToggleRow}
      onOpenRow={(row) => void handleOpenRow(row)}
      onToggleSelect={handleToggleSelect}
      onSelectAll={handleSelectAll}
      onClearSelection={() => clearSelection(true)}
      onBulkRead={(read, rows) => void handleBulkRead(read, rows)}
      onShortcutsOpen={setShortcutsOpen}
      onOpenSettings={handleOpenSettings}
      onOpenWeb={handleOpenWeb}
      onSignIn={handleSignIn}
    />
  );
}
