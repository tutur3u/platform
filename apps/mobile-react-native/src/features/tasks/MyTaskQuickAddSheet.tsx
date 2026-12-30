import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BackHandler } from 'react-native';
import { getMessages } from '../../l10n';
import { Button, Sheet, useHydratedDraft, useSubmitLock } from '../../ui';
import {
  canQuickEditTask,
  extractErrorMessage,
  formatCalendarDayIso,
  isActiveBoardOption,
  isQuickAddEligibleList,
  parseQuickAddDueDay,
  type QuickAddBoardOption,
  type QuickAddListOption,
  type QuickAddTaskEditable,
} from '../boards/boardTrashTypes';
import {
  MyTaskQuickAddFormFields,
  MyTaskQuickAddStateBody,
} from './MyTaskQuickAddFormFields';
import { MyTaskQuickAddOverlays } from './MyTaskQuickAddOverlays';
import {
  buildSourceDraft,
  computeQuickAddDerivedState,
  draftsEqual,
  EMPTY_DRAFT,
  mergeQuickAddDraft,
  prepareQuickAddSubmission,
  resolveQuickAddScopeTransition,
  type EditableField,
  type MyTaskQuickAddSheetProps,
  type QuickAddDraft,
} from './myTaskQuickAddHelpers';

export type { MyTaskQuickAddSheetProps };

