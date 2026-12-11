'use client';

import {
  Archive,
  ArrowLeft,
  Copy,
  ExternalLink,
  ListTodo,
  Maximize2,
  MoreVertical,
  Share2,
  Trash,
  X,
} from '@tuturuuu/icons';
import { useOptionalTaskDialogContext } from '@tuturuuu/tasks-ui/tu-do/providers/task-dialog-provider';
import { useTasksHref } from '@tuturuuu/tasks-ui/tu-do/tasks-route-context';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { toast } from '@tuturuuu/ui/sonner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  isOnTaskFullPage,
  requestOpenTaskFullPage,
} from '../task-full-page-events';
import { useTaskNavigationShell } from '../task-navigation-shell';
import { buildWorkspaceTaskUrl, getTaskLinkPathname } from '../task-url';
import { withDocumentAppBase } from '../tasks-paths';

interface TaskDialogActionsProps {
  // Mode
  isCreateMode: boolean;
  hasDraft: boolean;

  // Task info (only in edit mode)
  taskId?: string;
  wsId: string;
  boardId: string;
  isPersonalWorkspace?: boolean;
  pathname?: string | null;

  // Navigate back info (for create mode with pending relationship)
  navigateBackTaskName?: string | null;

  // Callbacks
  onClose: () => void;
  onShowDeleteDialog: () => void;
  onClearDraft: () => void;
  onNavigateBack?: () => void;
  onArchiveTask?: () => void;
  archiveTaskDisabled?: boolean;
  onOpenShareDialog?: () => void;
  disabled?: boolean;
  controlsDisabled?: boolean;
  moreMenuOpen?: boolean;
  onMoreMenuOpenChange?: (open: boolean) => void;
}

export function TaskDialogActions({
  isCreateMode,
  hasDraft,
  taskId,
  wsId,
  boardId,
  isPersonalWorkspace = false,
  pathname,
  navigateBackTaskName,
  onClose,
  onShowDeleteDialog,
  onClearDraft,
  onNavigateBack,
  onArchiveTask,
  archiveTaskDisabled = false,
  onOpenShareDialog,
  disabled = false,
  controlsDisabled = false,
  moreMenuOpen,
  onMoreMenuOpenChange,
}: TaskDialogActionsProps) {
  const t = useTranslations();
  const tasksHref = useTasksHref();
  const shell = useTaskNavigationShell();
  const requestGuardedClose =
    useOptionalTaskDialogContext()?.requestGuardedClose;
  const [uncontrolledMoreMenuOpen, setUncontrolledMoreMenuOpen] =
    useState(false);
  const isMoreMenuOpen = moreMenuOpen ?? uncontrolledMoreMenuOpen;
  const setIsMoreMenuOpen = onMoreMenuOpenChange ?? setUncontrolledMoreMenuOpen;

  // Determine if we should show the back button (create mode with a pending relationship)
  const showBackButton = isCreateMode && onNavigateBack && navigateBackTaskName;

  return (
    <>
      {/* Share button - only in edit mode */}
      {!isCreateMode && taskId && onOpenShareDialog && !controlsDisabled && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-muted-foreground hover:text-foreground"
              onClick={onOpenShareDialog}
              title={t('common.task_sharing.share_task')}
            >
              <Share2 className="h-4 w-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            {t('common.task_sharing.share_task')}
          </TooltipContent>
        </Tooltip>
      )}

      {/* More options menu - only in edit mode */}
      {!isCreateMode && taskId && !disabled && !controlsDisabled && (
        <DropdownMenu open={isMoreMenuOpen} onOpenChange={setIsMoreMenuOpen}>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-muted-foreground hover:text-foreground"
              title={t('common.more_options')}
            >
              <MoreVertical className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              onClick={async () => {
                const boardUrl = `/${wsId}${tasksHref(`/boards/${boardId}`)}`;
                if (shell) {
                  setIsMoreMenuOpen(false);
                  // A document load: the task saves and closes first.
                  if (requestGuardedClose && !(await requestGuardedClose()))
                    return;
                  window.location.href = withDocumentAppBase(boardUrl);
                  return;
                }
                window.location.href = withDocumentAppBase(boardUrl);
                setIsMoreMenuOpen(false);
              }}
            >
              <ListTodo className="mr-2 h-4 w-4" />
              {t('ws-task-boards.actions.view_board')}
            </DropdownMenuItem>
            {!(shell && isOnTaskFullPage()) && (
              <DropdownMenuItem
                onClick={() => {
                  setIsMoreMenuOpen(false);
                  requestOpenTaskFullPage(taskId);
                }}
              >
                <Maximize2 className="mr-2 h-4 w-4" />
                {t('ws-task-boards.actions.open_full_page')}
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => {
                navigator.clipboard.writeText(taskId);
                toast.success(t('ws-task-boards.messages.task_id_copied'));
                setIsMoreMenuOpen(false);
              }}
            >
              <Copy className="mr-2 h-4 w-4" />
              {t('common.copy_id')}
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => {
                const url = buildWorkspaceTaskUrl({
                  boardId,
                  currentPathname: getTaskLinkPathname({
                    browserPathname: window.location.pathname,
                    routerPathname: pathname,
                    workspaceId: wsId,
                    isPersonalWorkspace,
                  }),
                  origin: window.location.origin,
                  taskId,
                  workspaceId: wsId,
                  isPersonalWorkspace,
                });
                navigator.clipboard.writeText(url);
                toast.success(t('ws-task-boards.messages.task_link_copied'));
                setIsMoreMenuOpen(false);
              }}
            >
              <ExternalLink className="mr-2 h-4 w-4" />
              {t('common.copy_link')}
            </DropdownMenuItem>
            {onArchiveTask && (
              <DropdownMenuItem
                disabled={archiveTaskDisabled}
                onClick={() => {
                  onArchiveTask();
                  setIsMoreMenuOpen(false);
                }}
              >
                <Archive className="mr-2 h-4 w-4" />
                {t('common.archive')}
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => {
                onShowDeleteDialog();
                setIsMoreMenuOpen(false);
              }}
              className="text-dynamic-red focus:text-dynamic-red"
            >
              <Trash className="mr-2 h-4 w-4" />
              {t('common.delete')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      {/* Back to related task button - only in create mode with pending relationship */}
      {showBackButton && !controlsDisabled && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-muted-foreground hover:text-foreground"
              onClick={onNavigateBack}
              title={t('common.back_to', { name: navigateBackTaskName })}
            >
              <ArrowLeft className="h-4 w-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            {t('common.back_to', { name: navigateBackTaskName })}
          </TooltipContent>
        </Tooltip>
      )}

      {/* Close button */}
      {!disabled && (
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 text-muted-foreground hover:text-foreground"
          onClick={onClose}
          title={t('common.close')}
        >
          <X className="h-4 w-4" />
        </Button>
      )}

      {/* Discard draft button - only in create mode with draft */}
      {isCreateMode && hasDraft && (
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 text-muted-foreground hover:text-dynamic-red"
          onClick={onClearDraft}
          title={t('common.discard_draft')}
        >
          <Trash className="h-4 w-4" />
        </Button>
      )}
    </>
  );
}
