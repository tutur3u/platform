import React from 'react';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Banner, Dialog, type ScreenStatus } from '../../ui';
import { DocumentLeaveConfirmDialog } from '../documents/DocumentEditChrome';
import {
  NoteLinkPickerSheet,
  type NoteLinkPickerSheetProps,
} from './NoteLinkPickerSheet';
import {
  NoteTaskConversionSheet,
  type NoteTaskConversionSheetProps,
} from './NoteTaskConversionSheet';
import { NoteLinkDialog } from './NoteLinkDialog';
import { toNoteChecklistLine } from './noteChecklistAndLinks';
import type {
  NoteChecklistCursorSelection,
  NoteExternalLinkItem,
  NoteLinkDialogMode,
  NoteLinkDialogValue,
} from './editTypes';
import type {
  NoteLinkKindPermissions,
  NoteLinkOption,
  NoteLinkSearchResponse,
  NoteTaskBoardOption,
  NoteTaskListOption,
} from './partsTypes';

export interface NoteEditorSheetsProps {
  scopeKey: string;
  noteId: string | null;
  locked: boolean;
  workspaceId?: string | null;
  locale: Locale;
  offline: boolean;
  noteTitle: string;
  plainText: string;
  canEditBody: boolean;
  canViewLinks: boolean;
  linkPermissions?: NoteLinkKindPermissions;
  authorizedWorkspaceLinks?: readonly NoteLinkOption[];
  linkPickerStatus: ScreenStatus;
  linkSearchResponse?: NoteLinkSearchResponse | null;
  onSearchNoteLinks?: NoteLinkPickerSheetProps['onSearch'];
  onRetryNoteLinks?: () => void;
  canViewBoards: boolean;
  canCreateTasks: boolean;
  taskConversionStatus: ScreenStatus;
  taskBoards: readonly NoteTaskBoardOption[];
  taskLists?: readonly NoteTaskListOption[];
  taskListsLoading?: boolean;
  taskListsError?: string | null;
  onLoadBoardLists?: NoteTaskConversionSheetProps['onLoadBoardLists'];
  onCreateTask?: NoteTaskConversionSheetProps['onCreateTask'];
  onRetryTaskBoards?: () => void;
  linkDialogState: {
    readonly visible: boolean;
    readonly mode: NoteLinkDialogMode;
    readonly target: NoteExternalLinkItem | null;
  };
  linkPickerOpen: boolean;
  taskSelection: NoteChecklistCursorSelection | null;
  deleteDialogOpen: boolean;
  deleteLoading: boolean;
  deleteError?: string | null;
  leaveDialogOpen: boolean;
  onOpenLinkPickerFromDialog: () => void;
  onOpenExternalLink?: (href: string) => void;
  onConfirmLinkDialog: (value: NoteLinkDialogValue) => void;
  onCloseLinkDialog: () => void;
  onSelectWorkspaceLink: (option: NoteLinkOption) => void;
  onCloseLinkPicker: () => void;
  onCreateTaskFromCursorLine: NoteTaskConversionSheetProps['onCreateTask'];
  onCloseTaskConversion: () => void;
  onConfirmDelete: () => void;
  onCloseDelete: () => void;
  onConfirmLeave: () => void;
  onCancelLeave: () => void;
}

/**
 * Dialogs and sheets owned by `NoteRichEditorScreen`.
 * Renders nothing when `locked === true`.
 */
