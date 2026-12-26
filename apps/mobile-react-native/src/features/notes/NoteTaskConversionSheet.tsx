import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { getMessages, type Locale } from '../../l10n';
import {
  Button,
  EmptyState,
  ErrorState,
  Sheet,
  SkeletonRows,
  useSubmitLock,
  type ScreenStatus,
  type SelectOption,
} from '../../ui';
import { NoteTaskConversionForm } from './NoteTaskConversionForm';
import {
  buildNotePartScopeId,
  extractNoteChecklistLines,
  preserveNoteLines,
  selectPendingChecklistLines,
  type NoteChecklistLine,
  type NoteTaskBoardOption,
  type NoteTaskConversionSummary,
  type NoteTaskCreatePayload,
  type NoteTaskLineOutcome,
  type NoteTaskListOption,
} from './partsTypes';

export interface NoteTaskConversionSheetProps {
  visible: boolean;
  /** Required account and workspace scope; resets state whenever it changes. */
  scopeKey: string;
  /** Optional current note id; resets state whenever the note changes. */
  noteId?: string | null;
  /** Required locked-note fence: when true, renders nothing and offers no actions. */
  locked: boolean;
  /** Required host declaration: true only when the host editor will replace converted lines with task links. */
  replacesConvertedLines: boolean;
  status: ScreenStatus;
  /** Plain-text note body; kept intact and never stripped during conversion. */
  noteBody?: string;
  /** Optional pre-extracted checklist lines; falls back to parsing `noteBody`. */
  checklistLines?: readonly NoteChecklistLine[];
  boards: readonly NoteTaskBoardOption[];
  /** Lists for the currently selected board when managed by the parent. */
  lists?: readonly NoteTaskListOption[];
  listsLoading?: boolean;
  listsError?: string | null;
  canViewBoards?: boolean;
  canCreateTasks?: boolean;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  /** Loads lists for a selected board; stale responses for earlier boards are ignored. */
  onLoadBoardLists?: (
    boardId: string
  ) =>
    | readonly NoteTaskListOption[]
    | void
    | Promise<readonly NoteTaskListOption[] | void>;
  /** Creates a single task with exact server fields `{ name, listId }`. */
  onCreateTask: (
    payload: NoteTaskCreatePayload,
    line: NoteChecklistLine
  ) => string | { id: string } | void | Promise<string | { id: string } | void>;
  onComplete?: (summary: NoteTaskConversionSummary) => void;
  onRetry?: () => void;
  onActionError?: (error: unknown) => void;
  onClose: () => void;
}

function extractTaskId(result: unknown): string | undefined {
  if (typeof result === 'string' && result.trim().length > 0)
    return result.trim();
  if (
    typeof result === 'object' &&
    result !== null &&
    'id' in result &&
    typeof (result as { id?: unknown }).id === 'string' &&
    (result as { id: string }).id.trim().length > 0
  ) {
    return (result as { id: string }).id.trim();
  }
  return undefined;
}

export function NoteTaskConversionSheet(props: NoteTaskConversionSheetProps) {
  if (props.locked) {
    return null;
  }

  return (
    <NoteTaskConversionSheetBody
      key={buildNotePartScopeId(props.scopeKey, props.noteId)}
      {...props}
    />
  );
}

