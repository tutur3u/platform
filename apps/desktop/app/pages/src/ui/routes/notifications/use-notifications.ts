import { useCallback, useEffect, useRef, useState } from 'react';
import {
  NOTIFICATION_MAX_BATCH,
  NOTIFICATION_PAGE_SIZE,
  type NotificationFilter,
  type NotificationsPage,
  type NotificationsReason,
  type NotificationWorkspace,
} from '../../../../../src/shared/notifications/calls';
import { useI18n } from '../../i18n';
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
import type { NotificationGroupBy, NotificationRow } from './sections';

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

export function useNotifications(): NotificationsScreenProps {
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
  const roundRef = useRef<number | undefined>(undefined);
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
        /** Only then may it renew a sign-in that was refused. */
        byClick?: boolean;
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
          byClick: options.byClick ?? false,
        });
        if (turn !== listTurn.current || stateAtStart !== stateTurn.current)
          return;
        if (next === null) {
          // What is on the page stays. Without a list, the button asks again.
          if (!pageRef.current) setLoadFailed(true);
          return;
        }
        // If "Load more" returned a disjoint slice after cache wipe, reload from start.
        if (offset > 0 && next.items.length < prevLength) {
          void fetchList(nextFilter, nextWsId, {
            offset: 0,
            refresh: true,
            quiet: true,
            byClick: options.byClick,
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

  const syncState = useCallback(async (byClick = false) => {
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
      const isSameRound =
        next.round !== undefined && next.round === roundRef.current;
      roundRef.current = next.round;
      // Whoever reads further down stays there: only something new has come.
      if (
        isSameRound &&
        reasonRef.current === 'ready' &&
        (pageRef.current?.items.length ?? 0) > NOTIFICATION_PAGE_SIZE
      )
        return setWorkspaces(next.workspaces);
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
        void fetchList('unread', null, {
          refresh: true,
          quiet: true,
          byClick,
        });
      } else {
        const shown = pageRef.current;
        const stays =
          isSameRound &&
          reasonRef.current === 'ready' &&
          shown?.filter === currentFilter &&
          shown.wsId === validWsId;
        if (!stays) setPage(null);
        void fetchList(currentFilter, validWsId, {
          refresh: true,
          quiet: stays,
          byClick,
        });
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
    void fetchList(next, wsId, { refresh: true, byClick: true });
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
    void fetchList(filter, nextWsId, { refresh: true, byClick: true });
  };

  const handleRefresh = () => {
    if (reasonRef.current !== 'ready') {
      setLoading(true);
      void syncState(true);
      return;
    }
    void fetchList(filter, wsId, {
      refresh: true,
      quiet: page !== null,
      byClick: true,
    });
  };

  const handleLoadMore = () => {
    if (!page || loadingMore) return;
    void fetchList(filter, wsId, {
      offset: page.items.length,
      refresh: true,
      byClick: true,
    });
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

  return {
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
    onFilter: handleFilter,
    onGroupBy: handleGroupBy,
    onWorkspace: handleWorkspace,
    onRefresh: handleRefresh,
    onLoadMore: handleLoadMore,
    onMarkAllRead: () => void handleMarkAllRead(),
    onMarkSectionRead: handleMarkSectionRead,
    onToggleRow: handleToggleRow,
    onOpenRow: (row) => void handleOpenRow(row),
    onToggleSelect: handleToggleSelect,
    onSelectAll: handleSelectAll,
    onClearSelection: () => clearSelection(true),
    onBulkRead: (read, rows) => void handleBulkRead(read, rows),
    onShortcutsOpen: setShortcutsOpen,
    onOpenSettings: handleOpenSettings,
    onOpenWeb: handleOpenWeb,
    onSignIn: handleSignIn,
  };
}
