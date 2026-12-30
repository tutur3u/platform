import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { getMessages } from '../../l10n';
import { useSubmitLock } from '../../ui';
import { buildNoteMentionAttrs } from './noteChecklistAndLinks';
import { NoteRichEditorLayout } from './NoteRichEditorLayout';
import {
  CLOSED_LINK_DIALOG_STATE,
  extractCreatedTaskId,
  extractNoteEditorCollections,
  resolveNoteRichEditorViewState,
  resolveNoteToolbarAction,
  validateNoteExternalLink,
  type NoteLinkDialogState,
} from './noteRichEditorHelpers';
import { buildNotePartScopeId, type NoteLinkOption } from './partsTypes';
import type { NoteTaskConversionSheetProps } from './NoteTaskConversionSheet';
import { useNoteEditSession } from './useNoteEditSession';
import {
  EMPTY_NOTE_TOOLBAR_SELECTION,
  type NoteChecklistCursorSelection,
  type NoteEditorCommand,
  type NoteExternalLinkItem,
  type NoteFormatActionId,
  type NoteLinkDialogValue,
  type NoteRichEditorScreenProps,
  type NoteToolbarSelectionState,
} from './editTypes';

export type { NoteRichEditorScreenProps };

/**
 * Notes editing screen around an injected `editorSurface`:
 * - Enforces `locked` (returns `null`, exposes nothing, offers no action).
 * - Enforces `no-permission` (general `Notes` title only, no content or actions).
 * - Plain notes edit in a plain `TextArea` and stay plain text.
 * - Formatted notes edit ONLY when `editorSurface` is provided and lossless;
 *   otherwise open read-only with an explanation banner and allow title-only saves
 *   that send NO `content`.
 */
export function NoteRichEditorScreen(props: NoteRichEditorScreenProps) {
  if (props.locked) {
    return null;
  }

  return <NoteRichEditorScreenBody {...props} />;
}

