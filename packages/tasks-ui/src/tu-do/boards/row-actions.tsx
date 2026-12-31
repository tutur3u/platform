'use client';

import {
  Archive,
  Bookmark,
  Copy,
  Edit,
  Ellipsis,
  Eye,
  RotateCcw,
  Share2,
  Trash2,
} from '@tuturuuu/icons';
import type { WorkspaceTaskBoard } from '@tuturuuu/types';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import ModifiableDialogTrigger from '@tuturuuu/ui/custom/modifiable-dialog-trigger';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { useBoardActions } from '@tuturuuu/ui/hooks/use-board-actions';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { SaveAsTemplateDialog } from '../templates/save-as-template-dialog';
import { BoardShareDialog } from './board-share-dialog';
import { TaskBoardForm } from './form';

interface BoardActionsProps {
  board: Pick<WorkspaceTaskBoard, 'id' | 'name' | 'ws_id'> &
    Partial<WorkspaceTaskBoard> & {
      can_delete_permanently?: boolean;
      can_manage_lifecycle?: boolean;
    };
  canManageBoards?: boolean;
  display?: 'menu' | 'settings';
  onBoardUnavailable?: () => void;
  wsId?: string;
}

export function BoardActions({
  board,
  canManageBoards = true,
  display = 'menu',
  onBoardUnavailable,
  wsId,
}: BoardActionsProps) {
  const t = useTranslations();
  const data = board;
  const {
    softDeleteBoard,
    permanentDeleteBoard,
    restoreBoard,
    archiveBoard,
    unarchiveBoard,
    duplicateBoard,
    isArchiving,
    isDeleting,
    isPermanentlyDeleting,
    isRestoring,
    isUnarchiving,
  } = useBoardActions(wsId || data.ws_id);
  const isPending =
    isArchiving ||
    isDeleting ||
    isPermanentlyDeleting ||
    isRestoring ||
    isUnarchiving;

  const [showEditDialog, setShowEditDialog] = useState(false);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [showPermanentDeleteDialog, setShowPermanentDeleteDialog] =
    useState(false);
  const [showRestoreDialog, setShowRestoreDialog] = useState(false);
  const [showArchiveDialog, setShowArchiveDialog] = useState(false);
  const [showUnarchiveDialog, setShowUnarchiveDialog] = useState(false);
  const [showShareDialog, setShowShareDialog] = useState(false);
  const [showSaveAsTemplateDialog, setShowSaveAsTemplateDialog] =
    useState(false);

  // No need for onSuccess callback - mutations handle invalidation
  // React Query will automatically refetch and update the UI

  if (!data.id || !data.ws_id) return null;
  if (!canManageBoards) return null;

  const canManageLifecycle = data.can_manage_lifecycle !== false;
  // The settings buttons, and the menu of an archived or trashed board, hold
  // lifecycle actions only.
  const showActions =
    canManageLifecycle ||
    (display === 'menu' && !data.deleted_at && !data.archived_at);

  return (
    <>
      <div className="flex items-center justify-end gap-2">
        {data.href && (
          <Link href={data.href} onClick={(e) => e.stopPropagation()}>
            <Button>
              <Eye className="h-5 w-5" />
              {t('common.view')}
            </Button>
          </Link>
        )}

        {!showActions ? null : display === 'settings' ? (
          <div className="grid w-full gap-3 sm:grid-cols-2">
            {data.deleted_at ? (
              <>
                <Button
                  className="justify-start gap-2"
                  disabled={isPending}
                  onClick={() => setShowRestoreDialog(true)}
                  type="button"
                  variant="outline"
                >
                  <RotateCcw className="h-4 w-4" />
                  {t('ws-task-boards.row_actions.restore')}
                </Button>
                {data.can_delete_permanently && (
                  <Button
                    className="justify-start gap-2 text-dynamic-red hover:text-dynamic-red"
                    disabled={isPending}
                    onClick={() => setShowPermanentDeleteDialog(true)}
                    type="button"
                    variant="outline"
                  >
                    <Trash2 className="h-4 w-4" />
                    {t('ws-task-boards.row_actions.delete_forever')}
                  </Button>
                )}
              </>
            ) : (
              <>
                <Button
                  className="justify-start gap-2"
                  disabled={isPending}
                  onClick={() =>
                    data.archived_at
                      ? setShowUnarchiveDialog(true)
                      : setShowArchiveDialog(true)
                  }
                  type="button"
                  variant="outline"
                >
                  {data.archived_at ? (
                    <RotateCcw className="h-4 w-4" />
                  ) : (
                    <Archive className="h-4 w-4" />
                  )}
                  {data.archived_at
                    ? t('ws-task-boards.row_actions.unarchive')
                    : t('ws-task-boards.row_actions.archive')}
                </Button>
                <Button
                  className="justify-start gap-2 text-dynamic-red hover:text-dynamic-red"
                  disabled={isPending}
                  onClick={() => setShowDeleteDialog(true)}
                  type="button"
                  variant="outline"
                >
                  <Trash2 className="h-4 w-4" />
                  {t('common.delete')}
                </Button>
              </>
            )}
          </div>
        ) : (
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                className="flex h-8 w-8 p-0 data-[state=open]:bg-muted"
                aria-label={t('common.actions')}
                disabled={isPending}
                onClick={(e) => e.stopPropagation()}
              >
                <Ellipsis className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              {data.deleted_at ? (
                // Deleted board options
                <>
                  <DropdownMenuItem
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowRestoreDialog(true);
                    }}
                  >
                    <RotateCcw className="mr-2 h-4 w-4" />
                    {t('ws-task-boards.row_actions.restore')}
                  </DropdownMenuItem>
                  {data.can_delete_permanently && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowPermanentDeleteDialog(true);
                        }}
                        className="text-dynamic-red focus:text-dynamic-red"
                      >
                        <Trash2 className="mr-2 h-4 w-4" />
                        {t('ws-task-boards.row_actions.delete_forever')}
                      </DropdownMenuItem>
                    </>
                  )}
                </>
              ) : data.archived_at ? (
                // Archived board options
                <>
                  <DropdownMenuItem
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowUnarchiveDialog(true);
                    }}
                  >
                    <RotateCcw className="mr-2 h-4 w-4" />
                    {t('ws-task-boards.row_actions.unarchive')}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowDeleteDialog(true);
                    }}
                  >
                    <Trash2 className="mr-2 h-4 w-4" />
                    {t('common.delete')}
                  </DropdownMenuItem>
                </>
              ) : (
                // Active board options
                <>
                  <DropdownMenuItem
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowShareDialog(true);
                    }}
                  >
                    <Share2 className="mr-2 h-4 w-4" />
                    {t('ws-task-boards.share.action')}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowEditDialog(true);
                    }}
                  >
                    <Edit className="mr-2 h-4 w-4" />
                    {t('common.edit')}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={(e) => {
                      e.stopPropagation();
                      duplicateBoard(data.id);
                    }}
                  >
                    <Copy className="mr-2 h-4 w-4" />
                    {t('ws-task-boards.row_actions.duplicate')}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowSaveAsTemplateDialog(true);
                    }}
                  >
                    <Bookmark className="mr-2 h-4 w-4" />
                    {t('ws-task-boards.row_actions.save_as_template')}
                  </DropdownMenuItem>
                  {canManageLifecycle && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowArchiveDialog(true);
                        }}
                      >
                        <Archive className="mr-2 h-4 w-4" />
                        {t('ws-task-boards.row_actions.archive')}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowDeleteDialog(true);
                        }}
                      >
                        <Trash2 className="mr-2 h-4 w-4" />
                        {t('common.delete')}
                      </DropdownMenuItem>
                    </>
                  )}
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        <ModifiableDialogTrigger
          data={data}
          open={showEditDialog}
          setOpen={setShowEditDialog}
          form={<TaskBoardForm wsId={data.ws_id} data={data} />}
        />

        <SaveAsTemplateDialog
          board={data}
          open={showSaveAsTemplateDialog}
          onOpenChange={setShowSaveAsTemplateDialog}
        />
        <BoardShareDialog
          board={data}
          open={showShareDialog}
          onOpenChange={setShowShareDialog}
          wsId={wsId || data.ws_id}
        />
      </div>

      <AlertDialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('ws-task-boards.row_actions.dialog.delete_title')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {(() => {
                const name = data.name ?? '';
                const truncated = name.length > 20;
                const display = truncated ? `${name.slice(0, 20)}…` : name;
                return t(
                  'ws-task-boards.row_actions.dialog.delete_description',
                  {
                    name: display,
                  }
                );
              })()}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              disabled={isDeleting}
              onClick={(event) => {
                event.preventDefault();
                softDeleteBoard(data.id, {
                  onSuccess: () => {
                    setShowDeleteDialog(false);
                    onBoardUnavailable?.();
                  },
                });
              }}
              className="bg-dynamic-red text-white hover:bg-dynamic-red/90"
            >
              {isDeleting
                ? t('ws-task-boards.row_actions.dialog.delete_button_moving')
                : t('ws-task-boards.row_actions.dialog.delete_button')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={showRestoreDialog} onOpenChange={setShowRestoreDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('ws-task-boards.row_actions.dialog.restore_title')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {(() => {
                const name = data.name ?? '';
                const truncated = name.length > 20;
                const display = truncated ? `${name.slice(0, 20)}…` : name;
                return t(
                  'ws-task-boards.row_actions.dialog.restore_description',
                  { name: display }
                );
              })()}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              disabled={isRestoring}
              onClick={(event) => {
                event.preventDefault();
                restoreBoard(data.id, {
                  onSuccess: () => setShowRestoreDialog(false),
                });
              }}
              className="bg-primary text-primary-foreground hover:bg-primary/90"
            >
              {isRestoring
                ? t(
                    'ws-task-boards.row_actions.dialog.restore_button_restoring'
                  )
                : t('ws-task-boards.row_actions.dialog.restore_button')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={showPermanentDeleteDialog}
        onOpenChange={setShowPermanentDeleteDialog}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('ws-task-boards.row_actions.dialog.delete_perm_title')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {(() => {
                const name = data.name ?? '';
                const truncated = name.length > 20;
                const display = truncated ? `${name.slice(0, 20)}…` : name;
                return t(
                  'ws-task-boards.row_actions.dialog.delete_perm_description',
                  { name: display }
                );
              })()}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              disabled={isPermanentlyDeleting}
              onClick={(event) => {
                event.preventDefault();
                permanentDeleteBoard(data.id, {
                  onSuccess: () => setShowPermanentDeleteDialog(false),
                });
              }}
              className="bg-dynamic-red text-white hover:bg-dynamic-red/90"
            >
              {isPermanentlyDeleting
                ? t(
                    'ws-task-boards.row_actions.dialog.delete_perm_button_deleting'
                  )
                : t('ws-task-boards.row_actions.dialog.delete_perm_button')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={showArchiveDialog} onOpenChange={setShowArchiveDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('ws-task-boards.row_actions.dialog.archive_title')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {(() => {
                const name = data.name ?? '';
                const truncated = name.length > 20;
                const display = truncated ? `${name.slice(0, 20)}…` : name;
                return t(
                  'ws-task-boards.row_actions.dialog.archive_description',
                  { name: display }
                );
              })()}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              disabled={isArchiving}
              onClick={(event) => {
                event.preventDefault();
                archiveBoard(data.id, {
                  onSuccess: () => {
                    setShowArchiveDialog(false);
                    onBoardUnavailable?.();
                  },
                });
              }}
              className="bg-primary text-primary-foreground hover:bg-primary/90"
            >
              {isArchiving
                ? t(
                    'ws-task-boards.row_actions.dialog.archive_button_archiving'
                  )
                : t('ws-task-boards.row_actions.dialog.archive_button')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={showUnarchiveDialog}
        onOpenChange={setShowUnarchiveDialog}
      >
        <AlertDialogContent onClick={(e) => e.stopPropagation()}>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('ws-task-boards.row_actions.dialog.unarchive_title')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {(() => {
                const name = data.name ?? '';
                const truncated = name.length > 20;
                const display = truncated ? `${name.slice(0, 20)}…` : name;
                return t(
                  'ws-task-boards.row_actions.dialog.unarchive_description',
                  { name: display }
                );
              })()}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              disabled={isUnarchiving}
              onClick={(event) => {
                event.preventDefault();
                unarchiveBoard(data.id, {
                  onSuccess: () => setShowUnarchiveDialog(false),
                });
              }}
              className="bg-primary text-primary-foreground hover:bg-primary/90"
            >
              {isUnarchiving
                ? t(
                    'ws-task-boards.row_actions.dialog.unarchive_button_unarchiving'
                  )
                : t('ws-task-boards.row_actions.dialog.unarchive_button')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

export { BoardActions as BoardCardActions };