export function NoteEditorSheets({
  scopeKey,
  noteId,
  locked,
  workspaceId = null,
  locale,
  offline,
  noteTitle,
  plainText,
  canEditBody,
  canViewLinks,
  linkPermissions,
  authorizedWorkspaceLinks,
  linkPickerStatus,
  linkSearchResponse = null,
  onSearchNoteLinks,
  onRetryNoteLinks,
  canViewBoards,
  canCreateTasks,
  taskConversionStatus,
  taskBoards,
  taskLists,
  taskListsLoading = false,
  taskListsError = null,
  onLoadBoardLists,
  onCreateTask,
  onRetryTaskBoards,
  linkDialogState,
  linkPickerOpen,
  taskSelection,
  deleteDialogOpen,
  deleteLoading,
  deleteError = null,
  leaveDialogOpen,
  onOpenLinkPickerFromDialog,
  onOpenExternalLink,
  onConfirmLinkDialog,
  onCloseLinkDialog,
  onSelectWorkspaceLink,
  onCloseLinkPicker,
  onCreateTaskFromCursorLine,
  onCloseTaskConversion,
  onConfirmDelete,
  onCloseDelete,
  onConfirmLeave,
  onCancelLeave,
}: NoteEditorSheetsProps) {
  const m = getMessages(locale);

  if (locked) {
    return null;
  }

  const trimmedTitle = noteTitle.trim();
  const deleteDescription =
    trimmedTitle.length > 0
      ? formatMessage(
          m.notesDeleteNamedDescription,
          { title: trimmedTitle },
          locale
        )
      : m.notesDeleteDescription;

  return (
    <>
      <NoteLinkDialog
        scopeKey={scopeKey}
        noteId={noteId}
        workspaceId={workspaceId}
        locked={locked}
        visible={linkDialogState.visible}
        mode={linkDialogState.mode}
        initialText={linkDialogState.target?.text ?? ''}
        initialUrl={linkDialogState.target?.href ?? ''}
        readOnly={!canEditBody}
        locale={locale}
        onOpenLinkPicker={
          workspaceId && canViewLinks ? onOpenLinkPickerFromDialog : undefined
        }
        onOpenLink={onOpenExternalLink}
        onConfirm={onConfirmLinkDialog}
        onCancel={onCloseLinkDialog}
      />

      <NoteLinkPickerSheet
        visible={linkPickerOpen}
        scopeKey={scopeKey}
        noteId={noteId}
        locked={locked}
        status={linkPickerStatus}
        workspaceId={workspaceId}
        canViewNotes={canViewLinks}
        permissions={linkPermissions}
        options={authorizedWorkspaceLinks}
        searchResponse={linkSearchResponse}
        offline={offline}
        locale={locale}
        onSearch={onSearchNoteLinks}
        onSelect={onSelectWorkspaceLink}
        onRetry={onRetryNoteLinks}
        onClose={onCloseLinkPicker}
      />

      {onCreateTask ? (
        <NoteTaskConversionSheet
          visible={taskSelection !== null}
          scopeKey={scopeKey}
          noteId={noteId}
          locked={locked}
          status={taskConversionStatus}
          replacesConvertedLines={Boolean(workspaceId)}
          noteBody={plainText}
          checklistLines={
            taskSelection ? [toNoteChecklistLine(taskSelection)] : []
          }
          boards={taskBoards}
          lists={taskLists}
          listsLoading={taskListsLoading}
          listsError={taskListsError}
          canViewBoards={canViewBoards}
          canCreateTasks={canCreateTasks}
          offline={offline}
          locale={locale}
          onLoadBoardLists={onLoadBoardLists}
          onCreateTask={onCreateTaskFromCursorLine}
          onRetry={onRetryTaskBoards}
          onClose={onCloseTaskConversion}
        />
      ) : null}

      <Dialog
        testID="note-delete-dialog"
        visible={deleteDialogOpen}
        title={m.notesDelete}
        description={deleteDescription}
        confirmLabel={m.commonDelete}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={deleteLoading}
        onConfirm={onConfirmDelete}
        onCancel={onCloseDelete}
      >
        {deleteError ? (
          <Banner testID="note-delete-error" tone="error" title={deleteError} />
        ) : null}
      </Dialog>

      <DocumentLeaveConfirmDialog
        visible={leaveDialogOpen}
        locale={locale}
        onDiscard={onConfirmLeave}
        onCancel={onCancelLeave}
      />
    </>
  );
}
