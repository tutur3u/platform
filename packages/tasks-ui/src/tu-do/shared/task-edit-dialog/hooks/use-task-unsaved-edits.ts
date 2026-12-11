'use client';

import type { JSONContent } from '@tiptap/react';
import { type RefObject, useCallback, useRef } from 'react';
import { useRegisterTaskUnsavedCheck } from '../../task-navigation-gate';
import { hasDraftContent } from '../utils';

function draftKey(state: Record<string, unknown>) {
  return JSON.stringify(state);
}

/**
 * What the open editor still holds unsaved, for the navigation shell.
 *
 * - `hasCreateDraftChanges`: create work worth a local draft that differs
 *   from what the dialog opened with, in any draft field. It reads the
 *   editor's pending content first, so a description typed inside the
 *   editor's debounce counts.
 * - `hasUnsavedEdits`: a pending rename or description edit, rechecked after
 *   a close's saves since the user can keep typing while they are out.
 *
 * With `enabled`, their union is registered with the navigation gate, which
 * asks before a document unload.
 */
export function useTaskUnsavedEdits({
  enabled,
  isOpen,
  isCreateMode,
  hasUnsavedChanges,
  getFormState,
  pendingNameRef,
  hasUnsavedDescriptionChanges,
  flushEditorPendingRef,
}: {
  enabled: boolean;
  isOpen: boolean;
  isCreateMode: boolean;
  hasUnsavedChanges: boolean;
  getFormState: () => object;
  pendingNameRef: RefObject<string | null>;
  hasUnsavedDescriptionChanges: () => boolean;
  flushEditorPendingRef?: RefObject<(() => JSONContent | null) | undefined>;
}) {
  const changesRef = useRef(hasUnsavedChanges);
  changesRef.current = hasUnsavedChanges;
  const baselineRef = useRef<string | null>(null);
  if (!isOpen || !isCreateMode) baselineRef.current = null;
  else
    baselineRef.current ??= draftKey(getFormState() as Record<string, unknown>);

  const hasCreateDraftChanges = useCallback(() => {
    const state = getFormState() as Record<string, unknown>;
    const flush = flushEditorPendingRef?.current;
    const merged = flush ? { ...state, description: flush() } : state;
    return (
      hasDraftContent(merged) &&
      (changesRef.current || draftKey(merged) !== baselineRef.current)
    );
  }, [flushEditorPendingRef, getFormState]);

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
  useRegisterTaskUnsavedCheck(enabled ? hasUnsavedWork : null);

  return { hasCreateDraftChanges, hasUnsavedEdits };
}
