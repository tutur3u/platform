import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { groupNotificationsByApp, groupNotificationsByTime } from './sections';
import type { NotificationsScreenProps } from './use-notifications';

const ROW_SELECTOR = '[data-notification-row]';
const INTERACTIVE_TARGET =
  'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="listbox"], [role="menu"]';

export function useNotificationList({
  wsId,
  workspaces,
  page,
  groupBy,
  now,
  selected,
  shortcutsOpen,
  onOpenRow,
  onToggleSelect,
  onShortcutsOpen,
  onClearSelection,
}: NotificationsScreenProps) {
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

  return {
    activeWorkspace,
    currentActiveKey,
    handleListKeyDown,
    hasLiveUnread,
    listRef,
    orderedLiveKeys,
    sections,
    setActiveKey,
    visibleSelectedRows,
  };
}
