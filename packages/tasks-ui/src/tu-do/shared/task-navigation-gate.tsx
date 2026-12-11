'use client';

import {
  createContext,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useRef,
} from 'react';
import type { TaskUrlSnapshot } from './use-close-task-on-navigation';

/**
 * Decides whether the app may leave for `next` while a task is open. It runs
 * the task's guarded close and resolves false to keep the user on the page.
 */
export type TaskLeaveHandler = (
  next: TaskUrlSnapshot,
  currentPathname: string
) => Promise<boolean>;

const TaskNavigationGateContext =
  createContext<RefObject<TaskLeaveHandler | null> | null>(null);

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
  const handlerRef = useRef<TaskLeaveHandler | null>(null);
  return (
    <TaskNavigationGateContext.Provider value={handlerRef}>
      {children}
    </TaskNavigationGateContext.Provider>
  );
}

/** Registers the open task's leave decision with the nearest gate. */
export function useRegisterTaskLeaveHandler(handler: TaskLeaveHandler) {
  const handlerRef = useContext(TaskNavigationGateContext);
  useEffect(() => {
    if (!handlerRef) return;
    handlerRef.current = handler;
    return () => {
      if (handlerRef.current === handler) handlerRef.current = null;
    };
  }, [handler, handlerRef]);
}

/** For router adapters: resolves true when the app may leave for `next`. */
export function useConfirmTaskLeave(): TaskLeaveHandler {
  const handlerRef = useContext(TaskNavigationGateContext);
  return useCallback(
    async (next, currentPathname) =>
      handlerRef?.current ? handlerRef.current(next, currentPathname) : true,
    [handlerRef]
  );
}
