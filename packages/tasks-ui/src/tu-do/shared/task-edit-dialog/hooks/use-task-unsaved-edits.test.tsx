import type { JSONContent } from '@tiptap/react';
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import {
  TaskNavigationGateProvider,
  type TaskLeaveHandler,
  useRegisterTaskLeaveHandler,
  useTaskNavigationGate,
} from '../../task-navigation-gate';
import { useTaskUnsavedEdits } from './use-task-unsaved-edits';

const emptyDraft = {
  name: '',
  description: null as JSONContent | null,
  selectedProjects: [] as string[],
};
const typedDescription: JSONContent = {
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Notes' }] }],
};
const activeHandler: TaskLeaveHandler = {
  confirm: async () => true,
  isActive: () => true,
};

function setup({
  enabled = true,
  pending = null as JSONContent | null,
}: {
  enabled?: boolean;
  pending?: JSONContent | null;
} = {}) {
  const form = { current: { ...emptyDraft } };
  const flushEditorPendingRef = {
    current: () => pending ?? form.current.description,
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <TaskNavigationGateProvider>{children}</TaskNavigationGateProvider>
  );
  const { result } = renderHook(
    () => {
      useRegisterTaskLeaveHandler(activeHandler);
      return {
        edits: useTaskUnsavedEdits({
          enabled,
          isOpen: true,
          isCreateMode: true,
          hasUnsavedChanges: false,
          getFormState: () => form.current,
          pendingNameRef: { current: null },
          hasUnsavedDescriptionChanges: () => false,
          flushEditorPendingRef,
        }),
        gate: useTaskNavigationGate(),
      };
    },
    { wrapper }
  );
  return { form, result };
}

describe('useTaskUnsavedEdits', () => {
  it('counts a new task description still inside the editor debounce', () => {
    const { result } = setup({ pending: typedDescription });

    expect(result.current.edits.hasCreateDraftChanges()).toBe(true);
    expect(result.current.gate.hasUnsavedWork()).toBe(true);
  });

  it('counts a project-only new task draft', () => {
    const { form, result } = setup();
    expect(result.current.edits.hasCreateDraftChanges()).toBe(false);

    form.current = { ...emptyDraft, selectedProjects: ['project-1'] };

    expect(result.current.edits.hasCreateDraftChanges()).toBe(true);
  });

  it('leaves an untouched new task clean', () => {
    const { result } = setup();

    expect(result.current.edits.hasCreateDraftChanges()).toBe(false);
    expect(result.current.gate.hasUnsavedWork()).toBe(false);
  });

  it('registers no unload check with the navigation shell off', () => {
    const { result } = setup({ enabled: false, pending: typedDescription });

    expect(result.current.gate.hasUnsavedWork()).toBe(false);
  });
});
