import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler } from 'react-native';
import { getMessages } from '../../l10n';
import { useSubmitLock } from '../../ui';
import type {
  SheetCellCoord,
  SheetCellDisplay,
  SheetEditorItem,
  SheetWorkbookModel,
} from './editTypes';
import { formatSheetLimitRejection } from './SheetCellEditorSheet';
import { ORIGIN_CELL } from './sheetAddress';
import {
  executeSheetReloadAttempt,
  executeSheetRenameAttempt,
  executeSheetSaveAttempt,
  validateSheetRenameDraft,
} from './sheetEditorActionHelpers';
import {
  clampCellForSheet,
  computeAddSheetResult,
  computeCellCommitResult,
  computeFlushedDraftResult,
  hasPendingDraftDiff,
  parseSheetEditorItemWorkbook,
  preserveActiveWorksheet,
  resolveActivePendingDraft,
  resolveCellDisplayValue,
  resolveFormulaBarText,
  resolveSheetAccessFlags,
  resolveSheetEffectiveStatus,
  resolveSheetSaveState,
  resolveSheetSelection,
  runSheetHardwareBackAction,
  stepSelectionDown,
  validatePendingDraft,
  type PendingDraft,
  type UseSheetEditorControllerOptions,
} from './sheetEditorControllerHelpers';
import { createSheetFormulaEngine } from './sheetFormulaEngine';
import {
  createSheetId,
  getActiveWorksheet,
  setActiveWorksheet,
  validateCellEdit,
} from './sheetWorkbookModel';

export type { UseSheetEditorControllerOptions };

