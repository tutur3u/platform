import {
  Check,
  CheckCheck,
  CircleAlert,
  CircleDot,
  ExternalLink,
  Inbox,
  RefreshCw,
  Settings,
  X,
} from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { Page, PageTitle } from '../../components/page';
import { useI18n } from '../../i18n';
import {
  APP_LABEL,
  AppGlyph,
  REASON_LABEL,
  ReasonGlyph,
  SECTION_LABEL,
} from './labels';
import {
  fallbackTitleKey,
  formatAsOfTime,
  formatNotificationTime,
} from './sections';
import {
  NotificationShortcutHints,
  NotificationShortcutsDialog,
} from './shortcuts';
import { useNotificationList } from './use-notification-list';
import { type NotificationsScreenProps, useNotifications } from './use-notifications';

export type { NotificationsScreenProps };

export function NotificationsView() {
  const props = useNotifications();
  return <NotificationsScreen {...props} />;
}

export function NotificationsScreen(props: NotificationsScreenProps) {
  const {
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
  } = props;
  const { t, language } = useI18n();
  const canRead = reason === 'ready';
  const {
    activeWorkspace,
    currentActiveKey,
    handleListKeyDown,
    hasLiveUnread,
    listRef,
    orderedLiveKeys,
    sections,
    setActiveKey,
    visibleSelectedRows,
  } = useNotificationList(props);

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
