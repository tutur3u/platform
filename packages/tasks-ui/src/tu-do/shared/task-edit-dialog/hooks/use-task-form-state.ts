import type { JSONContent } from '@tiptap/react';
import type { TaskPriority } from '@tuturuuu/types/primitives/Priority';
import type { CalendarHoursType, Task } from '@tuturuuu/types/primitives/Task';
import { useCallback, useEffect, useRef, useState } from 'react';
import { DRAFT_SAVE_DEBOUNCE_MS } from '../constants';
import type { TaskFormState, WorkspaceTaskLabel } from '../types';
import {
  clearDraft,
  getDescriptionContent,
  getDraftStorageKey,
  hasDraftContent,
  loadDraft,
  saveDraft,
} from '../utils';
import { registerPendingTaskDraftSaveCancellation } from './task-draft-save-session';

interface UseTaskFormStateProps {
  task?: Task;
  boardId: string;
  draftId?: string;
  isOpen: boolean;
  isCreateMode: boolean;
  isSaving: boolean;
  /**
   * Writes a pending draft when the editor unmounts or the page is hidden
   * (navigation shell). Off, a pending draft write is dropped with the editor.
   */
  keepDraftOnLeave?: boolean;
  /**
   * The rich-text editor's latest content, flushed on read. A hidden page
   * writes the draft with it, so text still inside the editor's debounce is
   * kept (navigation shell).
   */
  readEditorDescription?: () => JSONContent | null | undefined;
}

/** The stored draft fields for a form state. */
function draftRecord(state: TaskFormState) {
  return {
    name: (state.name || '').trim(),
    description: state.description,
    priority: state.priority,
    startDate: state.startDate?.toISOString() || null,
    endDate: state.endDate?.toISOString() || null,
    selectedListId: state.selectedListId,
    estimationPoints: state.estimationPoints ?? null,
    selectedLabels: state.selectedLabels,
    selectedAssignees: state.selectedAssignees,
    selectedProjects: state.selectedProjects,
    totalDuration: state.totalDuration,
    isSplittable: state.isSplittable,
    minSplitDurationMinutes: state.minSplitDurationMinutes,
    maxSplitDurationMinutes: state.maxSplitDurationMinutes,
    calendarHours: state.calendarHours,
    autoSchedule: state.autoSchedule,
  };
}

