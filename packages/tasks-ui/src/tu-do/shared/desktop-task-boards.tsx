'use client';

import { useQuery } from '@tanstack/react-query';
import { LayoutGrid, Plus } from '@tuturuuu/icons';
import {
  type AccessibleWorkspaceTaskBoard,
  listCurrentUserTaskBoards,
} from '@tuturuuu/internal-api/tasks';
import { Button } from '@tuturuuu/ui/button';
import {
  getIconComponentByKey,
  type PlatformIconKey,
} from '@tuturuuu/ui/custom/icon-picker';
import {
  SidebarNavigationItemContent,
  satelliteNavigationItemClass,
} from '@tuturuuu/ui/custom/satellite-navigation';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type MouseEvent, type ReactNode, useId } from 'react';
import { CreateBoardAnywhereDialog } from '../boards/create-board-anywhere-dialog';
import { useTasksHref } from '../tasks-route-context';
import { useChooseTaskBoard } from './use-choose-task-board';

interface DesktopTaskBoardsProps {
  onNavigate?: () => void;
  workspaceSlug: string;
  wsId: string;
}

/** A click that opens a new window or tab leaves this one where it is. */
function opensElsewhere(event: MouseEvent) {
  return (
    event.button !== 0 ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  );
}

/**
 * The boards of this workspace that are in use, by name. Archived boards and
 * those of other workspaces stay in the board switcher.
 */
export function DesktopTaskBoards({
  onNavigate,
  workspaceSlug,
  wsId,
}: DesktopTaskBoardsProps) {
  const t = useTranslations();
  const headingId = useId();
  const tasksHref = useTasksHref();
  const chooseBoard = useChooseTaskBoard(wsId);
  const openBoardId = usePathname()?.match(/\/boards\/([^/]+)/)?.[1];

  const query = useQuery({
    // Shared with the board switcher, which creates boards too.
    queryKey: ['accessible-task-boards'],
    queryFn: async () =>
      ((await listCurrentUserTaskBoards()).boards ??
        []) as AccessibleWorkspaceTaskBoard[],
    // The list is always on screen, and colleagues add and rename boards too.
    refetchOnWindowFocus: true,
    staleTime: 60_000,
  });
  const boards = (query.data ?? [])
    .filter(
      (board) => board.ws_id === wsId && !board.archived_at && !board.deleted_at
    )
    .map((board) => ({
      icon: board.icon,
      id: board.id,
      name:
        board.name?.toLowerCase() === 'tasks'
          ? t('common.tasks')
          : board.name || t('common.untitled'),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const boardsHref = `/${workspaceSlug}${tasksHref('/boards')}`;
  const row = (
    href: string,
    icon: ReactNode,
    title: string,
    boardId?: string
  ) => {
    const isActive = boardId !== undefined && boardId === openBoardId;
    return (
      <li key={href}>
        <Link
          aria-current={isActive ? 'page' : undefined}
          className={satelliteNavigationItemClass({
            isActive,
            isCollapsed: false,
          })}
          href={href}
          onClick={(event) => {
            if (opensElsewhere(event)) return;
            if (boardId && !isActive) chooseBoard(boardId, wsId);
            onNavigate?.();
          }}
          prefetch={false}
          title={title}
        >
          <SidebarNavigationItemContent
            icon={icon}
            isActive={isActive}
            isCollapsed={false}
            title={title}
          />
        </Link>
      </li>
    );
  };

  return (
    <nav aria-labelledby={headingId} className="px-2 pb-2">
      <div className="flex items-center justify-between pr-1 pl-4">
        <h2
          className="truncate font-semibold text-muted-foreground text-xs"
          id={headingId}
        >
          {t('sidebar_tabs.boards')}
        </h2>
        <CreateBoardAnywhereDialog currentWorkspaceId={wsId}>
          <Button
            aria-label={t('ws-task-boards.create_anywhere.action')}
            size="compact"
            title={t('ws-task-boards.create_anywhere.action')}
            type="button"
            variant="ghost"
          >
            <Plus />
          </Button>
        </CreateBoardAnywhereDialog>
      </div>
      <ul className="grid grid-cols-1 gap-y-0.5">
        {boards.map(({ icon, id, name }) => {
          const Icon =
            getIconComponentByKey(icon as PlatformIconKey | null) ?? LayoutGrid;
          return row(
            `${boardsHref}/${id}`,
            <Icon className="h-4 w-4" />,
            name,
            id
          );
        })}
        {/* No boards, or no answer: the page says which and what to do. */}
        {boards.length === 0 &&
          !query.isPending &&
          row(
            boardsHref,
            <LayoutGrid className="h-4 w-4" />,
            t('sidebar_tabs.all_boards')
          )}
      </ul>
    </nav>
  );
}
