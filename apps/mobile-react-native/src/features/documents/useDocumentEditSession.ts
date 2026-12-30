import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { parseTimestamp } from '../../logic/shared/timestamp';
import {
  deepEqualJsonValue,
  parseStoredDocument,
  serializeForSave,
  serializeStoredDocument,
  updatePlainTextDocument,
  updateTipTapDocument,
} from './documentModel';
import type {
  DocumentEditSaveState,
  DocumentPatchBody,
  DocumentReadOnlyReason,
  DocumentSaveResult,
  DocumentStoredContent,
  StoredDocumentModel,
  TipTapDocumentNode,
} from './editTypes';

export interface UseDocumentEditSessionOptions {
  /** Required account + workspace scope; resets state and ignores late answers on change. */
  scopeKey: string;
  /** Active document id; resets state and ignores late answers on change. */
  documentId: string | null;
  initialName: string;
  initialContent: DocumentStoredContent | null | undefined;
  /** Last server `updated_at` read or written; sent as `base_updated_at` for conflict detection. */
  baseUpdatedAt?: string | null;
  offline?: boolean;
  /** Host permission for editing; evaluated on every render. */
  canEdit?: boolean;
  locale?: Locale;
  describeError?: (error: unknown) => string | null | undefined;
  onSave?: (
    documentId: string,
    body: DocumentPatchBody
  ) => Promise<DocumentSaveResult>;
  onBack?: () => void;
}

export interface DocumentEditSessionResult {
  readonly model: StoredDocumentModel;
  readonly name: string;
  readonly isEditableDocument: boolean;
  readonly canEditTitle: boolean;
  readonly canEditBody: boolean;
  readonly readOnlyReasons: readonly DocumentReadOnlyReason[];
  readonly isReadOnly: boolean;
  readonly isNameDirty: boolean;
  readonly isDirty: boolean;
  readonly isSaving: boolean;
  readonly saveState: DocumentEditSaveState;
  readonly saveError: string | null;
  readonly leaveDialogOpen: boolean;
  readonly setName: (nextName: string) => void;
  readonly setPlainText: (nextText: string) => void;
  readonly setTipTapDoc: (nextDoc: TipTapDocumentNode) => void;
  readonly save: () => Promise<boolean>;
  readonly requestLeave: () => void;
  readonly confirmLeave: () => void;
  readonly cancelLeave: () => void;
  readonly reloadFromLatest: (next: {
    name: string;
    content: DocumentStoredContent | null | undefined;
    baseUpdatedAt: string;
  }) => void;
}

function sameStoredContent(
  a: DocumentStoredContent,
  b: DocumentStoredContent
): boolean {
  if (typeof a === 'string' && typeof b === 'string') {
    return a === b;
  }
  if (typeof a !== typeof b) {
    return false;
  }
  return deepEqualJsonValue(a, b);
}

/** Whether `next` is older than (or missing compared to) a known server time `current`. */
function isOlderVersion(
  next: string | null | undefined,
  current: string | null | undefined
): boolean {
  if (!current) return false;
  if (!next) return true;
  const nextMs = parseTimestamp(next)?.getTime() ?? Number.NaN;
  const currentMs = parseTimestamp(current)?.getTime() ?? Number.NaN;
  if (Number.isNaN(nextMs) || Number.isNaN(currentMs)) return false;
  return nextMs < currentMs;
}

function resolveSaveError(
  error: unknown,
  describeError: ((err: unknown) => string | null | undefined) | undefined,
  fallback: string
): string {
  const described = describeError?.(error)?.trim();
  return described && described.length > 0 ? described : fallback;
}

/**
 * Editor-agnostic document editing session state:
 * - Resets completely and drops late save answers whenever `scopeKey` or `documentId` changes.
 * - Keeps unsupported documents read-only and refuses to save them.
 * - Keeps plain-text documents as plain text.
 * - Prevents duplicate concurrent saves, retains all edits on failure/offline/conflict,
 *   never overwrites silently after a conflict, and asks before leaving (including Android Back).
 */
