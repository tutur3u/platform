'use client';

import {
  Banknote,
  ChevronDown,
  ChevronUp,
  FolderKanban,
  History,
  LayoutDashboard,
  Loader2,
  PencilRuler,
  ReceiptText,
  Wallet,
  X,
} from '@tuturuuu/icons';
import {
  RECENT_SIDEBAR_VISIT_EVENT,
  type RecentSidebarIconKey,
  type RecentSidebarVisitPayload,
} from '@tuturuuu/tasks-ui/tu-do/shared/recent-sidebar-events';
import { Button } from '@tuturuuu/ui/button';
import type { NavLink } from '@tuturuuu/ui/custom/navigation';
import {
  dispatchRequestOpenTask,
  waitForTaskOpenResult,
} from '@tuturuuu/ui/lib/task-open-events';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { cn } from '@tuturuuu/utils/format';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  type MouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
} from 'react';
import type { KnownWorkspaceRouteTitles } from './recent-sidebar-known-routes';
import {
  normalizeRecentSidebarEntries,
  normalizeRecentSidebarHref,
  type RecentSidebarEntry,
  type ResolvedRecentSidebarItem,
  removeRecentSidebarEntry,
  resolveRecentSidebarEntry,
  resolveRecentSidebarItem,
  upsertRecentSidebarEntry,
} from './recent-sidebar-items.utils';

const RECENT_SIDEBAR_ITEMS_EVENT = 'tuturuuu:sidebar-recent-items-updated';
const DEFAULT_VISIBLE_RECENT_SIDEBAR_ITEMS = 1;
// Reserved task-route segments that should never be treated as task IDs when
// parsing recent hrefs. This prevents false-positive task dialog lookups for
// list/filter routes (e.g. /tasks/boards, /tasks/projects) in click handling.
const TASK_LIST_SEGMENT_BLOCKLIST = new Set([
  'boards',
  'projects',
  'templates',
  'drafts',
  'habits',
  'labels',
  'initiatives',
  'logs',
  'notes',
  'estimates',
  'cycles',
]);

interface RecentSidebarItemsProps {
  enabled?: boolean;
  isCollapsed: boolean;
  links: (NavLink | null)[];
  onNavigate: () => void;
  wsId: string;
}

interface RecentSidebarEventDetail {
  storageKey: string;
  sourceId?: string;
}

function getStorageKey(wsId: string): string {
  return `tuturuuu:sidebar-recent-items:${wsId}`;
}

function readEntries(storageKey: string): RecentSidebarEntry[] {
  try {
    const value = window.localStorage.getItem(storageKey);
    if (!value) return [];

    const parsed = JSON.parse(value) as RecentSidebarEntry[];
    return Array.isArray(parsed)
      ? parsed.filter(
          (entry) =>
            entry &&
            typeof entry.href === 'string' &&
            typeof entry.visitedAt === 'string'
        )
      : [];
  } catch {
    return [];
  }
}

function areEntriesEqual(
  currentEntries: RecentSidebarEntry[],
  nextEntries: RecentSidebarEntry[]
): boolean {
  return JSON.stringify(currentEntries) === JSON.stringify(nextEntries);
}

function writeEntries(
  storageKey: string,
  entries: RecentSidebarEntry[],
  options?: {
    broadcast?: boolean;
    sourceId?: string;
  }
) {
  window.localStorage.setItem(storageKey, JSON.stringify(entries));
  if (options?.broadcast === false) return;

  window.dispatchEvent(
    new CustomEvent<RecentSidebarEventDetail>(RECENT_SIDEBAR_ITEMS_EVENT, {
      detail: {
        storageKey,
        sourceId: options?.sourceId,
      },
    })
  );
}