export function useTaskFormState({
  task,
  boardId,
  draftId,
  isOpen,
  isCreateMode,
  isSaving,
  keepDraftOnLeave = false,
  readEditorDescription,
}: UseTaskFormStateProps) {
  // Core form state
  const [name, setName] = useState(task?.name || '');
  const [description, setDescription] = useState<JSONContent | null>(() =>
    task?.description ? getDescriptionContent(task.description) : null
  );
  const [priority, setPriority] = useState<TaskPriority | null>(
    task?.priority || null
  );
  const [startDate, setStartDate] = useState<Date | undefined>(
    task?.start_date ? new Date(task.start_date) : undefined
  );
  const [endDate, setEndDate] = useState<Date | undefined>(
    task?.end_date ? new Date(task.end_date) : undefined
  );
  const [selectedListId, setSelectedListId] = useState<string>(
    task?.list_id || ''
  );
  const [estimationPoints, setEstimationPoints] = useState<
    number | null | undefined
  >(task?.estimation_points ?? null);
  const [selectedLabels, setSelectedLabels] = useState<WorkspaceTaskLabel[]>(
    task?.labels || []
  );
  const [selectedAssignees, setSelectedAssignees] = useState<any[]>(
    task?.assignees || []
  );
  const [selectedProjects, setSelectedProjects] = useState<any[]>(
    task?.projects || []
  );

  // Scheduling fields
  const [totalDuration, setTotalDuration] = useState<number | null>(
    (task as any)?.total_duration ?? null
  );
  const [isSplittable, setIsSplittable] = useState<boolean>(
    (task as any)?.is_splittable ?? false
  );
  const [minSplitDurationMinutes, setMinSplitDurationMinutes] = useState<
    number | null
  >((task as any)?.min_split_duration_minutes ?? null);
  const [maxSplitDurationMinutes, setMaxSplitDurationMinutes] = useState<
    number | null
  >((task as any)?.max_split_duration_minutes ?? null);
  const [calendarHours, setCalendarHours] = useState<CalendarHoursType | null>(
    (task as any)?.calendar_hours ?? null
  );
  const [autoSchedule, setAutoSchedule] = useState<boolean>(
    (task as any)?.auto_schedule ?? false
  );

  // Draft state
  const [hasDraft, setHasDraft] = useState(false);
  const draftSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftStorageKey = getDraftStorageKey(boardId, draftId);
  const skipDraftSaveRef = useRef(false);
  const unmountingRef = useRef(false);
  /** The scheduled draft write, run early when the page is left. */
  const pendingDraftSaveRef = useRef<(() => void) | null>(null);
  /** Writes the draft from the latest form and editor state at once. */
  const writeLatestDraftRef = useRef<() => void>(() => {});

  // Declared before the draft save so its cleanup sees the unmount first.
  useEffect(() => {
    unmountingRef.current = false;
    if (!keepDraftOnLeave) return;
    const saveNow = () => writeLatestDraftRef.current();
    window.addEventListener('pagehide', saveNow);
    return () => {
      unmountingRef.current = true;
      window.removeEventListener('pagehide', saveNow);
    };
  }, [keepDraftOnLeave]);

  useEffect(
    () =>
      registerPendingTaskDraftSaveCancellation(draftStorageKey, () => {
        if (draftSaveTimerRef.current) clearTimeout(draftSaveTimerRef.current);
        draftSaveTimerRef.current = null;
        pendingDraftSaveRef.current = null;
        skipDraftSaveRef.current = true;
      }),
    [draftStorageKey]
  );

  // Get current form state
  const getFormState = useCallback(
    (): TaskFormState => ({
      name,
      description,
      priority,
      startDate,
      endDate,
      selectedListId,
      estimationPoints,
      selectedLabels,
      selectedAssignees,
      selectedProjects,
      totalDuration,
      isSplittable,
      minSplitDurationMinutes,
      maxSplitDurationMinutes,
      calendarHours,
      autoSchedule,
    }),
    [
      name,
      description,
      priority,
      startDate,
      endDate,
      selectedListId,
      estimationPoints,
      selectedLabels,
      selectedAssignees,
      selectedProjects,
      totalDuration,
      isSplittable,
      minSplitDurationMinutes,
      maxSplitDurationMinutes,
      calendarHours,
      autoSchedule,
    ]
  );

  // Reset form state
  const resetFormState = useCallback((newTask?: Task) => {
    const legacyScheduling = newTask as any;
    setName(newTask?.name || '');
    setDescription(getDescriptionContent(newTask?.description) || null);
    setPriority(newTask?.priority || null);
    setStartDate(
      newTask?.start_date ? new Date(newTask.start_date) : undefined
    );
    setEndDate(newTask?.end_date ? new Date(newTask.end_date) : undefined);
    setSelectedListId(newTask?.list_id || '');
    setEstimationPoints(newTask?.estimation_points ?? null);
    setSelectedLabels(newTask?.labels || []);
    setSelectedAssignees(newTask?.assignees || []);
    setSelectedProjects(newTask?.projects || []);
    // Reset scheduling fields
    setTotalDuration(legacyScheduling?.total_duration ?? null);
    setIsSplittable(legacyScheduling?.is_splittable ?? false);
    setMinSplitDurationMinutes(
      legacyScheduling?.min_split_duration_minutes ?? null
    );
    setMaxSplitDurationMinutes(
      legacyScheduling?.max_split_duration_minutes ?? null
    );
    setCalendarHours(legacyScheduling?.calendar_hours ?? null);
    setAutoSchedule(legacyScheduling?.auto_schedule ?? false);
  }, []);

  // Load draft when opening in create mode
  useEffect(() => {
    if (!isOpen || !isCreateMode) return;

    skipDraftSaveRef.current = true;
    const draft = loadDraft(draftStorageKey);
    if (!draft || !hasDraftContent(draft)) {
      clearDraft(draftStorageKey);
      return;
    }

    if (typeof draft.name === 'string') setName(draft.name);
    if (draft.description != null) {
      try {
        const maybeString = draft.description as any;
        const parsed =
          typeof maybeString === 'string'
            ? JSON.parse(maybeString)
            : maybeString;
        setDescription(parsed);
      } catch {
        setDescription(null);
      }
    }
    if (draft.priority === null || typeof draft.priority === 'string') {
      setPriority(draft.priority as TaskPriority | null);
    }
    if (draft.startDate) setStartDate(new Date(draft.startDate));
    if (draft.endDate) setEndDate(new Date(draft.endDate));
    if (typeof draft.selectedListId === 'string')
      setSelectedListId(draft.selectedListId);
    if (
      draft.estimationPoints === null ||
      typeof draft.estimationPoints === 'number'
    ) {
      setEstimationPoints(draft.estimationPoints as number | null);
    }
    if (Array.isArray(draft.selectedLabels))
      setSelectedLabels(draft.selectedLabels);
    if (Array.isArray(draft.selectedAssignees))
      setSelectedAssignees(draft.selectedAssignees);
    if (Array.isArray(draft.selectedProjects))
      setSelectedProjects(draft.selectedProjects);
    if (typeof draft.totalDuration === 'number' || draft.totalDuration === null)
      setTotalDuration(draft.totalDuration);
    if (typeof draft.isSplittable === 'boolean')
      setIsSplittable(draft.isSplittable);
    if (
      typeof draft.minSplitDurationMinutes === 'number' ||
      draft.minSplitDurationMinutes === null
    )
      setMinSplitDurationMinutes(draft.minSplitDurationMinutes);
    if (
      typeof draft.maxSplitDurationMinutes === 'number' ||
      draft.maxSplitDurationMinutes === null
    )
      setMaxSplitDurationMinutes(draft.maxSplitDurationMinutes);
    if (
      ['work_hours', 'personal_hours', 'meeting_hours'].includes(
        draft.calendarHours
      ) ||
      draft.calendarHours === null
    )
      setCalendarHours(draft.calendarHours);
    if (typeof draft.autoSchedule === 'boolean')
      setAutoSchedule(draft.autoSchedule);
    setHasDraft(true);
  }, [isOpen, isCreateMode, draftStorageKey]);

  writeLatestDraftRef.current = () => {
    if (!isOpen || !isCreateMode || isSaving) return;
    const latest = readEditorDescription?.();
    const state = getFormState();
    const current =
      latest === undefined ? state : { ...state, description: latest };
    if (!pendingDraftSaveRef.current && latest === undefined) return;
    if (draftSaveTimerRef.current) clearTimeout(draftSaveTimerRef.current);
    draftSaveTimerRef.current = null;
    pendingDraftSaveRef.current = null;
    if (!hasDraftContent(current)) return;
    saveDraft(draftStorageKey, {
      ...loadDraft(draftStorageKey),
      ...draftRecord(current),
    });
  };

  // Debounced save draft while editing in create mode
  useEffect(() => {
    if (!isOpen || !isCreateMode || isSaving) return;
    if (skipDraftSaveRef.current) {
      skipDraftSaveRef.current = false;
      return;
    }

    const hasAny = hasDraftContent(getFormState());

    if (!hasAny) {
      clearDraft(draftStorageKey);
      setHasDraft(false);
      return;
    }

    if (draftSaveTimerRef.current) clearTimeout(draftSaveTimerRef.current);

    const save = () => {
      if (draftSaveTimerRef.current) clearTimeout(draftSaveTimerRef.current);
      draftSaveTimerRef.current = null;
      pendingDraftSaveRef.current = null;
      const toSave = {
        ...loadDraft(draftStorageKey),
        name: (name || '').trim(),
        description,
        priority,
        startDate: startDate?.toISOString() || null,
        endDate: endDate?.toISOString() || null,
        selectedListId,
        estimationPoints: estimationPoints ?? null,
        selectedLabels,
        selectedAssignees,
        selectedProjects,
        totalDuration,
        isSplittable,
        minSplitDurationMinutes,
        maxSplitDurationMinutes,
        calendarHours,
        autoSchedule,
      };
      saveDraft(draftStorageKey, toSave);
      if (!unmountingRef.current) setHasDraft(true);
    };
    draftSaveTimerRef.current = setTimeout(save, DRAFT_SAVE_DEBOUNCE_MS);
    pendingDraftSaveRef.current = save;

    return () => {
      pendingDraftSaveRef.current = null;
      if (!draftSaveTimerRef.current) return;
      clearTimeout(draftSaveTimerRef.current);
      draftSaveTimerRef.current = null;
      // An unmount (a route that leaves the workspace) keeps the last edit.
      if (unmountingRef.current) save();
    };
  }, [
    isOpen,
    isCreateMode,
    isSaving,
    getFormState,
    draftStorageKey,
    name,
    description,
    priority,
    startDate,
    endDate,
    selectedListId,
    estimationPoints,
    selectedLabels,
    selectedAssignees,
    selectedProjects,
    totalDuration,
    isSplittable,
    minSplitDurationMinutes,
    maxSplitDurationMinutes,
    calendarHours,
    autoSchedule,
  ]);

  const clearDraftState = useCallback(() => {
    if (draftSaveTimerRef.current) clearTimeout(draftSaveTimerRef.current);
    draftSaveTimerRef.current = null;
    pendingDraftSaveRef.current = null;
    clearDraft(draftStorageKey);
    setHasDraft(false);
    resetFormState();
  }, [draftStorageKey, resetFormState]);

  return {
    // State
    name,
    description,
    priority,
    startDate,
    endDate,
    selectedListId,
    estimationPoints,
    selectedLabels,
    selectedAssignees,
    selectedProjects,
    hasDraft,
    // Scheduling state
    totalDuration,
    isSplittable,
    minSplitDurationMinutes,
    maxSplitDurationMinutes,
    calendarHours,
    autoSchedule,

    // Setters
    setName,
    setDescription,
    setPriority,
    setStartDate,
    setEndDate,
    setSelectedListId,
    setEstimationPoints,
    setSelectedLabels,
    setSelectedAssignees,
    setSelectedProjects,
    // Scheduling setters
    setTotalDuration,
    setIsSplittable,
    setMinSplitDurationMinutes,
    setMaxSplitDurationMinutes,
    setCalendarHours,
    setAutoSchedule,

    // Helpers
    getFormState,
    resetFormState,
    clearDraftState,
  };
}
