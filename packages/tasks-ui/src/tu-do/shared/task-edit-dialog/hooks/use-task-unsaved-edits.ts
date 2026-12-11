'use client';

import { type RefObject, useCallback, useRef } from 'react';
import { useRegisterTaskUnsavedCheck } from '../../task-navigation-gate';
import { hasDraftContent } from '../utils';

/** Draft fields that change detection does not compare. */
const UNTRACKED_DRAFT_FIELDS = [
  'selectedProjects',
  'totalDuration',
  'isSplittable',
  'minSplitDurationMinutes',
  'maxSplitDurationMinutes',
  'calendarHours',
  'autoSchedule',
] as const;

function untrackedDraftKey(state: Record<string, unknown>) {
  return JSON.stringify(UNTRACKED_DRAFT_FIELDS.map((field) => state[field]));
}

/**
 * What the open editor still holds unsaved.
 *
 * - `hasCreateDraftChanges`: create work worth a local draft that differs
 *   from what the dialog opened with, in any draft field (projects and
 *   scheduling included).
 * - `hasUnsavedEdits`: a pending rename or description edit, rechecked after
 *   a close's saves since the user can keep typing while they are out.
 *
 * Their union is registered with the navigation gate, which asks before a
 * document unload.
 */
export function useTaskUnsavedEdits({
  isOpen,
  isCreateMode,
  hasUnsavedChanges,
  getFormState,
  pendingNameRef,
  hasUnsavedDescriptionChanges,
}: {
  isOpen: boolean;
  isCreateMode: boolean;
  hasUnsavedChanges: boolean;
  getFormState: () => object;
  pendingNameRef: RefObject<string | null>;
  hasUnsavedDescriptionChanges: () => boolean;
}) {
  const changesRef = useRef(hasUnsavedChanges);
  changesRef.current = hasUnsavedChanges;
  const baselineRef = useRef<string | null>(null);
  if (!isOpen || !isCreateMode) baselineRef.current = null;
  else
    baselineRef.current ??= untrackedDraftKey(
      getFormState() as Record<string, unknown>
    );

  const hasCreateDraftChanges = useCallback(() => {
    const state = getFormState() as Record<string, unknown>;
    return (
      hasDraftContent(state) &&
      (changesRef.current || untrackedDraftKey(state) !== baselineRef.current)
    );
  }, [getFormState]);

  const hasUnsavedEdits = useCallback(
    () => !!pendingNameRef.current || hasUnsavedDescriptionChanges(),
    [hasUnsavedDescriptionChanges, pendingNameRef]
  );

  const hasUnsavedWork = useCallback(
    () =>
      isOpen &&
      ((isCreateMode && hasCreateDraftChanges()) || hasUnsavedEdits()),
    [hasCreateDraftChanges, hasUnsavedEdits, isCreateMode, isOpen]
  );
  useRegisterTaskUnsavedCheck(hasUnsavedWork);

  return { hasCreateDraftChanges, hasUnsavedEdits };
}