export function useDocumentEditSession({
  scopeKey,
  documentId,
  initialName,
  initialContent,
  baseUpdatedAt = null,
  offline = false,
  canEdit = false,
  locale = 'en',
  describeError,
  onSave,
  onBack,
}: UseDocumentEditSessionOptions): DocumentEditSessionResult {
  const m = getMessages(locale);
  // A reload may pass no document for a moment. The last document of this scope
  // stays the session, so typed text is not dropped with it.
  const sessionDocumentRef = useRef({ scopeKey, id: documentId ?? 'none' });
  if (documentId !== null || sessionDocumentRef.current.scopeKey !== scopeKey) {
    sessionDocumentRef.current = { scopeKey, id: documentId ?? 'none' };
  }
  const identity = `${scopeKey}:${sessionDocumentRef.current.id}`;

  const initialParsed = useMemo(
    () => parseStoredDocument(initialContent),
    [initialContent]
  );

  const [model, setModel] = useState<StoredDocumentModel>(initialParsed);
  const [name, setNameState] = useState(initialName);
  const [nameTouched, setNameTouched] = useState(false);
  const [contentTouched, setContentTouched] = useState(false);
  const [baselineName, setBaselineName] = useState(initialName);
  const [baselineContent, setBaselineContent] = useState<DocumentStoredContent>(
    () => serializeStoredDocument(initialParsed)
  );
  const [version, setVersion] = useState<string | null>(baseUpdatedAt);
  const [saveState, setSaveState] = useState<DocumentEditSaveState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [leaveDialogOpen, setLeaveDialogOpen] = useState(false);

  const mountedRef = useRef(true);
  const hydratedIdentityRef = useRef<string>(identity);
  const epochRef = useRef(0);
  const inFlightRef = useRef(false);
  const seenPropsRef = useRef({ initialName, initialContent, baseUpdatedAt });
  const latestPropsRef = useRef({ initialName, initialContent, baseUpdatedAt });
  latestPropsRef.current = { initialName, initialContent, baseUpdatedAt };

  const isEditableDocument = model.editability.editable;
  const canEditTitle = canEdit && documentId !== null;
  const canEditBody = canEdit && isEditableDocument && documentId !== null;
  const isReadOnly = !canEditBody;

  const currentSerialized = useMemo(
    () => serializeStoredDocument(model),
    [model]
  );
  const nameChanged = name !== baselineName;
  const contentChanged = !sameStoredContent(currentSerialized, baselineContent);
  const isDirty =
    canEdit && (nameChanged || (isEditableDocument && contentChanged));

  const latestRef = useRef({
    name,
    content: currentSerialized,
    model,
    version,
    saveState,
    isReadOnly,
    canEdit,
    canEditTitle,
    canEditBody,
    nameChanged,
    contentChanged,
  });
  latestRef.current = {
    name,
    content: currentSerialized,
    model,
    version,
    saveState,
    isReadOnly,
    canEdit,
    canEditTitle,
    canEditBody,
    nameChanged,
    contentChanged,
  };

  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  const describeErrorRef = useRef(describeError);
  describeErrorRef.current = describeError;
  const saveErrorFallbackRef = useRef(m.documentsSaveError);
  saveErrorFallbackRef.current = m.documentsSaveError;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      epochRef.current += 1;
      inFlightRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (hydratedIdentityRef.current !== identity) {
      hydratedIdentityRef.current = identity;
      epochRef.current += 1;
      inFlightRef.current = false;

      const parsed = parseStoredDocument(initialContent);
      const serialized = serializeStoredDocument(parsed);
      setModel(parsed);
      setNameState(initialName);
      setNameTouched(false);
      setContentTouched(false);
      setBaselineName(initialName);
      setBaselineContent(serialized);
      setVersion(baseUpdatedAt);
      setSaveState('idle');
      setSaveError(null);
      setIsSaving(false);
      setLeaveDialogOpen(false);
      seenPropsRef.current = { initialName, initialContent, baseUpdatedAt };
      return;
    }

    // The props only count when they change. After a save they may still hold
    // what was loaded before it, and that must not replace the saved text.
    if (documentId === null) return;
    const seen = seenPropsRef.current;
    const contentUnchanged =
      seen.initialContent === initialContent ||
      (seen.initialContent !== undefined &&
        seen.initialContent !== null &&
        initialContent !== undefined &&
        initialContent !== null &&
        sameStoredContent(seen.initialContent, initialContent));
    if (
      seen.initialName === initialName &&
      contentUnchanged &&
      seen.baseUpdatedAt === baseUpdatedAt
    ) {
      return;
    }
    seenPropsRef.current = { initialName, initialContent, baseUpdatedAt };
    if (isOlderVersion(baseUpdatedAt, latestRef.current.version)) return;

    // Same scope + document: hydrate only untouched fields on background refresh.
    if (!nameTouched && initialName !== latestRef.current.name) {
      setNameState(initialName);
      setBaselineName(initialName);
    }
    if (!contentTouched) {
      const parsed = parseStoredDocument(initialContent);
      const serialized = serializeStoredDocument(parsed);
      if (!sameStoredContent(serialized, latestRef.current.content)) {
        setModel(parsed);
        setBaselineContent(serialized);
      }
    }
    if (
      !nameTouched &&
      !contentTouched &&
      !inFlightRef.current &&
      saveState !== 'conflict' &&
      baseUpdatedAt !== latestRef.current.version
    ) {
      setVersion(baseUpdatedAt);
    }
  }, [
    identity,
    documentId,
    initialName,
    initialContent,
    baseUpdatedAt,
    nameTouched,
    contentTouched,
    saveState,
  ]);

  // Clear any open leave dialog immediately when edit permission is revoked.
  useEffect(() => {
    if (!canEdit) {
      setLeaveDialogOpen(false);
    }
  }, [canEdit]);

  // Intercept Android hardware back button when there are unsaved changes.
  useEffect(() => {
    if (!isDirty || !onBack) return;
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        setLeaveDialogOpen(true);
        return true;
      }
    );
    return () => subscription.remove();
  }, [isDirty, onBack]);

  const setName = useCallback((nextName: string) => {
    if (!latestRef.current.canEditTitle) return;
    setNameTouched(true);
    setNameState(nextName);
    setSaveError(null);
    setSaveState((prev) => (prev === 'conflict' ? prev : 'idle'));
  }, []);

  const setPlainText = useCallback((nextText: string) => {
    if (!latestRef.current.canEditBody) return;
    setContentTouched(true);
    setModel((prev) =>
      prev.kind === 'plain-text'
        ? updatePlainTextDocument(prev, nextText)
        : prev
    );
    setSaveError(null);
    setSaveState((prev) => (prev === 'conflict' ? prev : 'idle'));
  }, []);

  const setTipTapDoc = useCallback((nextDoc: TipTapDocumentNode) => {
    if (!latestRef.current.canEditBody) return;
    setContentTouched(true);
    setModel((prev) =>
      prev.kind === 'tiptap' ? updateTipTapDocument(prev, nextDoc) : prev
    );
    setSaveError(null);
    setSaveState((prev) => (prev === 'conflict' ? prev : 'idle'));
  }, []);

  const save = useCallback((): Promise<boolean> => {
    const saveHandler = onSaveRef.current;
    if (!documentId || !saveHandler) return Promise.resolve(false);
    if (!latestRef.current.canEditTitle && !latestRef.current.canEditBody) {
      return Promise.resolve(false);
    }
    if (latestRef.current.saveState === 'conflict')
      return Promise.resolve(false);
    if (inFlightRef.current) return Promise.resolve(false);

    const {
      name: submittedName,
      model: submittedModel,
      content: submittedContent,
      version: submittedVersion,
      canEditTitle: allowTitleSave,
      canEditBody: allowBodySave,
      nameChanged: hasNameChange,
      contentChanged: hasContentChange,
    } = latestRef.current;

    const sendName = allowTitleSave && hasNameChange;
    const sendContent = allowBodySave && hasContentChange;

    if (!sendName && !sendContent) {
      return Promise.resolve(!hasNameChange && !hasContentChange);
    }

    if (offline) {
      setSaveState('offline');
      setSaveError(null);
      return Promise.resolve(false);
    }

    let encodedContent: DocumentStoredContent | undefined;
    if (sendContent) {
      const encoded = serializeForSave(submittedModel);
      if (!encoded.ok) return Promise.resolve(false);
      encodedContent = encoded.content;
    }

    // Build strict server PATCH body (`apps/web/src/lib/documents/payload.ts:20-31`).
    // Title-only renames omit `content` so unsupported web formatting stays intact.
    const body: DocumentPatchBody = {
      ...(sendName ? { name: submittedName } : {}),
      ...(encodedContent !== undefined ? { content: encodedContent } : {}),
      ...(submittedVersion ? { base_updated_at: submittedVersion } : {}),
    };

    const epoch = epochRef.current;
    inFlightRef.current = true;
    setIsSaving(true);
    setSaveState('saving');
    setSaveError(null);

    return Promise.resolve()
      .then(() => saveHandler(documentId, body))
      .then(
        (result) => {
          if (!mountedRef.current || epochRef.current !== epoch) return false;
          inFlightRef.current = false;
          setIsSaving(false);

          if (result.status === 'conflict') {
            setSaveState('conflict');
            setSaveError(null);
            return false;
          }

          if (result.status === 'offline') {
            setSaveState('offline');
            setSaveError(null);
            return false;
          }

          if (result.status === 'failed') {
            setSaveState('failed');
            setSaveError(
              result.message?.trim() || saveErrorFallbackRef.current
            );
            return false;
          }

          if (result.updatedAt) {
            setVersion(result.updatedAt);
          }

          const stillMatchesName = sendName
            ? latestRef.current.name === submittedName
            : !latestRef.current.nameChanged;
          const stillMatchesContent = sendContent
            ? sameStoredContent(latestRef.current.content, submittedContent)
            : !latestRef.current.contentChanged;

          // The server holds what was sent, also when typing went on meanwhile.
          if (sendName) {
            setBaselineName(submittedName);
            if (stillMatchesName) setNameTouched(false);
          }
          if (sendContent) {
            setBaselineContent(submittedContent);
            if (stillMatchesContent) setContentTouched(false);
          }
          setSaveError(null);
          const allSaved = stillMatchesName && stillMatchesContent;
          setSaveState(allSaved ? 'saved' : 'idle');
          return allSaved;
        },
        (error: unknown) => {
          if (!mountedRef.current || epochRef.current !== epoch) return false;
          inFlightRef.current = false;
          setIsSaving(false);
          setSaveState('failed');
          setSaveError(
            resolveSaveError(
              error,
              describeErrorRef.current,
              saveErrorFallbackRef.current
            )
          );
          return false;
        }
      );
  }, [documentId, offline]);

  const requestLeave = useCallback(() => {
    const back = onBackRef.current;
    if (!back) return;
    if (
      latestRef.current.canEdit &&
      (latestRef.current.nameChanged ||
        (latestRef.current.model.editability.editable &&
          latestRef.current.contentChanged))
    ) {
      setLeaveDialogOpen(true);
      return;
    }
    back();
  }, []);

  const confirmLeave = useCallback(() => {
    setLeaveDialogOpen(false);
    onBackRef.current?.();
  }, []);

  const cancelLeave = useCallback(() => {
    setLeaveDialogOpen(false);
  }, []);

  const reloadFromLatest = useCallback(
    (next: {
      name: string;
      content: DocumentStoredContent | null | undefined;
      baseUpdatedAt: string;
    }) => {
      epochRef.current += 1;
      inFlightRef.current = false;
      seenPropsRef.current = { ...latestPropsRef.current };
      const parsed = parseStoredDocument(next.content);
      const serialized = serializeStoredDocument(parsed);
      setModel(parsed);
      setNameState(next.name);
      setNameTouched(false);
      setContentTouched(false);
      setBaselineName(next.name);
      setBaselineContent(serialized);
      setVersion(next.baseUpdatedAt);
      latestRef.current.version = next.baseUpdatedAt;
      setSaveState('idle');
      setSaveError(null);
      setIsSaving(false);
      setLeaveDialogOpen(false);
    },
    []
  );

  const effectiveSaveState: DocumentEditSaveState =
    saveState === 'conflict'
      ? 'conflict'
      : isSaving
        ? 'saving'
        : offline
          ? 'offline'
          : saveState;

  return {
    model,
    name,
    isEditableDocument,
    canEditTitle,
    canEditBody,
    readOnlyReasons: model.editability.reasons,
    isReadOnly,
    isNameDirty: canEdit && nameChanged,
    isDirty,
    isSaving,
    saveState: effectiveSaveState,
    saveError,
    leaveDialogOpen: canEdit ? leaveDialogOpen : false,
    setName,
    setPlainText,
    setTipTapDoc,
    save,
    requestLeave,
    confirmLeave,
    cancelLeave,
    reloadFromLatest,
  };
}
