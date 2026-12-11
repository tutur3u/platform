'use client';

import {
  createContext,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from 'react';
import type { TaskUrlSnapshot } from './use-close-task-on-navigation';

/** A navigation the router is about to commit, as its adapter sees it. */
export interface TaskLeaveRequest {
  /** The location the router is leaving, from the router, not the address bar. */
  previous: TaskUrlSnapshot;
  next: TaskUrlSnapshot;
  /** The destination remounts the workspace shell, and the editor with it. */
  remounts: boolean;
}

/**
 * The open task's side of the gate. `confirm` runs the task's guarded close
 * and resolves false to keep the user on the page.
 */
export interface TaskLeaveHandler {
  confirm: (request: TaskLeaveRequest) => Promise<boolean>;
  /** A task is open, so a navigation may need its decision. */
  isActive: () => boolean;
}

interface TaskNavigationGateRefs {
  handler: RefObject<TaskLeaveHandler | null>;
  /** The open editor's check for edits a document unload would lose. */
  unsaved: RefObject<(() => boolean) | null>;
}

const TaskNavigationGateContext = createContext<TaskNavigationGateRefs | null>(
  null
);

function useRegisterRef<T>(
  ref: RefObject<T | null> | undefined,
  value: T | null
) {
  useEffect(() => {
    if (!ref || value === null) return;
    ref.current = value;
    return () => {
      if (ref.current === value) ref.current = null;
    };
  }, [ref, value]);
}

/**
 * Connects the task dialog to a router's navigation blocker. The router
 * adapter (outside this framework-independent package) asks before a route
 * commits, so the open task and its recovery UI are still mounted while it
 * saves or declines.
 */
export function TaskNavigationGateProvider({
  children,
}: {
  children: ReactNode;
}) {
  const handler = useRef<TaskLeaveHandler | null>(null);
  const unsaved = useRef<(() => boolean) | null>(null);
  const refs = useMemo(() => ({ handler, unsaved }), []);
  return (
    <TaskNavigationGateContext.Provider value={refs}>
      {children}
    </TaskNavigationGateContext.Provider>
  );
}

/** Registers the open task's leave decision with the nearest gate. */
export function useRegisterTaskLeaveHandler(handler: TaskLeaveHandler | null) {
  useRegisterRef(useContext(TaskNavigationGateContext)?.handler, handler);
}

/** Registers the open editor's unsaved-edit check with the nearest gate. */
export function useRegisterTaskUnsavedCheck(check: (() => boolean) | null) {
  useRegisterRef(useContext(TaskNavigationGateContext)?.unsaved, check);
}

/** For router adapters: the gate's view of the open task, if any. */
export function useTaskNavigationGate() {
  const refs = useContext(TaskNavigationGateContext);
  const confirm = useCallback(
    async (request: TaskLeaveRequest) =>
      refs?.handler.current ? refs.handler.current.confirm(request) : true,
    [refs]
  );
  return useMemo(
    () => ({
      confirm,
      isActive: () => !!refs?.handler.current?.isActive(),
      hasUnsavedWork: () =>
        !!refs?.handler.current?.isActive() && !!refs.unsaved.current?.(),
    }),
    [confirm, refs]
  );
}

/** For router adapters: resolves true when the app may leave. */
export function useConfirmTaskLeave() {
  return useTaskNavigationGate().confirm;
}
