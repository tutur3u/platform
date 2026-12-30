import React from 'react';
import { getMessages, type Locale } from '../../l10n';
import { Dialog, type ScreenStatus } from '../../ui';
import {
  isActiveBoardOption,
  type QuickAddBoardOption,
} from '../boards/boardTrashTypes';
import { TaskBoardPickerSheet } from './TaskBoardPickerSheet';

export interface MyTaskQuickAddOverlaysProps {
  readonly scopeKey: string;
  readonly workspaceId: string;
  readonly visible: boolean;
  readonly isEditing: boolean;
  readonly isNoPermission: boolean;
  readonly editRefused: boolean;
  readonly canChooseBoard: boolean;
  readonly boardPickerOpen: boolean;
  readonly boardsStatus: ScreenStatus;
  readonly offline: boolean;
  readonly locale: Locale;
  readonly boards: readonly QuickAddBoardOption[];
  readonly selectedBoard: QuickAddBoardOption | null;
  readonly failedLists: boolean;
  readonly boardsHasMore: boolean;
  readonly boardsLoadingMore: boolean;
  readonly boardsLoadMoreError: string | null;
  readonly confirmDiscardOpen: boolean;
  readonly onLoadListsForBoard: (board: QuickAddBoardOption) => void;
  readonly onLoadMoreBoards?: () => void | Promise<void>;
  readonly onRetryBoards?: () => void;
  readonly onCloseBoardPicker: () => void;
  readonly onCancelDiscard: () => void;
  readonly onConfirmDiscard: () => void;
}

export function MyTaskQuickAddOverlays({
  scopeKey,
  workspaceId,
  visible,
  isEditing,
  isNoPermission,
  editRefused,
  canChooseBoard,
  boardPickerOpen,
  boardsStatus,
  offline,
  locale,
  boards,
  selectedBoard,
  failedLists,
  boardsHasMore,
  boardsLoadingMore,
  boardsLoadMoreError,
  confirmDiscardOpen,
  onLoadListsForBoard,
  onLoadMoreBoards,
  onRetryBoards,
  onCloseBoardPicker,
  onCancelDiscard,
  onConfirmDiscard,
}: MyTaskQuickAddOverlaysProps) {
  const m = getMessages(locale);

  return (
    <>
      {!isEditing && canChooseBoard && !isNoPermission ? (
        <TaskBoardPickerSheet
          scopeKey={scopeKey}
          workspaceId={workspaceId}
          visible={visible && boardPickerOpen}
          status={boardsStatus}
          offline={offline}
          locale={locale}
          boards={boards}
          selectedBoardId={selectedBoard?.id ?? null}
          hasMore={boardsHasMore}
          loadingMore={boardsLoadingMore}
          loadMoreError={boardsLoadMoreError}
          canChooseBoard={canChooseBoard}
          onSelectBoard={(board) => {
            if (!isActiveBoardOption(board, workspaceId)) return;
            if (board.id === selectedBoard?.id && !failedLists) return;
            onLoadListsForBoard(board);
          }}
          onLoadMore={onLoadMoreBoards}
          onRetry={onRetryBoards}
          onClose={onCloseBoardPicker}
        />
      ) : null}

      <Dialog
        testID="quick-add-discard-dialog"
        visible={
          visible && !isNoPermission && !editRefused && confirmDiscardOpen
        }
        title={m.taskDetailDiscardTitle}
        description={m.taskDetailDiscardDescription}
        confirmLabel={m.taskDetailDiscardAction}
        cancelLabel={m.taskDetailKeepEditing}
        destructive
        onCancel={onCancelDiscard}
        onConfirm={onConfirmDiscard}
      />
    </>
  );
}