export function useSheetEditorController({
  scopeKey,
  status,
  locale,
  item,
  access,
  saving,
  onSave,
  onReload,
  onRename,
  onBack,
  generateSheetId = createSheetId,
}: UseSheetEditorControllerOptions) {
  const m = getMessages(locale);
  const effectiveStatus = resolveSheetEffectiveStatus(status, item, access);

  const parseItemWorkbook = useCallback(
    (sourceItem: SheetEditorItem | null): SheetWorkbookModel | null =>
      parseSheetEditorItemWorkbook(sourceItem, locale, generateSheetId),
    [generateSheetId, locale]
  );

  const [workbook, setWorkbook] = useState<SheetWorkbookModel | null>(() =>
    parseItemWorkbook(item)
  );
  const [currentRevision, setCurrentRevision] = useState<number>(
    item?.revision ?? 0
  );
  const [displayTitle, setDisplayTitle] = useState<string>(item?.title ?? '');
  const [selections, setSelections] = useState<Record<string, SheetCellCoord>>(
    {}
  );
  const [pendingDraft, setPendingDraft] = useState<PendingDraft | null>(null);
  const [changeCount, setChangeCount] = useState(0);
  const [savedChangeCount, setSavedChangeCount] = useState(0);
  const [saveFailed, setSaveFailed] = useState(false);
  const [failedChangeCount, setFailedChangeCount] = useState(0);
  const [saveErrorText, setSaveErrorText] = useState<string | null>(null);

  const [cellEditorOpen, setCellEditorOpen] = useState(false);
  const [cellEditorCell, setCellEditorCell] =
    useState<SheetCellCoord>(ORIGIN_CELL);
  const [conflictOpen, setConflictOpen] = useState(false);
  const [reloadErrorText, setReloadErrorText] = useState<string | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [renameErrorText, setRenameErrorText] = useState<string | null>(null);

  const sessionRef = useRef(0);
  // A reload may pass `item` as null for a moment. The last workbook of this
  // scope stays the session, so typed cells are not dropped with it.
  const sessionItemRef = useRef({ scopeKey, id: item?.id ?? 'none' });
  if (item || sessionItemRef.current.scopeKey !== scopeKey) {
    sessionItemRef.current = { scopeKey, id: item?.id ?? 'none' };
  }
  const identity = `${scopeKey}:${sessionItemRef.current.id}`;
  const lastIdentityRef = useRef(identity);
  const latestItemRef = useRef(item);
  latestItemRef.current = item;
  const workbookRef = useRef(workbook);
  workbookRef.current = workbook;
  const acceptNextRefreshRef = useRef(false);
  const currentRevisionRef = useRef(currentRevision);
  currentRevisionRef.current = currentRevision;

  const hasPendingDiff = useMemo(
    () => hasPendingDraftDiff(pendingDraft, workbook),
    [pendingDraft, workbook]
  );

  const isDirty = changeCount !== savedChangeCount || hasPendingDiff;
  const isDirtyRef = useRef(isDirty);
  isDirtyRef.current = isDirty;

  const {
    isUnsupported,
    isReadOnly,
    shouldCloseEditDialogs,
    shouldCloseDiscard,
    shouldCloseRename,
  } = resolveSheetAccessFlags({
    effectiveStatus,
    item,
    access,
    workbook,
    currentRevision,
  });

  const hydrateFromItem = useCallback(
    (nextItem: SheetEditorItem | null, preserveSelection: boolean) => {
      const nextWorkbook = preserveActiveWorksheet(
        parseItemWorkbook(nextItem),
        workbookRef.current,
        preserveSelection
      );
      setWorkbook(nextWorkbook);
      setCurrentRevision(nextItem?.revision ?? 0);
      setDisplayTitle(nextItem?.title ?? '');
      setPendingDraft(null);
      setChangeCount(0);
      setSavedChangeCount(0);
      setSaveFailed(false);
      setFailedChangeCount(0);
      setSaveErrorText(null);
      if (!preserveSelection) {
        setSelections({});
        setCellEditorOpen(false);
        setConflictOpen(false);
        setReloadErrorText(null);
        setDiscardOpen(false);
        setRenameOpen(false);
        setRenameErrorText(null);
      }
    },
    [parseItemWorkbook]
  );

  useEffect(() => {
    if (lastIdentityRef.current !== identity) {
      lastIdentityRef.current = identity;
      sessionRef.current += 1;
      acceptNextRefreshRef.current = false;
      hydrateFromItem(item, false);
      return;
    }
    if (
      item !== null &&
      (acceptNextRefreshRef.current || !isDirtyRef.current)
    ) {
      // An answer older than the last save must not bring back its content.
      if (item.revision < currentRevisionRef.current) return;
      acceptNextRefreshRef.current = false;
      hydrateFromItem(item, true);
    }
  }, [identity, item, hydrateFromItem]);

  useEffect(() => {
    if (shouldCloseEditDialogs) {
      setCellEditorOpen(false);
      setConflictOpen(false);
    }
    if (shouldCloseDiscard) setDiscardOpen(false);
    if (shouldCloseRename) setRenameOpen(false);
  }, [shouldCloseEditDialogs, shouldCloseDiscard, shouldCloseRename]);

  const activeSheet = useMemo(
    () => (workbook ? getActiveWorksheet(workbook) : null),
    [workbook]
  );

  const selection: SheetCellCoord = useMemo(
    () => resolveSheetSelection(activeSheet, selections),
    [activeSheet, selections]
  );

  const activeDraft = resolveActivePendingDraft(pendingDraft, activeSheet);

  const formulaText = useMemo(
    () => resolveFormulaBarText(activeSheet, activeDraft, selection),
    [activeSheet, activeDraft, selection]
  );

  const formulaRejection = useMemo(
    () => validatePendingDraft(workbook, activeSheet, activeDraft),
    [workbook, activeSheet, activeDraft]
  );

  const formulaErrorText = formatSheetLimitRejection(formulaRejection, locale);
  const engine = useMemo(
    () => (workbook ? createSheetFormulaEngine(workbook) : null),
    [workbook]
  );

  const getDisplay = useCallback(
    (cell: SheetCellCoord): SheetCellDisplay =>
      resolveCellDisplayValue(activeSheet, engine, activeDraft, cell),
    [activeSheet, engine, activeDraft]
  );

  const saveLock = useSubmitLock({ locked: saving });
  const reloadLock = useSubmitLock();
  const renameLock = useSubmitLock();

  const saveState = resolveSheetSaveState({
    isLocked: saveLock.isLocked,
    isDirty,
    saveFailed,
  });

  const flushPendingDraft = useCallback(() => {
    const flushed = computeFlushedDraftResult(
      workbook,
      pendingDraft,
      changeCount,
      saveFailed,
      failedChangeCount
    );
    if (flushed.clearDraft) setPendingDraft(null);
    if (flushed.changed) {
      setWorkbook(flushed.nextWorkbook);
      setChangeCount(flushed.nextChangeCount);
    }
    if (flushed.clearSaveError) {
      setSaveFailed(false);
      setSaveErrorText(null);
    }
    return flushed;
  }, [workbook, pendingDraft, changeCount, saveFailed, failedChangeCount]);

  const handleSelectCell = useCallback(
    (cell: SheetCellCoord) => {
      if (!activeSheet || flushPendingDraft().blocked) return;
      const clamped = clampCellForSheet(activeSheet, cell);
      setSelections((prev) => ({ ...prev, [activeSheet.id]: clamped }));
    },
    [activeSheet, flushPendingDraft]
  );

  const handleActivateCell = useCallback(
    (cell: SheetCellCoord) => {
      if (isReadOnly || !activeSheet || flushPendingDraft().blocked) return;
      const clamped = clampCellForSheet(activeSheet, cell);
      setSelections((prev) => ({ ...prev, [activeSheet.id]: clamped }));
      setCellEditorCell(clamped);
      setCellEditorOpen(true);
    },
    [isReadOnly, activeSheet, flushPendingDraft]
  );

  const handleFormulaChange = useCallback(
    (text: string) => {
      if (isReadOnly || !activeSheet) return;
      acceptNextRefreshRef.current = false;
      setPendingDraft({ sheetId: activeSheet.id, cell: selection, text });
      if (saveFailed) {
        setSaveFailed(false);
        setSaveErrorText(null);
      }
    },
    [isReadOnly, activeSheet, selection, saveFailed]
  );

  const handleFormulaSubmit = useCallback(() => {
    if (isReadOnly || !activeSheet || flushPendingDraft().blocked) return;
    const nextCell = stepSelectionDown(activeSheet, selection);
    setSelections((prev) => ({ ...prev, [activeSheet.id]: nextCell }));
  }, [isReadOnly, activeSheet, flushPendingDraft, selection]);

  const handleCellSheetCommit = useCallback(
    (nextValue: string) => {
      if (isReadOnly || !workbook || !activeSheet) {
        setCellEditorOpen(false);
        return;
      }
      const commit = computeCellCommitResult(
        workbook,
        activeSheet.id,
        cellEditorCell,
        nextValue,
        changeCount,
        saveFailed,
        failedChangeCount
      );
      if (commit.rejected) return;
      if (commit.changed) {
        acceptNextRefreshRef.current = false;
        setWorkbook(commit.nextWorkbook);
        setChangeCount(commit.nextChangeCount);
        if (commit.clearSaveError) {
          setSaveFailed(false);
          setSaveErrorText(null);
        }
      }
      setCellEditorOpen(false);
    },
    [
      isReadOnly,
      workbook,
      activeSheet,
      cellEditorCell,
      changeCount,
      saveFailed,
      failedChangeCount,
    ]
  );

  const handleSelectTab = useCallback(
    (sheetId: string) => {
      const flushed = flushPendingDraft();
      if (flushed.blocked || !flushed.nextWorkbook) return;
      setWorkbook(setActiveWorksheet(flushed.nextWorkbook, sheetId));
    },
    [flushPendingDraft]
  );

  const handleAddSheet = useCallback(() => {
    if (isReadOnly) return;
    const flushed = flushPendingDraft();
    if (flushed.blocked || !flushed.nextWorkbook) return;
    const added = computeAddSheetResult(
      flushed.nextWorkbook,
      flushed.nextChangeCount,
      saveFailed,
      failedChangeCount,
      locale,
      generateSheetId
    );
    if (!added.added) return;
    setWorkbook(added.nextWorkbook);
    setChangeCount(added.nextChangeCount);
    if (added.clearSaveError) {
      setSaveFailed(false);
      setSaveErrorText(null);
    }
  }, [
    isReadOnly,
    flushPendingDraft,
    locale,
    generateSheetId,
    saveFailed,
    failedChangeCount,
  ]);

  const handleSave = useCallback(() => {
    if (isReadOnly || !isDirty || !onSave || !workbook || saveLock.isLocked)
      return;
    const flushed = flushPendingDraft();
    if (flushed.blocked || !flushed.nextWorkbook) return;
    const snapshot = flushed.nextWorkbook;
    const carriedChanges = flushed.nextChangeCount;
    const baseRevision = currentRevision;
    const requestSession = sessionRef.current;

    saveLock.run(async () => {
      const outcome = await executeSheetSaveAttempt(
        onSave,
        snapshot,
        baseRevision,
        m.officeSaveFailed
      );
      if (sessionRef.current !== requestSession) return;
      if (outcome.kind === 'saved') {
        setCurrentRevision(outcome.revision);
        setSavedChangeCount(carriedChanges);
        setSaveFailed(false);
        setSaveErrorText(null);
        return;
      }
      setSaveFailed(true);
      setFailedChangeCount(carriedChanges);
      if (outcome.kind === 'conflict') {
        setSaveErrorText(null);
        setReloadErrorText(null);
        setConflictOpen(true);
      } else {
        setSaveErrorText(outcome.message);
      }
    });
  }, [
    isReadOnly,
    isDirty,
    onSave,
    workbook,
    saveLock,
    flushPendingDraft,
    currentRevision,
    m.officeSaveFailed,
  ]);

  const handleOpenLatest = useCallback(() => {
    if (!onReload || reloadLock.isLocked) return;
    const requestSession = sessionRef.current;
    const itemBeforeReload = latestItemRef.current;
    setReloadErrorText(null);

    reloadLock.run(async () => {
      const outcome = await executeSheetReloadAttempt(
        onReload,
        m.officeLoadErrorTitle
      );
      if (sessionRef.current !== requestSession) return;
      if (!outcome.ok) {
        setReloadErrorText(outcome.message);
        return;
      }
      setConflictOpen(false);
      setReloadErrorText(null);
      if (latestItemRef.current === itemBeforeReload) {
        // The new content has not arrived yet: keep the typed cells until it does.
        acceptNextRefreshRef.current = true;
        return;
      }
      hydrateFromItem(latestItemRef.current, false);
    });
  }, [onReload, reloadLock, hydrateFromItem, m.officeLoadErrorTitle]);

  const handleOpenRename = useCallback(() => {
    if (!access.canEdit || isUnsupported || !item || !onRename) return;
    setRenameDraft(displayTitle);
    setRenameErrorText(null);
    setRenameOpen(true);
  }, [access.canEdit, isUnsupported, item, onRename, displayTitle]);

  const handleConfirmRename = useCallback(() => {
    if (!onRename || renameLock.isLocked) return;
    const validation = validateSheetRenameDraft(
      renameDraft,
      displayTitle,
      locale
    );
    if (validation.kind === 'error') {
      setRenameErrorText(validation.message);
      return;
    }
    if (validation.kind === 'unchanged') {
      setRenameOpen(false);
      return;
    }
    const { trimmed } = validation;
    const requestSession = sessionRef.current;
    setRenameErrorText(null);

    renameLock.run(async () => {
      const outcome = await executeSheetRenameAttempt(
        onRename,
        trimmed,
        m.commonSomethingWentWrong
      );
      if (sessionRef.current !== requestSession) return;
      if (outcome.ok) {
        setDisplayTitle(outcome.title);
        setRenameOpen(false);
      } else {
        setRenameErrorText(outcome.message);
      }
    });
  }, [onRename, renameLock, renameDraft, displayTitle, locale, m]);

  const mustAskBeforeLeaving = isDirty && effectiveStatus !== 'no-permission';

  const handleBack = useCallback(() => {
    if (!onBack || saveLock.isLocked) return;
    if (mustAskBeforeLeaving) {
      setDiscardOpen(true);
      return;
    }
    onBack();
  }, [onBack, saveLock.isLocked, mustAskBeforeLeaving]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () =>
      runSheetHardwareBackAction({
        cellEditorOpen,
        conflictOpen,
        renameOpen,
        discardOpen,
        mustAskBeforeLeaving,
        onBack,
        isReloading: reloadLock.isLocked,
        isRenaming: renameLock.isLocked,
        isSaving: saveLock.isLocked,
        closeCellEditor: () => setCellEditorOpen(false),
        closeConflict: () => setConflictOpen(false),
        closeRename: () => setRenameOpen(false),
        closeDiscard: () => setDiscardOpen(false),
        openDiscard: () => setDiscardOpen(true),
      })
    );
    return () => subscription.remove();
  }, [
    cellEditorOpen,
    conflictOpen,
    renameOpen,
    discardOpen,
    mustAskBeforeLeaving,
    onBack,
    reloadLock.isLocked,
    renameLock.isLocked,
    saveLock.isLocked,
  ]);

  const validateCellInSheet = useCallback(
    (draftText: string) =>
      workbook && activeSheet
        ? validateCellEdit(workbook, activeSheet.id, cellEditorCell, draftText)
        : null,
    [workbook, activeSheet, cellEditorCell]
  );

  return {
    effectiveStatus,
    activeWorkbookId: sessionItemRef.current.id,
    workbook,
    activeSheet,
    displayTitle,
    selection,
    formulaText,
    formulaRejection,
    formulaErrorText,
    getDisplay,
    isDirty,
    isUnsupported,
    isReadOnly,
    saveState,
    saveErrorText,
    isSaving: saveLock.isLocked,
    isReloading: reloadLock.isLocked,
    isRenaming: renameLock.isLocked,
    cellEditorOpen,
    cellEditorCell,
    setCellEditorOpen,
    conflictOpen,
    setConflictOpen,
    reloadErrorText,
    discardOpen,
    setDiscardOpen,
    renameOpen,
    setRenameOpen,
    renameDraft,
    setRenameDraft,
    renameErrorText,
    setRenameErrorText,
    handleSelectCell,
    handleActivateCell,
    handleFormulaChange,
    handleFormulaSubmit,
    handleCellSheetCommit,
    handleSelectTab,
    handleAddSheet,
    handleSave,
    handleOpenLatest,
    handleOpenRename,
    handleConfirmRename,
    handleBack,
    validateCellInSheet,
  };
}
