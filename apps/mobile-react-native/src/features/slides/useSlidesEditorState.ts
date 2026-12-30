import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { useSubmitLock, type ScreenStatus } from '../../ui';
import type {
  SlidesAccess,
  SlidesEditableDeck,
  SlidesEditorPane,
  SlidesRenameRequest,
  SlidesRenameResult,
  SlidesSaveRequest,
  SlidesSaveResult,
  SlidesSaveState,
} from './editTypes';
import {
  appendSlide,
  buildSlidesSaveRequest,
  isSavableSlidesRevision,
  isSlidesConflictError,
  parseMarkdownDeckWithOffsets,
  parseSlidesDeckContent,
} from './slidesDeckLogic';

const DEFAULT_ADD_SLIDE_GUARD_MS = 350;

export interface UseSlidesEditorStateOptions {
  scopeKey: string;
  status: ScreenStatus;
  offline: boolean;
  locale: Locale;
  deck: SlidesEditableDeck | null;
  access: SlidesAccess;
  saving: boolean;
  onSave?: (
    request: SlidesSaveRequest
  ) => SlidesSaveResult | Promise<SlidesSaveResult>;
  onReloadLatest?: () =>
    | SlidesEditableDeck
    | null
    | void
    | Promise<SlidesEditableDeck | null | void>;
  onRenameTitle?: (
    request: SlidesRenameRequest
  ) => SlidesRenameResult | void | Promise<SlidesRenameResult | void>;
  onBack?: () => void;
  addSlideGuardMs?: number;
}

