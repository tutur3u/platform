import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler } from 'react-native';
import { getMessages } from '../../l10n';
import type {
  DocumentPatchBody,
  DocumentSaveResult,
  TipTapDocumentNode,
} from '../documents/editTypes';
import { useDocumentEditSession } from '../documents/useDocumentEditSession';
import { selectChecklistItemAtCursor } from './noteChecklistAndLinks';
import { getNoteBodyEditability, parseStoredNote } from './noteModel';
import {
  buildNoteSavePayloadFromPatch,
  decodeBodyToken,
  EMPTY_LOCKED_MODEL,
  encodeBodyToken,
  encodeChecklistToggleMutation,
  encodeExternalLinkUpdateMutation,
  encodePlainTextMutation,
  encodeTaskConversionMutation,
  encodeTipTapDocMutation,
  resolveRetainedNoteSnapshot,
  type LastSavedNoteSnapshot,
  type RetainedNoteSnapshot,
} from './noteEditSessionHelpers';
import type {
  NoteEditSessionResult,
  UseNoteEditSessionOptions,
} from './noteEditSessionTypes';
import type {
  NoteChecklistCursorSelection,
  NoteEditSaveState,
  StoredNoteModel,
} from './editTypes';

export type { NoteEditSessionResult, UseNoteEditSessionOptions };

/**
 * Note editing session built directly on `useDocumentEditSession`:
 * - Enforces `locked` (exposes nothing, changes nothing, offers no action).
 * - Resets completely on `scopeKey` or `noteId` change while surviving transient `noteId: null` reloads.
 * - Ignores reload answers older than the last save and preserves typed text on failed saves.
 * - Keeps plain notes as plain text; edits formatted notes ONLY when `editorSurface` is given and
 *   every block, mark, attribute, and unknown field survives; otherwise opens the body read-only
 *   and allows title-only saves that send NO `content` field.
 * - Sends strict `PUT /notes/:noteId` payloads (`{ title?, content? }`) with no unknown fields.
 * - Never includes note text in errors or logs.
 */