export function MyTaskQuickAddSheet({
  scopeKey,
  workspaceId,
  timeZone,
  visible,
  status = 'ready',
  offline = false,
  locale = 'en',
  task = null,
  boards = [],
  boardsStatus = 'ready',
  boardsHasMore = false,
  boardsLoadingMore = false,
  boardsLoadMoreError = null,
  onLoadMoreBoards,
  onRetryBoards,
  onLoadBoardLists,
  onPickDueDate,
  canCreate = false,
  canEdit = false,
  canChooseBoard = true,
  onCreateTask,
  onEditTask,
  onRetry,
  errorDescription,
  onClose,
}: MyTaskQuickAddSheetProps) {
  const m = getMessages(locale);
  const [staleScope, setStaleScope] = useState(false);
  const [activeTask, setActiveTask] = useState<QuickAddTaskEditable | null>(
    task
  );
  const effectiveTask = staleScope
    ? null
    : (task ?? (status === 'loading' ? activeTask : null));
  const isEditing = effectiveTask !== null;
  const identity = `${scopeKey}::${workspaceId}::${effectiveTask?.id ?? 'new'}`;
  const sourceDraft = useMemo(
    () => buildSourceDraft(task, timeZone),
    [task, timeZone]
  );

  const { values, setValues, reset } = useHydratedDraft<QuickAddDraft>({
    source: staleScope ? EMPTY_DRAFT : sourceDraft,
    ready: visible && status !== 'loading',
    identity,
    isEqual: draftsEqual,
  });

  const [effectiveBaseline, setEffectiveBaseline] =
    useState<QuickAddDraft>(sourceDraft);
  const [touchedFields, setTouchedFields] = useState<
    ReadonlySet<EditableField>
  >(() => new Set());
  const [titleTouched, setTitleTouched] = useState(false);
  const [boardPickerOpen, setBoardPickerOpen] = useState(false);
  const [selectedBoard, setSelectedBoard] =
    useState<QuickAddBoardOption | null>(null);
  const [lists, setLists] = useState<readonly QuickAddListOption[]>([]);
  const [selectedListId, setSelectedListId] = useState<string | null>(null);
  const [loadingLists, setLoadingLists] = useState(false);
  const [failedLists, setFailedLists] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const scopeGenRef = useRef(0);
  const listLoadGenRef = useRef(0);
  const prevScopeRef = useRef(scopeKey);
  const prevWorkspaceRef = useRef(workspaceId);
  const prevTaskIdRef = useRef<string | null>(task?.id ?? null);
  const prevVisibleRef = useRef(visible);
  const prevStatusRef = useRef(status);
  const lastAppliedSourceRef = useRef<QuickAddDraft>(sourceDraft);
  const selectedBoardRef = useRef<QuickAddBoardOption | null>(null);
  selectedBoardRef.current = selectedBoard;
  const touchedFieldsRef = useRef(touchedFields);
  touchedFieldsRef.current = touchedFields;

  const { isLocked, run } = useSubmitLock();

  const clearTransientState = useCallback(() => {
    scopeGenRef.current += 1;
    listLoadGenRef.current += 1;
    setTouchedFields(new Set());
    setTitleTouched(false);
    setBoardPickerOpen(false);
    setSelectedBoard(null);
    setLists([]);
    setSelectedListId(null);
    setLoadingLists(false);
    setFailedLists(false);
    setSaveError(null);
    setConfirmDiscardOpen(false);
  }, []);

  useEffect(() => {
    const wasVisible = prevVisibleRef.current;
    const transition = resolveQuickAddScopeTransition({
      scopeChanged: prevScopeRef.current !== scopeKey,
      workspaceChanged: prevWorkspaceRef.current !== workspaceId,
      prevTaskId: prevTaskIdRef.current,
      incomingTaskId: task?.id ?? null,
      wasVisible,
      visible,
      wasLoading: prevStatusRef.current === 'loading',
      status,
    });

    prevScopeRef.current = scopeKey;
    prevWorkspaceRef.current = workspaceId;
    prevTaskIdRef.current = transition.nextTaskId;
    prevVisibleRef.current = visible;
    prevStatusRef.current = status;

    if (transition.resetNeeded) {
      clearTransientState();
      setStaleScope(transition.isStaleScopeSameTask);
      const nextTask = transition.isStaleScopeSameTask ? null : task;
      const nextDraft = transition.isStaleScopeSameTask
        ? EMPTY_DRAFT
        : sourceDraft;
      setActiveTask(nextTask);
      lastAppliedSourceRef.current = nextDraft;
      reset(nextDraft);
      setEffectiveBaseline(nextDraft);

      if (wasVisible && visible && !transition.isInitialLoadArrival) {
        onClose();
      }
      return;
    }

    if (visible !== wasVisible) {
      clearTransientState();
      setStaleScope(false);
      setActiveTask(task);
      lastAppliedSourceRef.current = sourceDraft;
      reset(sourceDraft);
      setEffectiveBaseline(sourceDraft);
      return;
    }

    if (!visible || status === 'loading' || task === null) return;

    setActiveTask(task);
    if (draftsEqual(sourceDraft, lastAppliedSourceRef.current)) return;
    lastAppliedSourceRef.current = sourceDraft;

    const touched = touchedFieldsRef.current;
    const applyMerge = (prev: QuickAddDraft) =>
      mergeQuickAddDraft(prev, sourceDraft, touched);
    setValues(applyMerge);
    setEffectiveBaseline(applyMerge);
  }, [
    scopeKey,
    workspaceId,
    task,
    visible,
    status,
    sourceDraft,
    clearTransientState,
    reset,
    setValues,
    onClose,
  ]);

  const markFieldTouched = (field: EditableField) => {
    setTouchedFields((prev) => {
      if (prev.has(field)) return prev;
      const next = new Set(prev);
      next.add(field);
      return next;
    });
  };

  const hasPermission = isEditing ? canEdit : canCreate;
  const isNoPermission = status === 'no-permission' || !hasPermission;
  const editRefused =
    isEditing && effectiveTask !== null && !canQuickEditTask(effectiveTask);

  useEffect(() => {
    if (confirmDiscardOpen && (isNoPermission || editRefused)) {
      setConfirmDiscardOpen(false);
    }
  }, [confirmDiscardOpen, isNoPermission, editRefused]);

  const selectedList = useMemo(
    () =>
      selectedBoard && selectedListId
        ? (lists.find(
            (list) =>
              list.id === selectedListId && list.boardId === selectedBoard.id
          ) ?? null)
        : null,
    [lists, selectedBoard, selectedListId]
  );

  const {
    trimmedTitle,
    changeName,
    changePriority,
    changeDue,
    hasEditDiff,
    isDirty,
    canSubmit,
  } = computeQuickAddDerivedState({
    isEditing,
    values,
    effectiveBaseline,
    selectedBoard,
    selectedListId,
    selectedList,
    workspaceId,
    isLocked,
    isNoPermission,
    editRefused,
    status,
    loadingLists,
    failedLists,
    hasOnEditTask: Boolean(onEditTask),
    hasOnCreateTask: Boolean(onCreateTask),
  });

  const requestClose = useCallback(() => {
    if (isLocked) return;
    if (boardPickerOpen) {
      setBoardPickerOpen(false);
      return;
    }
    if (confirmDiscardOpen) {
      setConfirmDiscardOpen(false);
      return;
    }
    if (isDirty && !isNoPermission && !editRefused) {
      setConfirmDiscardOpen(true);
      return;
    }
    onClose();
  }, [
    isLocked,
    boardPickerOpen,
    confirmDiscardOpen,
    isDirty,
    isNoPermission,
    editRefused,
    onClose,
  ]);

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      requestClose();
      return true;
    });
    return () => sub.remove();
  }, [visible, requestClose]);

  const loadListsForBoard = useCallback(
    (board: QuickAddBoardOption) => {
      if (!isActiveBoardOption(board, workspaceId)) return;
      const capturedScopeGen = scopeGenRef.current;
      const capturedListGen = ++listLoadGenRef.current;

      setSelectedBoard(board);
      setSelectedListId(null);
      setLists([]);
      setLoadingLists(true);
      setFailedLists(false);
      setSaveError(null);

      if (!onLoadBoardLists) {
        setLoadingLists(false);
        return;
      }

      Promise.resolve()
        .then(() => onLoadBoardLists(board.id))
        .then(
          (loaded) => {
            if (
              scopeGenRef.current !== capturedScopeGen ||
              listLoadGenRef.current !== capturedListGen ||
              selectedBoardRef.current?.id !== board.id
            ) {
              return;
            }
            const eligible = loaded.filter((list) =>
              isQuickAddEligibleList(list, board.id)
            );
            setLists(eligible);
            setSelectedListId(eligible.length === 1 ? eligible[0]!.id : null);
            setLoadingLists(false);
            setFailedLists(false);
          },
          () => {
            if (
              scopeGenRef.current !== capturedScopeGen ||
              listLoadGenRef.current !== capturedListGen ||
              selectedBoardRef.current?.id !== board.id
            ) {
              return;
            }
            setLists([]);
            setSelectedListId(null);
            setLoadingLists(false);
            setFailedLists(true);
          }
        );
    },
    [workspaceId, onLoadBoardLists]
  );

  const handlePickDue = () => {
    if (!onPickDueDate || isLocked) return;
    const capturedScopeGen = scopeGenRef.current;
    const currentDueIso =
      values.dueDay !== null ? formatCalendarDayIso(values.dueDay) : null;
    Promise.resolve(onPickDueDate(currentDueIso)).then(
      (picked) => {
        if (scopeGenRef.current !== capturedScopeGen || !picked) return;
        const nextDay = picked.day ?? parseQuickAddDueDay(picked.iso, timeZone);
        if (nextDay === null) return;
        markFieldTouched('due');
        setValues((prev) => ({
          ...prev,
          dueDay: nextDay,
          dueDateLabel: picked.label?.trim() ? picked.label.trim() : null,
        }));
      },
      () => undefined
    );
  };

  const executeSave = (
    action: () => boolean | void | Promise<boolean | void>,
    savedDraft: QuickAddDraft
  ) => {
    const capturedScopeGen = scopeGenRef.current;
    setSaveError(null);
    run(async () => {
      try {
        const ok = await action();
        if (scopeGenRef.current !== capturedScopeGen) return;
        if (ok === false) {
          setSaveError(m.commonSomethingWentWrong);
          return;
        }
        setTouchedFields(new Set());
        setTitleTouched(false);
        setBoardPickerOpen(false);
        setSaveError(null);
        setConfirmDiscardOpen(false);
        reset(savedDraft);
        setEffectiveBaseline(savedDraft);
        onClose();
      } catch (error: unknown) {
        if (scopeGenRef.current !== capturedScopeGen) return;
        setSaveError(extractErrorMessage(error, m.commonSomethingWentWrong));
      }
    });
  };

  const handleSave = () => {
    if (!titleTouched) setTitleTouched(true);
    const plan = prepareQuickAddSubmission({
      isLocked,
      isNoPermission,
      editRefused,
      status,
      isEditing,
      trimmedTitle,
      values,
      workspaceId,
      timeZone,
      locale,
      selectedBoard,
      selectedList,
      effectiveTask,
      hasEditDiff,
      changeName,
      changePriority,
      changeDue,
      hasOnCreateTask: Boolean(onCreateTask),
      hasOnEditTask: Boolean(onEditTask),
    });
    if (plan.kind === 'error') {
      setSaveError(plan.message);
      return;
    }
    if (plan.kind === 'create' && onCreateTask) {
      executeSave(() => onCreateTask(plan.payload), plan.savedDraft);
    } else if (plan.kind === 'edit' && onEditTask) {
      executeSave(() => onEditTask(plan.payload), plan.savedDraft);
    }
  };

  const showFormFields = !isNoPermission && !editRefused && status === 'ready';

  return (
    <>
      <Sheet
        testID="my-task-quick-add-sheet"
        visible={visible}
        onClose={requestClose}
        dismissDisabled={isLocked}
        title={
          isNoPermission
            ? m.tasksMyTasks
            : isEditing
              ? m.taskBoardDetailEditTask
              : m.taskBoardDetailCreateTask
        }
        closeLabel={m.commonClose}
        footer={
          showFormFields ? (
            <Button
              testID="my-task-save"
              label={isEditing ? m.commonSave : m.taskBoardDetailCreateTask}
              variant="primary"
              loading={isLocked}
              disabled={!canSubmit}
              onPress={handleSave}
              fullWidth
            />
          ) : undefined
        }
      >
        {showFormFields ? (
          <MyTaskQuickAddFormFields
            locale={locale}
            isEditing={isEditing}
            offline={offline}
            disabled={isLocked}
            title={values.title}
            titleError={
              titleTouched && trimmedTitle.length === 0
                ? m.taskBoardDetailTaskTitleRequired
                : undefined
            }
            canChooseBoard={canChooseBoard}
            selectedBoard={selectedBoard}
            lists={lists}
            selectedListId={selectedListId}
            loadingLists={loadingLists}
            failedLists={failedLists}
            priority={values.priority}
            dueDay={values.dueDay}
            dueDateLabel={values.dueDateLabel}
            hasDatePicker={Boolean(onPickDueDate)}
            saveError={saveError}
            onChangeTitle={(nextTitle) => {
              setTitleTouched(true);
              markFieldTouched('title');
              setSaveError(null);
              setValues((prev) => ({ ...prev, title: nextTitle }));
            }}
            onSubmitTitle={handleSave}
            onOpenBoardPicker={() => setBoardPickerOpen(true)}
            onRetryLists={() => {
              if (selectedBoard) loadListsForBoard(selectedBoard);
            }}
            onChangeListId={(nextListId) => {
              setSaveError(null);
              setSelectedListId(nextListId);
            }}
            onChangePriority={(nextPriority) => {
              markFieldTouched('priority');
              setSaveError(null);
              setValues((prev) => ({ ...prev, priority: nextPriority }));
            }}
            onPickDueDate={handlePickDue}
            onClearDueDate={() => {
              markFieldTouched('due');
              setValues((prev) => ({
                ...prev,
                dueDay: null,
                dueDateLabel: null,
              }));
            }}
          />
        ) : (
          <MyTaskQuickAddStateBody
            locale={locale}
            status={status}
            offline={offline}
            isNoPermission={isNoPermission}
            editRefused={editRefused}
            errorDescription={errorDescription}
            onRetry={onRetry}
          />
        )}
      </Sheet>

      <MyTaskQuickAddOverlays
        scopeKey={scopeKey}
        workspaceId={workspaceId}
        visible={visible}
        isEditing={isEditing}
        isNoPermission={isNoPermission}
        editRefused={editRefused}
        canChooseBoard={canChooseBoard}
        boardPickerOpen={boardPickerOpen}
        boardsStatus={boardsStatus}
        offline={offline}
        locale={locale}
        boards={boards}
        selectedBoard={selectedBoard}
        failedLists={failedLists}
        boardsHasMore={boardsHasMore}
        boardsLoadingMore={boardsLoadingMore}
        boardsLoadMoreError={boardsLoadMoreError}
        confirmDiscardOpen={confirmDiscardOpen}
        onLoadListsForBoard={loadListsForBoard}
        onLoadMoreBoards={onLoadMoreBoards}
        onRetryBoards={onRetryBoards}
        onCloseBoardPicker={() => setBoardPickerOpen(false)}
        onCancelDiscard={() => setConfirmDiscardOpen(false)}
        onConfirmDiscard={() => {
          clearTransientState();
          reset(effectiveBaseline);
          onClose();
        }}
      />
    </>
  );
}