function NoteTaskConversionSheetBody({
  visible,
  scopeKey,
  noteId = null,
  locked,
  replacesConvertedLines,
  status,
  noteBody = '',
  checklistLines,
  boards,
  lists,
  listsLoading = false,
  listsError = null,
  canViewBoards = false,
  canCreateTasks = false,
  offline = false,
  errorBanner = null,
  locale = 'en',
  onLoadBoardLists,
  onCreateTask,
  onComplete,
  onRetry,
  onActionError,
  onClose,
}: NoteTaskConversionSheetProps) {
  const m = getMessages(locale);
  const isNoPermission =
    !canViewBoards || !canCreateTasks || status === 'no-permission';

  const resolvedLines = useMemo<readonly NoteChecklistLine[]>(() => {
    if (isNoPermission) return [];
    if (checklistLines !== undefined) {
      return checklistLines.filter((line) => line.text.trim().length > 0);
    }
    return extractNoteChecklistLines(noteBody);
  }, [checklistLines, isNoPermission, noteBody]);

  const [selectedLineKeys, setSelectedLineKeys] = useState<ReadonlySet<string>>(
    () => new Set(resolvedLines.map((line) => line.key))
  );
  const [createdLineKeys, setCreatedLineKeys] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const [outcomesByKey, setOutcomesByKey] = useState<
    Readonly<Record<string, NoteTaskLineOutcome>>
  >({});
  const [lastOutcomeDestination, setLastOutcomeDestination] = useState<{
    readonly boardName: string;
    readonly listName: string;
  } | null>(null);
  const [boardId, setBoardId] = useState<string | null>(null);
  const [listId, setListId] = useState<string | null>(null);
  const [loadedLists, setLoadedLists] = useState<
    readonly NoteTaskListOption[] | null
  >(null);
  const [localListsLoading, setLocalListsLoading] = useState(false);
  const [localListsError, setLocalListsError] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const visibleRef = useRef(visible);
  const activeIdentityRef = useRef(buildNotePartScopeId(scopeKey, noteId));
  const listsRequestVersionRef = useRef(0);
  const createdLineKeysRef = useRef<Set<string>>(new Set());
  const hasSeededSelectionRef = useRef(
    !isNoPermission && resolvedLines.length > 0
  );
  const onLoadBoardListsRef = useRef(onLoadBoardLists);
  const onActionErrorRef = useRef(onActionError);

  onLoadBoardListsRef.current = onLoadBoardLists;
  onActionErrorRef.current = onActionError;
  visibleRef.current = visible;
  activeIdentityRef.current = buildNotePartScopeId(scopeKey, noteId);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      listsRequestVersionRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (!visible || isNoPermission) {
      listsRequestVersionRef.current += 1;
      if (!visible) {
        createdLineKeysRef.current = new Set();
        hasSeededSelectionRef.current = false;
        setCreatedLineKeys(new Set());
        setOutcomesByKey({});
        setLastOutcomeDestination(null);
        setBoardId(null);
        setListId(null);
        setLoadedLists(null);
        setLocalListsLoading(false);
        setLocalListsError(null);
        setLocalError(null);
        setSelectedLineKeys(new Set());
      }
    }
  }, [isNoPermission, visible]);

  useEffect(() => {
    if (!visible || isNoPermission || resolvedLines.length === 0) return;
    if (hasSeededSelectionRef.current) return;
    hasSeededSelectionRef.current = true;
    setSelectedLineKeys(new Set(resolvedLines.map((line) => line.key)));
  }, [isNoPermission, resolvedLines, visible]);

  const loadListsForBoard = useCallback(
    (nextBoardId: string) => {
      const handler = onLoadBoardListsRef.current;
      const version = listsRequestVersionRef.current + 1;
      listsRequestVersionRef.current = version;
      const identity = activeIdentityRef.current;

      setBoardId(nextBoardId);
      setListId(null);
      setLoadedLists(null);
      setLocalListsError(null);
      setLocalError(null);

      if (!handler) {
        setLocalListsLoading(false);
        return;
      }

      setLocalListsLoading(true);
      const isCurrent = () =>
        mountedRef.current &&
        visibleRef.current &&
        activeIdentityRef.current === identity &&
        listsRequestVersionRef.current === version;

      const applyLists = (nextLists: readonly NoteTaskListOption[] | void) => {
        if (!isCurrent()) return;
        setLocalListsLoading(false);
        if (!Array.isArray(nextLists)) return;
        setLoadedLists(nextLists);
        setListId(nextLists.length === 1 ? (nextLists[0]?.id ?? null) : null);
      };

      try {
        const result = handler(nextBoardId);
        if (
          result !== null &&
          result !== undefined &&
          typeof (result as PromiseLike<unknown>).then === 'function'
        ) {
          Promise.resolve(result).then(applyLists, (error: unknown) => {
            if (!isCurrent()) return;
            setLocalListsLoading(false);
            setLocalListsError(m.notesTaskLoadError);
            onActionErrorRef.current?.(error);
          });
        } else {
          applyLists(result as readonly NoteTaskListOption[] | void);
        }
      } catch (error: unknown) {
        if (!isCurrent()) return;
        setLocalListsLoading(false);
        setLocalListsError(m.notesTaskLoadError);
        onActionErrorRef.current?.(error);
      }
    },
    [m.notesTaskLoadError]
  );

  useEffect(() => {
    if (
      !visible ||
      isNoPermission ||
      status !== 'ready' ||
      boardId !== null ||
      boards.length !== 1
    ) {
      return;
    }
    const onlyBoard = boards[0];
    if (onlyBoard) loadListsForBoard(onlyBoard.id);
  }, [boardId, boards, isNoPermission, loadListsForBoard, status, visible]);

  const effectiveLists = useMemo<readonly NoteTaskListOption[]>(() => {
    if (isNoPermission || !boardId) return [];
    const source = loadedLists ?? lists ?? [];
    return source.filter(
      (item) => item.boardId === undefined || item.boardId === boardId
    );
  }, [boardId, isNoPermission, lists, loadedLists]);

  useEffect(() => {
    if (!visible || isNoPermission || !boardId) return;
    if (effectiveLists.length === 1 && listId === null) {
      setListId(effectiveLists[0]?.id ?? null);
    } else if (
      listId !== null &&
      !effectiveLists.some((item) => item.id === listId)
    ) {
      setListId(null);
    }
  }, [boardId, effectiveLists, isNoPermission, listId, visible]);

  const boardOptions = useMemo<readonly SelectOption[]>(
    () => boards.map((board) => ({ value: board.id, label: board.name })),
    [boards]
  );
  const listOptions = useMemo<readonly SelectOption[]>(
    () => effectiveLists.map((list) => ({ value: list.id, label: list.name })),
    [effectiveLists]
  );
  const selectedBoard = useMemo(
    () => boards.find((board) => board.id === boardId) ?? null,
    [boardId, boards]
  );
  const selectedList = useMemo(
    () => effectiveLists.find((list) => list.id === listId) ?? null,
    [effectiveLists, listId]
  );
  const pendingLines = useMemo(
    () =>
      selectPendingChecklistLines(
        resolvedLines,
        selectedLineKeys,
        createdLineKeys
      ),
    [createdLineKeys, resolvedLines, selectedLineKeys]
  );
  const orderedOutcomes = useMemo<readonly NoteTaskLineOutcome[]>(
    () =>
      resolvedLines
        .map((line) => outcomesByKey[line.key])
        .filter((item): item is NoteTaskLineOutcome => item !== undefined),
    [outcomesByKey, resolvedLines]
  );

  const createLock = useSubmitLock({ onError: onActionError });

  const handleToggleLine = (lineKey: string, nextChecked: boolean) => {
    if (createdLineKeysRef.current.has(lineKey) || createLock.isLocked) return;
    setSelectedLineKeys((prev) => {
      const next = new Set(prev);
      if (nextChecked) next.add(lineKey);
      else next.delete(lineKey);
      return next;
    });
  };

  const handleCreate = () => {
    if (
      isNoPermission ||
      locked ||
      offline ||
      !selectedBoard ||
      !selectedList ||
      createLock.isLocked
    ) {
      return;
    }
    const linesToCreate = selectPendingChecklistLines(
      resolvedLines,
      selectedLineKeys,
      createdLineKeysRef.current
    );
    if (linesToCreate.length === 0) return;

    const identity = activeIdentityRef.current;
    const targetBoard = selectedBoard;
    const targetList = selectedList;
    const preservedBody = preserveNoteLines(noteBody);
    setLocalError(null);

    const isCurrent = () =>
      mountedRef.current &&
      visibleRef.current &&
      activeIdentityRef.current === identity;

    createLock.run(async () => {
      const nextOutcomes: Record<string, NoteTaskLineOutcome> = {
        ...outcomesByKey,
      };
      const runResults: NoteTaskLineOutcome[] = [];

      for (const line of linesToCreate) {
        if (!isCurrent()) return;
        if (createdLineKeysRef.current.has(line.key)) continue;

        const payload: NoteTaskCreatePayload = {
          name: line.text,
          listId: targetList.id,
        };
        try {
          const created = await onCreateTask(payload, line);
          if (!isCurrent()) return;
          createdLineKeysRef.current.add(line.key);
          const outcome: NoteTaskLineOutcome = {
            lineKey: line.key,
            lineIndex: line.lineIndex,
            ...(line.start !== undefined ? { start: line.start } : {}),
            ...(line.length !== undefined ? { length: line.length } : {}),
            rawLine: line.rawLine,
            text: line.text,
            status: 'created',
            taskId: extractTaskId(created),
          };
          nextOutcomes[line.key] = outcome;
          runResults.push(outcome);
        } catch (error: unknown) {
          if (!isCurrent()) return;
          const outcome: NoteTaskLineOutcome = {
            lineKey: line.key,
            lineIndex: line.lineIndex,
            ...(line.start !== undefined ? { start: line.start } : {}),
            ...(line.length !== undefined ? { length: line.length } : {}),
            rawLine: line.rawLine,
            text: line.text,
            status: 'failed',
            errorMessage: m.notesTaskCreateError,
          };
          nextOutcomes[line.key] = outcome;
          runResults.push(outcome);
          onActionError?.(error);
        }
      }

      if (!isCurrent()) return;
      setCreatedLineKeys(new Set(createdLineKeysRef.current));
      setOutcomesByKey(nextOutcomes);
      setLastOutcomeDestination({
        boardName: targetBoard.name,
        listName: targetList.name,
      });
      if (runResults.some((item) => item.status === 'failed')) {
        setLocalError(m.notesTaskCreateError);
      }
      onComplete?.({
        boardId: targetBoard.id,
        boardName: targetBoard.name,
        listId: targetList.id,
        listName: targetList.name,
        results: runResults,
        noteBody: preservedBody,
      });
    });
  };

  const hasFailedOutcomes = orderedOutcomes.some(
    (item) => item.status === 'failed'
  );
  const canSubmit =
    !isNoPermission &&
    !offline &&
    !createLock.isLocked &&
    selectedBoard !== null &&
    selectedList !== null &&
    pendingLines.length > 0;

  const renderContent = () => {
    if (isNoPermission) {
      return (
        <EmptyState
          testID="note-task-conversion-no-permission"
          icon="lock-closed-outline"
          tone="gray"
          title={m.screenNoPermissionTitle}
          description={m.screenNoPermissionDescription}
        />
      );
    }
    if (status === 'loading') {
      return (
        <SkeletonRows
          testID="note-task-conversion-loading"
          count={3}
          loadingLabel={m.commonLoading}
        />
      );
    }
    if (status === 'error' && boards.length === 0) {
      return offline ? (
        <EmptyState
          testID="note-task-conversion-offline-empty"
          icon="cloud-offline-outline"
          tone="orange"
          title={m.screenOfflineTitle}
          description={m.screenOfflineDescription}
          actionLabel={onRetry ? m.commonRetry : undefined}
          onAction={onRetry}
        />
      ) : (
        <ErrorState
          testID="note-task-conversion-error"
          title={m.notesTaskLoadError}
          retryLabel={onRetry ? m.commonRetry : undefined}
          onRetry={onRetry}
        />
      );
    }
    if (status === 'empty' || resolvedLines.length === 0) {
      return (
        <EmptyState
          testID="note-task-conversion-no-lines"
          icon="checkbox-outline"
          tone="blue"
          title={m.notesSelectChecklistItem}
        />
      );
    }
    if (boards.length === 0) {
      return offline ? (
        <EmptyState
          testID="note-task-conversion-offline-empty"
          icon="cloud-offline-outline"
          tone="orange"
          title={m.screenOfflineTitle}
          description={m.screenOfflineDescription}
          actionLabel={onRetry ? m.commonRetry : undefined}
          onAction={onRetry}
        />
      ) : (
        <EmptyState
          testID="note-task-conversion-no-boards"
          icon="albums-outline"
          tone="gray"
          title={m.notesTaskNoBoards}
          actionLabel={onRetry ? m.commonRetry : undefined}
          onAction={onRetry}
        />
      );
    }

    return (
      <NoteTaskConversionForm
        locked={locked}
        replacesConvertedLines={replacesConvertedLines}
        lines={resolvedLines}
        pendingLines={pendingLines}
        selectedLineKeys={selectedLineKeys}
        createdLineKeys={createdLineKeys}
        boardId={boardId}
        listId={listId}
        boardOptions={boardOptions}
        listOptions={listOptions}
        selectedBoardName={selectedBoard?.name ?? null}
        selectedListName={selectedList?.name ?? null}
        listsLoading={listsLoading || localListsLoading}
        listsError={listsError ?? localListsError}
        outcomes={orderedOutcomes}
        outcomeDestination={lastOutcomeDestination}
        offline={offline}
        errorMessage={errorBanner ?? localError}
        busy={createLock.isLocked}
        locale={locale}
        onToggleLine={handleToggleLine}
        onSelectBoard={loadListsForBoard}
        onSelectList={setListId}
        onRetryLists={
          boardId && onLoadBoardLists
            ? () => loadListsForBoard(boardId)
            : undefined
        }
        onRetry={onRetry}
      />
    );
  };

  return (
    <Sheet
      testID="note-task-conversion-sheet"
      visible={visible}
      onClose={onClose}
      title={isNoPermission ? m.notesTitle : m.notesConvertToTask}
      closeLabel={m.commonClose}
      dismissDisabled={createLock.isLocked}
      footer={
        isNoPermission ||
        status === 'loading' ||
        status === 'empty' ||
        resolvedLines.length === 0 ||
        boards.length === 0 ? undefined : (
          <Button
            testID="note-task-create-submit"
            label={
              hasFailedOutcomes && pendingLines.length > 0
                ? m.notesTaskRetryFailed
                : m.notesCreateTask
            }
            loading={createLock.isLocked}
            disabled={!canSubmit}
            onPress={handleCreate}
            fullWidth
          />
        )
      }
    >
      {renderContent()}
    </Sheet>
  );
}