export function useNoteEditSession({
  scopeKey,
  noteId,
  locked,
  workspaceId = null,
  initialTitle,
  initialContent,
  updatedAt = null,
  hasEditorSurface,
  offline = false,
  canEdit = false,
  locale = 'en',
  onSave,
  onBack,
}: UseNoteEditSessionOptions): NoteEditSessionResult {
  const m = getMessages(locale);

  const parsedIncoming = useMemo(
    () => (locked ? EMPTY_LOCKED_MODEL : parseStoredNote(initialContent)),
    [locked, initialContent]
  );

  const lastSavedRef = useRef<LastSavedNoteSnapshot>({
    identity: `${scopeKey}:${noteId ?? 'none'}`,
    updatedAt: null,
  });

  const retainedRef = useRef<RetainedNoteSnapshot>({
    scopeKey: locked ? `${scopeKey}::locked` : scopeKey,
    noteId: locked ? null : noteId,
    model: parsedIncoming,
    updatedAt: locked ? null : updatedAt,
  });

  retainedRef.current = resolveRetainedNoteSnapshot(
    retainedRef.current,
    lastSavedRef.current,
    {
      locked,
      scopeKey,
      noteId,
      parsedIncoming,
      updatedAt,
    }
  );

  const effectiveNoteId = locked ? null : retainedRef.current.noteId;
  const incomingModel = locked ? EMPTY_LOCKED_MODEL : retainedRef.current.model;

  const bodyStatus = useMemo(
    () =>
      getNoteBodyEditability(incomingModel, {
        locked,
        canEdit,
        hasEditorSurface,
        noteId: effectiveNoteId,
      }),
    [incomingModel, locked, canEdit, hasEditorSurface, effectiveNoteId]
  );

  const canEditBody = bodyStatus.editable;
  const canEditTitle = !locked && canEdit && effectiveNoteId !== null;
  const sessionIdentity = locked
    ? `${scopeKey}::locked`
    : `${scopeKey}:${effectiveNoteId ?? 'none'}`;

  const [, setDraftTick] = useState(0);
  const [unmergeableLeaveOpen, setUnmergeableLeaveOpen] = useState(false);
  const bodyDirtyRef = useRef(false);
  const lastTypedPlainTextRef = useRef<string | null>(null);
  const unmergeableDraftRef = useRef<{ identity: string; text: string } | null>(
    null
  );
  const prevSessionIdentityRef = useRef(sessionIdentity);

  if (
    prevSessionIdentityRef.current !== sessionIdentity ||
    locked ||
    !canEdit
  ) {
    prevSessionIdentityRef.current = sessionIdentity;
    bodyDirtyRef.current = false;
    lastTypedPlainTextRef.current = null;
    unmergeableDraftRef.current = null;
  } else if (
    !canEditBody &&
    bodyDirtyRef.current &&
    lastTypedPlainTextRef.current !== null &&
    unmergeableDraftRef.current === null
  ) {
    unmergeableDraftRef.current = {
      identity: sessionIdentity,
      text: lastTypedPlainTextRef.current,
    };
  }

  const unmergeableBodyDraft =
    !locked &&
    canEdit &&
    unmergeableDraftRef.current?.identity === sessionIdentity
      ? unmergeableDraftRef.current.text
      : null;

  const encodedInitialContent = useMemo(
    () => (locked || !canEditBody ? '' : encodeBodyToken(incomingModel)),
    [locked, canEditBody, incomingModel]
  );

  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  const lockedRef = useRef(locked);
  lockedRef.current = locked;
  const canEditRef = useRef(canEdit);
  canEditRef.current = canEdit;
  const canEditBodyRef = useRef(canEditBody);
  canEditBodyRef.current = canEditBody;
  const scopeKeyRef = useRef(scopeKey);
  scopeKeyRef.current = scopeKey;
  const workspaceIdRef = useRef(workspaceId);
  workspaceIdRef.current = workspaceId;
  const saveErrorMessageRef = useRef(m.notesSaveError);
  saveErrorMessageRef.current = m.notesSaveError;

  const handleDocumentSave = useCallback(
    async (
      targetNoteId: string,
      patchBody: DocumentPatchBody
    ): Promise<DocumentSaveResult> => {
      if (lockedRef.current || !onSaveRef.current) {
        return { status: 'failed', message: saveErrorMessageRef.current };
      }

      const allowBodySave =
        canEditBodyRef.current && unmergeableDraftRef.current === null;
      const patchOutcome = buildNoteSavePayloadFromPatch(
        patchBody,
        allowBodySave
      );
      if (patchOutcome.kind === 'invalid') {
        return { status: 'failed', message: saveErrorMessageRef.current };
      }
      if (patchOutcome.kind === 'empty') {
        return { status: 'saved' };
      }

      const { payload } = patchOutcome;
      try {
        const result = await onSaveRef.current(targetNoteId, payload);
        if (result.status === 'saved') {
          if (payload.content !== undefined) {
            bodyDirtyRef.current = false;
            lastTypedPlainTextRef.current = null;
          }
          if (result.updatedAt) {
            lastSavedRef.current = {
              identity: `${scopeKeyRef.current}:${targetNoteId}`,
              updatedAt: result.updatedAt,
            };
          }
          return { status: 'saved', updatedAt: result.updatedAt ?? null };
        }
        if (result.status === 'offline') {
          return { status: 'offline' };
        }
        return { status: 'failed', message: saveErrorMessageRef.current };
      } catch {
        // Never leak raw error strings that could include note text.
        return { status: 'failed', message: saveErrorMessageRef.current };
      }
    },
    []
  );

  const docSession = useDocumentEditSession({
    scopeKey: locked ? `${scopeKey}::locked` : scopeKey,
    documentId: locked ? null : noteId,
    initialName: locked ? '' : initialTitle,
    initialContent: encodedInitialContent,
    baseUpdatedAt: locked ? null : updatedAt,
    offline,
    canEdit: canEditTitle,
    locale,
    onSave: locked || !onSave ? undefined : handleDocumentSave,
    onBack: locked ? undefined : onBack,
  });

  useEffect(() => {
    if (locked || !canEdit) {
      setUnmergeableLeaveOpen(false);
    }
    if (locked) {
      lastSavedRef.current = {
        identity: `${scopeKey}::locked`,
        updatedAt: null,
      };
    }
  }, [locked, canEdit, scopeKey]);

  const effectiveIsDirty =
    locked || !canEdit
      ? false
      : canEditBody
        ? docSession.isDirty
        : docSession.isNameDirty || unmergeableBodyDraft !== null;

  const canSave =
    !locked &&
    canEditTitle &&
    (canEditBody ? docSession.isDirty : docSession.isNameDirty);

  useEffect(() => {
    if (
      locked ||
      !canEdit ||
      !onBack ||
      !unmergeableBodyDraft ||
      docSession.isDirty
    ) {
      return;
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setUnmergeableLeaveOpen(true);
      return true;
    });
    return () => sub.remove();
  }, [locked, canEdit, onBack, unmergeableBodyDraft, docSession.isDirty]);

  const currentModel = useMemo<StoredNoteModel>(() => {
    if (locked) return EMPTY_LOCKED_MODEL;
    if (!canEditBody) return incomingModel;
    const token =
      docSession.model.kind === 'plain-text' ? docSession.model.text : '';
    return decodeBodyToken(token, incomingModel);
  }, [locked, canEditBody, incomingModel, docSession.model]);

  const currentModelRef = useRef(currentModel);
  currentModelRef.current = currentModel;

  const setTitle = useCallback(
    (nextTitle: string) => {
      if (lockedRef.current) return;
      docSession.setName(nextTitle);
    },
    [docSession]
  );

  const setPlainText = useCallback(
    (nextText: string) => {
      if (lockedRef.current || !canEditBodyRef.current) return;
      const nextToken = encodePlainTextMutation(
        currentModelRef.current,
        nextText
      );
      if (nextToken === null) return;
      bodyDirtyRef.current = true;
      lastTypedPlainTextRef.current = nextText;
      docSession.setPlainText(nextToken);
    },
    [docSession]
  );

  const discardUnmergeableBodyDraft = useCallback(() => {
    unmergeableDraftRef.current = null;
    bodyDirtyRef.current = false;
    lastTypedPlainTextRef.current = null;
    setUnmergeableLeaveOpen(false);
    setDraftTick((n) => n + 1);
  }, []);

  const setTipTapDoc = useCallback(
    (nextDoc: TipTapDocumentNode) => {
      if (lockedRef.current || !canEditBodyRef.current) return;
      const nextToken = encodeTipTapDocMutation(
        currentModelRef.current,
        nextDoc
      );
      if (nextToken !== null) {
        docSession.setPlainText(nextToken);
      }
    },
    [docSession]
  );

  const toggleChecklistItem = useCallback(
    (index: number) => {
      if (lockedRef.current || !canEditBodyRef.current) return;
      const nextToken = encodeChecklistToggleMutation(
        currentModelRef.current,
        index
      );
      if (nextToken !== null) {
        docSession.setPlainText(nextToken);
      }
    },
    [docSession]
  );

  const getSelectedChecklistItem = useCallback(
    (cursorOffset: number): NoteChecklistCursorSelection | null => {
      if (lockedRef.current) return null;
      return selectChecklistItemAtCursor(currentModelRef.current, cursorOffset);
    },
    []
  );

  const applyTaskConversion = useCallback(
    (
      selection: NoteChecklistCursorSelection,
      taskId: string,
      workspaceId: string
    ) => {
      if (lockedRef.current || !canEditBodyRef.current) return;
      const nextToken = encodeTaskConversionMutation(
        currentModelRef.current,
        selection,
        taskId,
        workspaceId
      );
      if (nextToken !== null) {
        docSession.setPlainText(nextToken);
      }
    },
    [docSession]
  );

  const updateExternalLink = useCallback(
    (
      target: {
        readonly start: number;
        readonly length: number;
        readonly oldHref: string;
      },
      next: { readonly text: string; readonly href: string }
    ) => {
      if (lockedRef.current || !canEditBodyRef.current) return;
      const nextToken = encodeExternalLinkUpdateMutation(
        currentModelRef.current,
        target,
        next,
        workspaceIdRef.current
      );
      if (nextToken !== null) {
        docSession.setPlainText(nextToken);
      }
    },
    [docSession]
  );

  const save = useCallback(async (): Promise<boolean> => {
    if (lockedRef.current || !canEditRef.current) return false;
    if (!canEditBodyRef.current && !docSession.isNameDirty) {
      return unmergeableDraftRef.current === null;
    }
    const saved = await docSession.save();
    return saved && unmergeableDraftRef.current === null;
  }, [docSession]);

  const requestLeave = useCallback(() => {
    if (lockedRef.current) return;
    if (canEditRef.current && unmergeableDraftRef.current !== null) {
      setUnmergeableLeaveOpen(true);
      return;
    }
    if (
      canEditRef.current &&
      !canEditBodyRef.current &&
      !docSession.isNameDirty
    ) {
      onBackRef.current?.();
      return;
    }
    docSession.requestLeave();
  }, [docSession]);

  const confirmLeave = useCallback(() => {
    if (lockedRef.current) return;
    setUnmergeableLeaveOpen(false);
    docSession.confirmLeave();
  }, [docSession]);

  const cancelLeave = useCallback(() => {
    if (lockedRef.current) return;
    setUnmergeableLeaveOpen(false);
    docSession.cancelLeave();
  }, [docSession]);

  const saveState: NoteEditSaveState = locked
    ? 'idle'
    : docSession.saveState === 'conflict'
      ? 'failed'
      : docSession.saveState;

  return {
    effectiveNoteId,
    model: currentModel,
    title: locked ? '' : docSession.name,
    plainText: locked ? '' : currentModel.plainText,
    unmergeableBodyDraft,
    canEditTitle,
    canEditBody,
    canSave,
    isBodyReadOnly: !canEditBody,
    bodyReadOnlyReason: bodyStatus.reason,
    readOnlyReasons: bodyStatus.reasons,
    isDirty: effectiveIsDirty,
    isSaving: locked ? false : docSession.isSaving,
    saveState,
    saveError: locked ? null : docSession.saveError,
    leaveDialogOpen:
      locked || !canEdit
        ? false
        : docSession.leaveDialogOpen || unmergeableLeaveOpen,
    setTitle,
    setPlainText,
    setTipTapDoc,
    discardUnmergeableBodyDraft,
    toggleChecklistItem,
    getSelectedChecklistItem,
    applyTaskConversion,
    updateExternalLink,
    save,
    requestLeave,
    confirmLeave,
    cancelLeave,
  };
}