function getIcon(iconKey: RecentSidebarIconKey): ReactNode {
  switch (iconKey) {
    case 'task':
      return <LayoutDashboard className="h-4 w-4" />;
    case 'task-board':
      return <FolderKanban className="h-4 w-4" />;
    case 'whiteboard':
      return <PencilRuler className="h-4 w-4" />;
    case 'wallet':
      return <Wallet className="h-4 w-4" />;
    case 'invoice':
      return <ReceiptText className="h-4 w-4" />;
    case 'transaction':
      return <Banknote className="h-4 w-4" />;
    case 'project':
      return <FolderKanban className="h-4 w-4" />;
    case 'template':
      return <LayoutDashboard className="h-4 w-4" />;
    case 'debt':
      return <Banknote className="h-4 w-4" />;
    default:
      return <History className="h-4 w-4" />;
  }
}

function getTaskIdFromRecentHref(href: string): string | null {
  const [path] = href.split('?');
  if (!path) return null;

  const segments = path.split('/').filter(Boolean);
  const tasksIndex = segments.indexOf('tasks');
  const taskId = tasksIndex >= 0 ? segments[tasksIndex + 1] : null;
  if (!taskId || TASK_LIST_SEGMENT_BLOCKLIST.has(taskId)) return null;

  return decodeURIComponent(taskId);
}