export function useSlidesEditorState({
  scopeKey,
  status,
  offline,
  locale,
  deck,
  access,
  saving,
  onSave,
  onReloadLatest,
  onRenameTitle,
  onBack,
  addSlideGuardMs = DEFAULT_ADD_SLIDE_GUARD_MS,
}: UseSlidesEditorStateOptions) {
  const m = getMessages(locale);

  const effectiveStatus: ScreenStatus =
    status === 'no-permission' || (deck !== null && !access.canRead)
      ? 'no-permission'
      : status;

  // A reload may pass `deck` as null for a moment. The last presentation of this
  // scope stays the session, so typed text, revision, and slide position are not dropped.
  const sessionItemRef = useRef({ scopeKey, id: deck?.id ?? '' });
  if (deck || sessionItemRef.current.scopeKey !== scopeKey) {
    sessionItemRef.current = { scopeKey, id: deck?.id ?? '' };
  }
  const sessionKey = `${scopeKey}::${sessionItemRef.current.id}`;

  const [retainedDeck, setRetainedDeck] = useState<SlidesEditableDeck | null>(
    () => (effectiveStatus !== 'no-permission' ? deck : null)
  );
  const activeDeck =
    effectiveStatus === 'no-permission' ? null : (deck ?? retainedDeck);
  const parsed = useMemo(
    () => parseSlidesDeckContent(activeDeck),
    [activeDeck]
  );

  const [draftMarkdown, setDraftMarkdown] = useState<string>(() =>
    effectiveStatus !== 'no-permission' && parsed.supported
      ? parsed.markdown
      : ''
  );
  const [savedMarkdown, setSavedMarkdown] = useState<string>(() =>
    effectiveStatus !== 'no-permission' && parsed.supported
      ? parsed.markdown
      : ''
  );
  const [currentRevision, setCurrentRevision] = useState<number>(() =>
    effectiveStatus !== 'no-permission' && activeDeck ? activeDeck.revision : 0
  );
  const [extraContent, setExtraContent] = useState<Readonly<
    Record<string, unknown>
  > | null>(() =>
    effectiveStatus !== 'no-permission' && parsed.supported
      ? parsed.extraContent
      : null
  );
  const [currentTitle, setCurrentTitle] = useState<string>(() =>
    effectiveStatus !== 'no-permission' &&
    activeDeck &&
    activeDeck.kind === 'slides'
      ? activeDeck.title
      : ''
  );

  const [selectedIndex, setSelectedIndex] = useState(0);
  const [pane, setPane] = useState<SlidesEditorPane>('edit');
  const [presenting, setPresenting] = useState(false);
  const [saveState, setSaveState] = useState<SlidesSaveState>('saved');
  const [saveErrorMessage, setSaveErrorMessage] = useState<string | null>(null);
  const [hasConflict, setHasConflict] = useState(false);
  const [conflictOpen, setConflictOpen] = useState(false);
  const [conflictError, setConflictError] = useState<string | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);

  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [renameValidationError, setRenameValidationError] = useState<
    string | null
  >(null);
  const [renameSubmitError, setRenameSubmitError] = useState<string | null>(
    null
  );

  const sessionTokenRef = useRef(0);
  const lastSessionKeyRef = useRef(sessionKey);
  const lastDeckRef = useRef<SlidesEditableDeck | null>(deck);
  const wasNoPermissionRef = useRef(effectiveStatus === 'no-permission');
  const draftMarkdownRef = useRef(draftMarkdown);
  const savedMarkdownRef = useRef(savedMarkdown);
  const currentRevisionRef = useRef(currentRevision);
  const renameOpenRef = useRef(renameOpen);
  const pendingReloadRef = useRef(false);
  const lastAddedAtRef = useRef(0);

  draftMarkdownRef.current = draftMarkdown;
  savedMarkdownRef.current = savedMarkdown;
  currentRevisionRef.current = currentRevision;
  renameOpenRef.current = renameOpen;

  const applyHydratedDeck = useCallback(
    (nextDeck: SlidesEditableDeck | null) => {
      const nextParsed = parseSlidesDeckContent(nextDeck);
      const nextMarkdown = nextParsed.supported ? nextParsed.markdown : '';
      const nextRev = nextDeck?.revision ?? 0;
      draftMarkdownRef.current = nextMarkdown;
      savedMarkdownRef.current = nextMarkdown;
      currentRevisionRef.current = nextRev;
      setRetainedDeck(nextDeck);
      setDraftMarkdown(nextMarkdown);
      setSavedMarkdown(nextMarkdown);
      setCurrentRevision(nextRev);
      setExtraContent(nextParsed.supported ? nextParsed.extraContent : null);
      setCurrentTitle(
        nextDeck && nextDeck.kind === 'slides' ? nextDeck.title : ''
      );
      setSaveState('saved');
      setSaveErrorMessage(null);
      setHasConflict(false);
      setConflictOpen(false);
      setConflictError(null);
    },
    []
  );

  useEffect(() => {
    const sessionChanged = lastSessionKeyRef.current !== sessionKey;
    const isNoPermission = effectiveStatus === 'no-permission';
    const exitedNoPermission = wasNoPermissionRef.current && !isNoPermission;
    wasNoPermissionRef.current = isNoPermission;

    if (sessionChanged) {
      lastSessionKeyRef.current = sessionKey;
      lastDeckRef.current = deck;
      sessionTokenRef.current += 1;
      pendingReloadRef.current = false;
      lastAddedAtRef.current = 0;

      setSelectedIndex(0);
      setPane('edit');
      setPresenting(false);
      setDiscardOpen(false);
      setRenameOpen(false);
      setRenameValue('');
      setRenameValidationError(null);
      setRenameSubmitError(null);

      applyHydratedDeck(isNoPermission ? null : deck);
      return;
    }

    if (isNoPermission) {
      sessionTokenRef.current += 1;
      lastDeckRef.current = null;
      setPresenting(false);
      setDiscardOpen(false);
      setRenameOpen(false);
      applyHydratedDeck(null);
      return;
    }

    if (exitedNoPermission) {
      lastDeckRef.current = deck;
      applyHydratedDeck(deck);
      return;
    }

    if (deck === lastDeckRef.current) return;
    lastDeckRef.current = deck;

    const currentlyDirty =
      draftMarkdownRef.current !== savedMarkdownRef.current;
    if (!deck) {
      // Transient reload passing no deck within the same session keeps content,
      // revision, and slide position intact.
      return;
    }

    if (pendingReloadRef.current) {
      pendingReloadRef.current = false;
      applyHydratedDeck(deck);
      return;
    }

    if (!currentlyDirty) {
      if (
        currentRevisionRef.current <= 0 ||
        deck.revision >= currentRevisionRef.current
      ) {
        applyHydratedDeck(deck);
      }
    } else if (!renameOpenRef.current && deck.kind === 'slides') {
      setCurrentTitle(deck.title);
    }
  }, [sessionKey, effectiveStatus, deck, applyHydratedDeck]);

  const saveLock = useSubmitLock({ locked: saving });
  const reloadLock = useSubmitLock();
  const renameLock = useSubmitLock();

  const isDirty = draftMarkdown !== savedMarkdown;
  const unsupported = activeDeck === null || !parsed.supported;
  const effectiveRevision =
    activeDeck && !isSavableSlidesRevision(activeDeck.revision)
      ? activeDeck.revision
      : currentRevision;
  const savableRevision = isSavableSlidesRevision(effectiveRevision);
  const readOnly = !access.canEdit || unsupported || !savableRevision;

  const canRenderDeck =
    effectiveStatus !== 'no-permission' &&
    (effectiveStatus === 'ready' || (offline && activeDeck !== null));
  const canPresent = canRenderDeck && !unsupported;
  const canSave = canRenderDeck && !readOnly && Boolean(onSave);
  const canRename =
    canRenderDeck && !unsupported && access.canEdit && Boolean(onRenameTitle);

  const slides = useMemo(
    () => parseMarkdownDeckWithOffsets(draftMarkdown),
    [draftMarkdown]
  );
  const safeSelectedIndex =
    slides.length === 0
      ? 0
      : Math.max(0, Math.min(selectedIndex, slides.length - 1));
  const selectedSlide = slides[safeSelectedIndex] ?? null;

  const handleSourceChange = useCallback(
    (nextText: string) => {
      if (readOnly || saveLock.isLocked) return;
      lastAddedAtRef.current = 0;
      pendingReloadRef.current = false;
      draftMarkdownRef.current = nextText;
      setDraftMarkdown(nextText);
      setSaveState(nextText !== savedMarkdownRef.current ? 'dirty' : 'saved');
      setSaveErrorMessage(null);
    },
    [readOnly, saveLock.isLocked]
  );

  const handleSelectSlide = useCallback((index: number) => {
    lastAddedAtRef.current = 0;
    setSelectedIndex(index);
  }, []);

  const handleAddSlide = useCallback(() => {
    if (readOnly || saveLock.isLocked) return;
    const now = Date.now();
    if (now - lastAddedAtRef.current < addSlideGuardMs) return;
    lastAddedAtRef.current = now;

    const currentSlides = parseMarkdownDeckWithOffsets(
      draftMarkdownRef.current
    );
    const heading = formatMessage(
      m.slidesNewHeading,
      { position: currentSlides.length + 1 },
      locale
    );
    const { text: next } = appendSlide(draftMarkdownRef.current, heading);
    draftMarkdownRef.current = next;
    setDraftMarkdown(next);

    const nextSlides = parseMarkdownDeckWithOffsets(next);
    setSelectedIndex(Math.max(0, nextSlides.length - 1));
    setPane('edit');
    setSaveState(next !== savedMarkdownRef.current ? 'dirty' : 'saved');
    setSaveErrorMessage(null);
  }, [
    readOnly,
    saveLock.isLocked,
    addSlideGuardMs,
    m.slidesNewHeading,
    locale,
  ]);

  const handleSave = useCallback(() => {
    if (!canSave || !onSave || !activeDeck || !isDirty || saveLock.isLocked)
      return;
    if (!savableRevision || !parsed.supported) return;

    const capturedToken = sessionTokenRef.current;
    const snapshot = draftMarkdownRef.current;
    const baseRevision = effectiveRevision;
    const request = buildSlidesSaveRequest({
      itemId: activeDeck.id,
      markdown: snapshot,
      baseRevision,
      extraContent,
    });

    saveLock.run(async () => {
      setSaveState('saving');
      setSaveErrorMessage(null);
      setHasConflict(false);
      setConflictError(null);

      try {
        const result = await onSave(request);
        if (sessionTokenRef.current !== capturedToken) return;

        if (result.status === 'saved') {
          if (
            Number.isSafeInteger(result.revision) &&
            result.revision > baseRevision
          ) {
            savedMarkdownRef.current = snapshot;
            currentRevisionRef.current = result.revision;
            setSavedMarkdown(snapshot);
            setCurrentRevision(result.revision);
            setSaveState(
              draftMarkdownRef.current !== snapshot ? 'dirty' : 'saved'
            );
            setSaveErrorMessage(null);
            setHasConflict(false);
          } else {
            setSaveState('error');
            setSaveErrorMessage(m.officeSaveFailed);
          }
          return;
        }

        if (result.status === 'conflict') {
          setSaveState('error');
          setHasConflict(true);
          setSaveErrorMessage(m.officeConflictDescription);
          setConflictOpen(true);
          return;
        }

        setSaveState('error');
        setSaveErrorMessage(result.message?.trim() || m.officeSaveFailed);
      } catch (error: unknown) {
        if (sessionTokenRef.current !== capturedToken) return;
        if (isSlidesConflictError(error)) {
          setSaveState('error');
          setHasConflict(true);
          setSaveErrorMessage(m.officeConflictDescription);
          setConflictOpen(true);
        } else {
          setSaveState('error');
          setSaveErrorMessage(m.officeSaveFailed);
        }
      }
    });
  }, [
    canSave,
    onSave,
    activeDeck,
    isDirty,
    saveLock,
    savableRevision,
    parsed.supported,
    effectiveRevision,
    extraContent,
    m.officeSaveFailed,
    m.officeConflictDescription,
  ]);

  const handleConfirmOpenLatest = useCallback(() => {
    if (!onReloadLatest || reloadLock.isLocked) {
      setConflictOpen(false);
      return;
    }
    const capturedToken = sessionTokenRef.current;
    reloadLock.run(async () => {
      setConflictError(null);
      pendingReloadRef.current = true;
      try {
        const reloaded = await onReloadLatest();
        if (sessionTokenRef.current !== capturedToken) return;
        if (reloaded && reloaded.id === activeDeck?.id) {
          pendingReloadRef.current = false;
          lastDeckRef.current = reloaded;
          applyHydratedDeck(reloaded);
        } else {
          setConflictOpen(false);
        }
      } catch {
        if (sessionTokenRef.current !== capturedToken) return;
        pendingReloadRef.current = false;
        setConflictError(m.officeLoadErrorTitle);
      }
    });
  }, [
    onReloadLatest,
    reloadLock,
    activeDeck?.id,
    applyHydratedDeck,
    m.officeLoadErrorTitle,
  ]);

  const handleOpenRename = useCallback(() => {
    if (!canRename || saveLock.isLocked) return;
    setRenameValue(currentTitle);
    setRenameValidationError(null);
    setRenameSubmitError(null);
    setRenameOpen(true);
  }, [canRename, saveLock.isLocked, currentTitle]);

  const handleConfirmRename = useCallback(() => {
    if (!canRename || !onRenameTitle || !activeDeck || renameLock.isLocked)
      return;
    const trimmed = renameValue.trim();
    if (trimmed.length === 0) {
      setRenameValidationError(m.commonRequired);
      return;
    }
    if (trimmed === currentTitle) {
      setRenameOpen(false);
      return;
    }

    const capturedToken = sessionTokenRef.current;
    renameLock.run(async () => {
      setRenameValidationError(null);
      setRenameSubmitError(null);
      try {
        const res = await onRenameTitle({
          itemId: activeDeck.id,
          body: { title: trimmed },
        });
        if (sessionTokenRef.current !== capturedToken) return;
        setCurrentTitle(res?.title ?? trimmed);
        setRenameOpen(false);
      } catch {
        if (sessionTokenRef.current !== capturedToken) return;
        setRenameSubmitError(m.officeSaveFailed);
      }
    });
  }, [
    canRename,
    onRenameTitle,
    activeDeck,
    renameLock,
    renameValue,
    currentTitle,
    m.commonRequired,
    m.officeSaveFailed,
  ]);

  const handleBack = useCallback(() => {
    if (presenting) {
      setPresenting(false);
      return;
    }
    if (!onBack || saveLock.isLocked) return;
    if (isDirty) {
      setDiscardOpen(true);
      return;
    }
    onBack();
  }, [presenting, onBack, saveLock.isLocked, isDirty]);

  return {
    effectiveStatus,
    activeDeck,
    unsupported,
    readOnly,
    canRenderDeck,
    canPresent,
    canSave,
    canRename,
    isDirty,
    draftMarkdown,
    currentTitle,
    slides,
    safeSelectedIndex,
    selectedSlide,
    pane,
    setPane,
    presenting,
    setPresenting,
    saveState,
    saveErrorMessage,
    hasConflict,
    conflictOpen,
    setConflictOpen,
    conflictError,
    setConflictError,
    discardOpen,
    setDiscardOpen,
    renameOpen,
    setRenameOpen,
    renameValue,
    setRenameValue,
    renameValidationError,
    setRenameValidationError,
    renameSubmitError,
    setRenameSubmitError,
    saveLocked: saveLock.isLocked,
    reloadLocked: reloadLock.isLocked,
    renameLocked: renameLock.isLocked,
    handleSourceChange,
    handleSelectSlide,
    handleAddSlide,
    handleSave,
    handleConfirmOpenLatest,
    handleOpenRename,
    handleConfirmRename,
    handleBack,
    setSelectedIndex,
  };
}