function NoteRichEditorScreenBody({
  scopeKey,
  locked,
  status,
  noteId,
  initialTitle = '',
  initialContent = '',
  updatedAt = null,
  archived = false,
  offline = false,
  errorBanner = null,
  locale = 'en',
  initialEditing = true,
  cursorOffset: controlledCursorOffset,
  editorSurface,
  workspaceId = null,
  canView = false,
  canEdit = false,
  canArchive = false,
  canDelete = false,
  canViewLinks = false,
  linkPermissions,
  authorizedWorkspaceLinks,
  linkPickerStatus = 'ready',
  linkSearchResponse = null,
  onSearchNoteLinks,
  onRetryNoteLinks,
  canViewBoards = false,
  canCreateTasks = false,
  taskConversionStatus = 'ready',
  taskBoards = [],
  taskLists,
  taskListsLoading = false,
  taskListsError = null,
  onLoadBoardLists,
  onCreateTask,
  onRetryTaskBoards,
  onSave,
  onOpenLink,
  onOpenWorkspaceFileLink,
  onOpenMention,
  onToggleArchive,
  onDelete,
  onRetry,
  onBack,
}: NoteRichEditorScreenProps) {
  const m = getMessages(locale);

  const isNoPermission = !canView || status === 'no-permission';
  const effectiveCanEdit = canEdit && !isNoPermission;
  const hasEditorSurface = typeof editorSurface === 'function';

  const session = useNoteEditSession({
    scopeKey,
    noteId,
    locked,
    workspaceId,
    initialTitle,
    initialContent,
    updatedAt,
    hasEditorSurface,
    offline,
    canEdit: effectiveCanEdit,
    locale,
    onSave,
    onBack,
  });

  const activeNoteId = session.effectiveNoteId;
  const [editing, setEditing] = useState(initialEditing);
  const [internalCursorOffset, setInternalCursorOffset] = useState(-1);
  const [toolbarSelection, setToolbarSelection] =
    useState<NoteToolbarSelectionState>(EMPTY_NOTE_TOOLBAR_SELECTION);
  const [pendingCommand, setPendingCommand] =
    useState<NoteEditorCommand | null>(null);
  const [checklistNotice, setChecklistNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [linkDialogState, setLinkDialogState] = useState<NoteLinkDialogState>(
    CLOSED_LINK_DIALOG_STATE
  );
  const [linkPickerOpen, setLinkPickerOpen] = useState(false);
  const [taskSelection, setTaskSelection] =
    useState<NoteChecklistCursorSelection | null>(null);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

  const mountedRef = useRef(true);
  const commandIdRef = useRef(0);
  const resetIdentity = buildNotePartScopeId(scopeKey, activeNoteId);
  const prevIdentityRef = useRef(resetIdentity);
  const latestScopeRef = useRef({
    scopeKey,
    noteId: activeNoteId,
    workspaceId,
    locked,
  });
  latestScopeRef.current = {
    scopeKey,
    noteId: activeNoteId,
    workspaceId,
    locked,
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const clearTransientUi = useCallback(() => {
    setChecklistNotice(null);
    setActionError(null);
    setDeleteError(null);
    setLinkError(null);
    setLinkDialogState(CLOSED_LINK_DIALOG_STATE);
    setLinkPickerOpen(false);
    setTaskSelection(null);
    setDeleteDialogOpen(false);
  }, []);

  useEffect(() => {
    if (prevIdentityRef.current === resetIdentity) return;
    prevIdentityRef.current = resetIdentity;
    setEditing(initialEditing);
    setInternalCursorOffset(-1);
    setToolbarSelection(EMPTY_NOTE_TOOLBAR_SELECTION);
    setPendingCommand(null);
    clearTransientUi();
  }, [resetIdentity, initialEditing, clearTransientUi]);

  useEffect(() => {
    if (!isNoPermission) return;
    session.cancelLeave();
    clearTransientUi();
  }, [isNoPermission, session.cancelLeave, clearTransientUi]);

  const activeCursorOffset =
    controlledCursorOffset !== undefined
      ? controlledCursorOffset
      : internalCursorOffset;

  const archiveLock = useSubmitLock({
    onError: () => {
      if (mountedRef.current) setActionError(m.notesSaveError);
    },
  });
  const deleteLock = useSubmitLock({
    onError: () => {
      if (mountedRef.current) setDeleteError(m.notesDeleteError);
    },
  });
  const anyLocked =
    session.isSaving || archiveLock.isLocked || deleteLock.isLocked;

  const { checklistItems, externalLinks, mentions } = useMemo(
    () =>
      extractNoteEditorCollections(session.model, {
        isNoPermission,
        workspaceId,
        authorizedWorkspaceLinks,
      }),
    [isNoPermission, session.model, workspaceId, authorizedWorkspaceLinks]
  );

  const activeChecklistItem = useMemo(
    () => session.getSelectedChecklistItem(activeCursorOffset),
    [session, activeCursorOffset]
  );

  const dispatchCommand = useCallback(
    (build: (id: number) => NoteEditorCommand) => {
      commandIdRef.current += 1;
      setPendingCommand(build(commandIdRef.current));
    },
    []
  );

  const handleToolbarAction = useCallback(
    (action: NoteFormatActionId) => {
      if (!session.canEditBody || anyLocked) return;
      setChecklistNotice(null);
      const resolution = resolveNoteToolbarAction(action, {
        activeCursorOffset,
        getSelectedChecklistItem: session.getSelectedChecklistItem,
        selectChecklistMessage: m.notesSelectChecklistItem,
      });
      if (resolution.kind === 'notice') {
        setChecklistNotice(resolution.message);
      } else if (resolution.kind === 'task') {
        setTaskSelection(resolution.selection);
      } else if (resolution.kind === 'link-dialog') {
        setLinkDialogState({ visible: true, mode: 'insert', target: null });
      } else {
        dispatchCommand(resolution.build);
      }
    },
    [
      session,
      anyLocked,
      activeCursorOffset,
      m.notesSelectChecklistItem,
      dispatchCommand,
    ]
  );

  const handleOpenExternalLink = useCallback(
    (href: string) => {
      const checked = validateNoteExternalLink(href, workspaceId, locale);
      if (!checked.ok) {
        setLinkDialogState(CLOSED_LINK_DIALOG_STATE);
        setLinkError(checked.errorMessage);
        return;
      }
      setLinkError(null);
      setLinkDialogState(CLOSED_LINK_DIALOG_STATE);
      if (checked.scheme === 'workspace-file' && onOpenWorkspaceFileLink) {
        onOpenWorkspaceFileLink(checked.href);
        return;
      }
      onOpenLink?.(checked.href);
    },
    [workspaceId, locale, onOpenWorkspaceFileLink, onOpenLink]
  );

  const handlePressExternalLink = useCallback(
    (link: NoteExternalLinkItem) => {
      const checked = validateNoteExternalLink(link.href, workspaceId, locale);
      if (!checked.ok) {
        setLinkError(checked.errorMessage);
        return;
      }
      setLinkError(null);
      setLinkDialogState({ visible: true, mode: 'edit', target: link });
    },
    [workspaceId, locale]
  );

  const handleConfirmLinkDialog = useCallback(
    (value: NoteLinkDialogValue) => {
      if (linkDialogState.mode === 'insert') {
        if (session.canEditBody) {
          dispatchCommand((id) => ({
            id,
            kind: 'insert-link',
            text: value.text,
            href: value.href,
          }));
        }
      } else if (linkDialogState.target && session.canEditBody) {
        session.updateExternalLink(
          {
            start: linkDialogState.target.start,
            length: linkDialogState.target.length,
            oldHref: linkDialogState.target.href,
          },
          { text: value.text, href: value.href }
        );
      }
      setLinkDialogState(CLOSED_LINK_DIALOG_STATE);
    },
    [linkDialogState, session, dispatchCommand]
  );

  const handleSelectWorkspaceLink = useCallback(
    (option: NoteLinkOption) => {
      if (workspaceId && session.canEditBody) {
        const attrs = buildNoteMentionAttrs(option, workspaceId);
        dispatchCommand((id) => ({ id, kind: 'insert-mention', attrs }));
      }
      setLinkPickerOpen(false);
    },
    [workspaceId, session.canEditBody, dispatchCommand]
  );

  const handleCreateTaskFromCursorLine: NoteTaskConversionSheetProps['onCreateTask'] =
    useCallback(
      async (payload, line) => {
        if (!onCreateTask) return undefined;
        const capturedScopeKey = scopeKey;
        const capturedNoteId = activeNoteId;
        const capturedWorkspaceId = workspaceId;
        const capturedSelection = taskSelection;

        const result = await onCreateTask(payload, line);
        const createdId = extractCreatedTaskId(result);

        if (
          !mountedRef.current ||
          latestScopeRef.current.locked ||
          latestScopeRef.current.scopeKey !== capturedScopeKey ||
          latestScopeRef.current.noteId !== capturedNoteId ||
          latestScopeRef.current.workspaceId !== capturedWorkspaceId
        ) {
          return result;
        }

        if (createdId.length > 0 && capturedSelection && capturedWorkspaceId) {
          session.applyTaskConversion(
            capturedSelection,
            createdId,
            capturedWorkspaceId
          );
        }
        return result;
      },
      [
        onCreateTask,
        scopeKey,
        activeNoteId,
        workspaceId,
        taskSelection,
        session,
      ]
    );

  const {
    effectiveGateStatus,
    showReadOnlyFormattedBanner,
    canShowEditToggle,
    screenTitle,
  } = resolveNoteRichEditorViewState({
    status,
    isNoPermission,
    effectiveCanEdit,
    activeNoteId,
    hasFormatting: session.model.hasFormatting,
    canEditBody: session.canEditBody,
    hasEditorSurface,
    locale,
  });

  const handleToggleEditMode = async () => {
    if (anyLocked) return;
    if (!editing) {
      setEditing(true);
      return;
    }
    if (!session.isDirty) {
      setEditing(false);
      return;
    }
    const capturedScope = latestScopeRef.current;
    const saved = await session.save();
    if (
      !mountedRef.current ||
      latestScopeRef.current.locked ||
      latestScopeRef.current.scopeKey !== capturedScope.scopeKey ||
      latestScopeRef.current.noteId !== capturedScope.noteId
    ) {
      return;
    }
    if (saved) {
      setEditing(false);
    }
  };

  return (
    <NoteRichEditorLayout
      scopeKey={scopeKey}
      locked={locked}
      locale={locale}
      offline={offline}
      errorBanner={errorBanner}
      isNoPermission={isNoPermission}
      activeNoteId={activeNoteId}
      effectiveGateStatus={effectiveGateStatus}
      screenTitle={screenTitle}
      canShowEditToggle={canShowEditToggle}
      editing={editing}
      anyLocked={anyLocked}
      archived={archived}
      canArchive={canArchive}
      canDelete={canDelete}
      hasOnToggleArchive={Boolean(onToggleArchive)}
      hasOnDelete={Boolean(onDelete)}
      canEditBody={session.canEditBody}
      isSaving={session.isSaving}
      toolbarSelection={toolbarSelection}
      onBack={onBack ? session.requestLeave : undefined}
      onToggleEditMode={() => {
        void handleToggleEditMode();
      }}
      onToggleArchive={() => {
        if (!activeNoteId || !onToggleArchive) return;
        setActionError(null);
        archiveLock.run(() => onToggleArchive(activeNoteId, !archived));
      }}
      onRequestDelete={() => {
        setDeleteError(null);
        setDeleteDialogOpen(true);
      }}
      onRetry={onRetry}
      onToolbarAction={handleToolbarAction}
      bodyProps={{
        scopeKey,
        noteId: activeNoteId,
        locked,
        locale,
        model: session.model,
        title: session.title,
        plainText: session.plainText,
        unmergeableBodyDraft: session.unmergeableBodyDraft,
        canEdit: effectiveCanEdit,
        canEditTitle: session.canEditTitle,
        canEditBody: session.canEditBody,
        canSave: session.canSave,
        bodyReadOnlyReason: session.bodyReadOnlyReason,
        editing,
        anyLocked,
        isSaving: session.isSaving,
        saveState: session.saveState,
        saveError: session.saveError,
        actionError,
        linkError,
        showReadOnlyFormattedBanner,
        checklistNotice,
        checklistItems,
        activeChecklistIndex: activeChecklistItem?.index ?? null,
        canConvertToTask:
          session.model.documentModel.kind === 'tiptap' &&
          Boolean(onCreateTask) &&
          canViewBoards &&
          canCreateTasks,
        externalLinks,
        mentions,
        cursorOffset: activeCursorOffset,
        pendingCommand,
        editorSurface,
        onChangeTitle: session.setTitle,
        onChangePlainText: session.setPlainText,
        onChangeTipTapDoc: session.setTipTapDoc,
        onDiscardUnmergeableBodyDraft: session.discardUnmergeableBodyDraft,
        onChangeCursor: setInternalCursorOffset,
        onSelectionStateChange: setToolbarSelection,
        onCommandHandled: (id) => {
          setPendingCommand((current) => (current?.id === id ? null : current));
        },
        onToggleChecklistItem: session.toggleChecklistItem,
        onConvertChecklistItem: (selection) => {
          setChecklistNotice(null);
          setTaskSelection(selection);
        },
        onPressExternalLink: handlePressExternalLink,
        onPressMention: onOpenMention,
        onSave: () => {
          void session.save();
        },
      }}
      sheetsProps={{
        scopeKey,
        noteId: activeNoteId,
        locked,
        workspaceId,
        locale,
        offline,
        noteTitle: session.title,
        plainText: session.plainText,
        canEditBody: session.canEditBody,
        canViewLinks,
        linkPermissions,
        authorizedWorkspaceLinks,
        linkPickerStatus,
        linkSearchResponse,
        onSearchNoteLinks,
        onRetryNoteLinks,
        canViewBoards,
        canCreateTasks,
        taskConversionStatus,
        taskBoards,
        taskLists,
        taskListsLoading,
        taskListsError,
        onLoadBoardLists,
        onCreateTask,
        onRetryTaskBoards,
        linkDialogState,
        linkPickerOpen,
        taskSelection,
        deleteDialogOpen,
        deleteLoading: deleteLock.isLocked,
        deleteError,
        leaveDialogOpen: session.leaveDialogOpen,
        onOpenLinkPickerFromDialog: () => {
          setLinkDialogState(CLOSED_LINK_DIALOG_STATE);
          setLinkPickerOpen(true);
        },
        onOpenExternalLink: handleOpenExternalLink,
        onConfirmLinkDialog: handleConfirmLinkDialog,
        onCloseLinkDialog: () => setLinkDialogState(CLOSED_LINK_DIALOG_STATE),
        onSelectWorkspaceLink: handleSelectWorkspaceLink,
        onCloseLinkPicker: () => setLinkPickerOpen(false),
        onCreateTaskFromCursorLine: handleCreateTaskFromCursorLine,
        onCloseTaskConversion: () => setTaskSelection(null),
        onConfirmDelete: () => {
          if (!activeNoteId || !onDelete) return;
          setDeleteError(null);
          deleteLock.run(async () => {
            await onDelete(activeNoteId);
            if (mountedRef.current) setDeleteDialogOpen(false);
          });
        },
        onCloseDelete: () => {
          setDeleteError(null);
          setDeleteDialogOpen(false);
        },
        onConfirmLeave: session.confirmLeave,
        onCancelLeave: session.cancelLeave,
      }}
    />
  );
}