export function RecentSidebarItems({
  enabled = true,
  wsId,
  links,
  isCollapsed,
  onNavigate,
}: RecentSidebarItemsProps) {
  const pathname = usePathname();
  const router = useRouter();
  const t = useTranslations();
  const [entries, setEntries] = useState<RecentSidebarEntry[]>([]);
  const [showAll, setShowAll] = useState(false);
  const [openingHref, setOpeningHref] = useState<string | null>(null);
  const eventSourceId = useId();
  const storageKey = getStorageKey(wsId);

  const debtItemLabel = t('sidebar_recent_items.debt_item');
  const archivedBadgeLabel = t('common.archived');
  const boardBadgeLabel = t('sidebar_recent_items.board_badge');
  const invoiceItemLabel = t('sidebar_recent_items.invoice_item');
  const projectItemLabel = t('sidebar_recent_items.project_item');
  const taskBoardItemLabel = t('sidebar_recent_items.task_board_item');
  const taskItemLabel = t('sidebar_recent_items.task_item');
  const templateItemLabel = t('sidebar_recent_items.template_item');
  const transactionItemLabel = t('sidebar_recent_items.transaction_item');
  const walletItemLabel = t('sidebar_recent_items.wallet_item');
  const whiteboardItemLabel = t('sidebar_recent_items.whiteboard_item');
  const showLessLabel = t('sidebar_recent_items.show_less');
  const routeTitles = useMemo<KnownWorkspaceRouteTitles>(
    () => ({
      boards: t('sidebar_tabs.boards'),
      calendar: t('command_launcher.app_names.calendar'),
      chatReports: t('chat-reports.title'),
      contacts: t('command_launcher.app_names.contacts'),
      debts: t('workspace-finance-tabs.debts'),
      documents: t('command_launcher.app_names.documents'),
      drive: t('command_launcher.app_names.drive'),
      edufest: t('edufest-readiness.nav_title'),
      feedback: t('product-feedback.title'),
      finance: t('command_launcher.app_names.finance'),
      inventory: t('command_launcher.app_names.inventory'),
      invoices: t('workspace-finance-tabs.invoices'),
      linkShortener: t('command_launcher.app_names.shortener'),
      notes: t('sidebar_tabs.notes'),
      office: t('command_launcher.app_categories.office'),
      personalJournal: t('personal_journal.title'),
      projects: t('sidebar_tabs.projects'),
      sheets: t('command_launcher.app_names.sheets'),
      slides: t('command_launcher.app_names.slides'),
      tasks: t('command_launcher.app_names.tasks'),
      templates: t('sidebar_tabs.templates'),
      timeTracker: t('command_launcher.app_names.track'),
      transactions: t('workspace-finance-tabs.transactions'),
      wallets: t('workspace-finance-tabs.wallets'),
      whiteboards: t('sidebar_tabs.whiteboards'),
      wiki: t('command_launcher.app_names.wiki'),
      worlds: t('worlds.editor.title'),
    }),
    [t]
  );

  const loadEntries = useCallback(() => {
    if (!enabled) return;

    const storedEntries = readEntries(storageKey);
    const normalizedEntries = normalizeRecentSidebarEntries(storedEntries, {
      currentPathname: pathname,
      wsId,
    });

    setEntries(normalizedEntries);

    if (!areEntriesEqual(storedEntries, normalizedEntries)) {
      writeEntries(storageKey, normalizedEntries, {
        broadcast: false,
      });
    }
  }, [enabled, pathname, storageKey, wsId]);

  const resolveItem = useCallback(
    (href: string) =>
      resolveRecentSidebarItem(href, links, {
        archivedBadge: archivedBadgeLabel,
        debtItem: debtItemLabel,
        invoiceItem: invoiceItemLabel,
        projectItem: projectItemLabel,
        routeTitles,
        taskBoardItem: taskBoardItemLabel,
        taskItem: taskItemLabel,
        templateItem: templateItemLabel,
        transactionItem: transactionItemLabel,
        walletItem: walletItemLabel,
        whiteboardItem: whiteboardItemLabel,
      }),
    [
      archivedBadgeLabel,
      debtItemLabel,
      invoiceItemLabel,
      links,
      projectItemLabel,
      routeTitles,
      taskBoardItemLabel,
      taskItemLabel,
      templateItemLabel,
      transactionItemLabel,
      walletItemLabel,
      whiteboardItemLabel,
    ]
  );

  useEffect(() => {
    if (!enabled) return;

    loadEntries();
  }, [enabled, loadEntries]);

  useEffect(() => {
    if (!enabled) return;

    const handleStorage = (event: StorageEvent) => {
      if (event.key !== storageKey) return;
      loadEntries();
    };

    const handleRecentItemsUpdate = (event: Event) => {
      const customEvent = event as CustomEvent<RecentSidebarEventDetail>;
      if (
        customEvent.detail?.storageKey !== storageKey ||
        customEvent.detail?.sourceId === eventSourceId
      ) {
        return;
      }

      loadEntries();
    };

    const handleRecentVisit = (event: Event) => {
      const customEvent = event as CustomEvent<RecentSidebarVisitPayload>;
      if (customEvent.detail?.scopeWsId !== wsId || !customEvent.detail?.href) {
        return;
      }

      const currentEntries = readEntries(storageKey);
      const nextEntries = upsertRecentSidebarEntry(currentEntries, {
        href: normalizeRecentSidebarHref(customEvent.detail.href, {
          currentPathname: pathname,
          wsId,
        }),
        snapshot: customEvent.detail.snapshot,
        visitedAt: new Date().toISOString(),
      });

      if (areEntriesEqual(currentEntries, nextEntries)) {
        return;
      }

      setEntries(nextEntries);
      writeEntries(storageKey, nextEntries, {
        sourceId: eventSourceId,
      });
    };

    window.addEventListener('storage', handleStorage);
    window.addEventListener(
      RECENT_SIDEBAR_ITEMS_EVENT,
      handleRecentItemsUpdate as EventListener
    );
    window.addEventListener(
      RECENT_SIDEBAR_VISIT_EVENT,
      handleRecentVisit as EventListener
    );

    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener(
        RECENT_SIDEBAR_ITEMS_EVENT,
        handleRecentItemsUpdate as EventListener
      );
      window.removeEventListener(
        RECENT_SIDEBAR_VISIT_EVENT,
        handleRecentVisit as EventListener
      );
    };
  }, [enabled, eventSourceId, loadEntries, pathname, storageKey, wsId]);

  useEffect(() => {
    if (!enabled) return;

    const resolvedItem = resolveItem(pathname);
    if (!resolvedItem) return;

    const currentEntries = normalizeRecentSidebarEntries(
      readEntries(storageKey),
      {
        currentPathname: pathname,
        wsId,
      }
    );
    const nextEntries = upsertRecentSidebarEntry(
      currentEntries,
      normalizeRecentSidebarHref(resolvedItem.href, {
        currentPathname: pathname,
        wsId,
      }),
      new Date().toISOString()
    );

    if (areEntriesEqual(currentEntries, nextEntries)) return;

    setEntries(nextEntries);
    writeEntries(storageKey, nextEntries, {
      sourceId: eventSourceId,
    });
  }, [enabled, eventSourceId, pathname, resolveItem, storageKey, wsId]);

  const resolvedItems = entries
    .map((entry) =>
      resolveRecentSidebarEntry(entry, links, {
        archivedBadge: archivedBadgeLabel,
        debtItem: debtItemLabel,
        invoiceItem: invoiceItemLabel,
        projectItem: projectItemLabel,
        routeTitles,
        taskBoardItem: taskBoardItemLabel,
        taskItem: taskItemLabel,
        templateItem: templateItemLabel,
        transactionItem: transactionItemLabel,
        walletItem: walletItemLabel,
        whiteboardItem: whiteboardItemLabel,
      })
    )
    .filter((item) => item?.href !== pathname)
    .filter((item): item is NonNullable<typeof item> => Boolean(item))
    .map((item) => ({
      ...item,
      badges:
        item.badges.length === 0 && item.iconKey === 'task-board'
          ? [{ label: boardBadgeLabel, tone: 'default' as const }]
          : item.badges,
    }));
  const shownItems = DEFAULT_VISIBLE_RECENT_SIDEBAR_ITEMS;

  const hasOverflow = resolvedItems.length > shownItems;
  const expandedCount = Math.min(resolvedItems.length, 10);
  const visibleItems = showAll
    ? resolvedItems.slice(0, 10)
    : resolvedItems.slice(0, shownItems);
  const hiddenCount = Math.max(expandedCount - shownItems, 0);

  useEffect(() => {
    if (!hasOverflow && showAll) {
      setShowAll(false);
    }
  }, [hasOverflow, showAll]);

  if (!enabled || resolvedItems.length === 0) return null;

  const clearAll = () => {
    setShowAll(false);
    setEntries([]);
    if (readEntries(storageKey).length === 0) return;

    writeEntries(storageKey, [], {
      sourceId: eventSourceId,
    });
  };

  const removeItem = (href: string) => {
    const currentEntries = readEntries(storageKey);
    const nextEntries = removeRecentSidebarEntry(currentEntries, href);
    if (areEntriesEqual(currentEntries, nextEntries)) return;

    setEntries(nextEntries);
    writeEntries(storageKey, nextEntries, {
      sourceId: eventSourceId,
    });
  };

  const handleRecentItemClick = async (
    event: MouseEvent<HTMLAnchorElement>,
    item: ResolvedRecentSidebarItem
  ) => {
    const taskId =
      item.iconKey === 'task' ? getTaskIdFromRecentHref(item.href) : null;
    if (!taskId) {
      onNavigate();
      return;
    }

    event.preventDefault();
    if (openingHref) return;

    setOpeningHref(item.href);
    try {
      const { handled, requestId } = dispatchRequestOpenTask({
        taskId,
        wsId,
      });

      const opened = handled
        ? await waitForTaskOpenResult(requestId, 6000)
        : false;
      if (opened) {
        onNavigate();
        return;
      }

      router.push(item.href);
      onNavigate();
    } finally {
      setOpeningHref(null);
    }
  };

  if (isCollapsed) {
    if (!resolvedItems.length) return null;
    return (
      <div className="px-2 pt-1 pb-2">
        <div className="flex flex-col items-center gap-1 border-border/50 border-t pt-2">
          {resolvedItems.slice(0, shownItems).map((item) => (
            <Tooltip key={item.href} delayDuration={0}>
              <TooltipTrigger asChild>
                <Link
                  href={item.href}
                  onClick={(event) => void handleRecentItemClick(event, item)}
                  className={cn(
                    'flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-accent hover:text-accent-foreground'
                  )}
                >
                  {openingHref === item.href ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    getIcon(item.iconKey)
                  )}
                </Link>
              </TooltipTrigger>
              <TooltipContent side="right">
                <div className="space-y-1">
                  <p className="font-medium">{item.title}</p>
                  {item.badges.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {item.badges.map((badge) => (
                        <span
                          key={`${item.href}-${badge.label}`}
                          className={cn(
                            'rounded-full border px-1.5 py-0.5 font-medium text-[10px]',
                            badge.tone === 'feature' &&
                              'border-foreground/10 bg-foreground/10 text-foreground',
                            badge.tone === 'warning' &&
                              'border-dynamic-yellow/30 bg-dynamic-yellow/10 text-dynamic-yellow',
                            badge.tone === 'default' &&
                              'border-border bg-background text-muted-foreground'
                          )}
                        >
                          {badge.label}
                        </span>
                      ))}
                    </div>
                  ) : item.subtitle ? (
                    <p className="text-muted-foreground text-xs">
                      {item.subtitle}
                    </p>
                  ) : null}
                </div>
              </TooltipContent>
            </Tooltip>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="px-2 pt-1 pb-2">
      <section className="border-border/50 border-t pt-2">
        <div className="mb-1.5 flex items-center gap-2 px-2">
          <History className="h-3.5 w-3.5 text-muted-foreground" />
          <p className="line-clamp-1 min-w-0 flex-1 font-semibold text-[10px] text-muted-foreground uppercase tracking-[0.16em]">
            {t('sidebar_recent_items.title')}
          </p>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-muted-foreground text-xs hover:text-foreground"
            onClick={clearAll}
          >
            {t('common.clear_all')}
          </Button>
        </div>

        <div className="space-y-0.5">
          {visibleItems.map((item) => (
            <div key={item.href} className="group/item relative">
              <Link
                href={item.href}
                onClick={(event) => void handleRecentItemClick(event, item)}
                className="flex min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 pr-2 transition hover:bg-accent/70"
              >
                <div className="flex h-6 w-6 flex-none items-center justify-center rounded-md bg-foreground/5 text-muted-foreground">
                  {openingHref === item.href ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    getIcon(item.iconKey)
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="line-clamp-1 font-medium text-[13px] leading-4">
                    {item.title}
                  </p>
                  {item.badges.length > 0 ? (
                    <div className="flex flex-wrap gap-1 pr-7">
                      {item.badges.map((badge) => (
                        <span
                          key={`${item.href}-${badge.label}`}
                          className={cn(
                            'rounded-full border px-1.5 py-0.5 font-medium text-[10px] leading-none',
                            badge.tone === 'feature' &&
                              'border-foreground/10 bg-foreground/10 text-foreground',
                            badge.tone === 'warning' &&
                              'border-dynamic-yellow/30 bg-dynamic-yellow/10 text-dynamic-yellow',
                            badge.tone === 'default' &&
                              'border-border/70 bg-background/80 text-muted-foreground'
                          )}
                        >
                          {badge.label}
                        </span>
                      ))}
                    </div>
                  ) : item.subtitle ? (
                    <p className="line-clamp-1 text-[11px] text-muted-foreground">
                      {item.subtitle}
                    </p>
                  ) : null}
                </div>
              </Link>

              <Button
                variant="ghost"
                size="icon"
                className="absolute top-1/2 right-1 h-7 w-7 -translate-y-1/2 bg-background/90 text-muted-foreground opacity-0 shadow-sm transition hover:text-foreground focus-visible:opacity-100 group-hover/item:opacity-100"
                onClick={(event: MouseEvent<HTMLButtonElement>) => {
                  event.preventDefault();
                  event.stopPropagation();
                  removeItem(item.href);
                }}
              >
                <X className="h-3.5 w-3.5" />
                <span className="sr-only">{t('common.remove')}</span>
              </Button>
            </div>
          ))}

          {hasOverflow && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 w-full justify-start gap-1.5 px-2 text-muted-foreground text-xs hover:text-foreground"
              onClick={() => setShowAll((value) => !value)}
            >
              {showAll ? (
                <>
                  <ChevronUp className="h-3.5 w-3.5" />
                  {showLessLabel}
                </>
              ) : (
                <>
                  <ChevronDown className="h-3.5 w-3.5" />
                  {t('sidebar_recent_items.show_more', { count: hiddenCount })}
                </>
              )}
            </Button>
          )}
        </div>
      </section>
    </div>
  );
}
