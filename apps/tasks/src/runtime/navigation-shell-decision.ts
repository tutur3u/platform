import { useOptionalTaskDialogContext } from '@tuturuuu/tasks-ui/tu-do/providers/task-dialog-provider';
import { useEffect, useSyncExternalStore } from 'react';

/**
 * How long a settled decision covers later page loads whose flag read had not
 * settled. Twice the server's snapshot TTL, so one slow refresh keeps the
 * mode while a run of them falls back to off.
 */
export const KEPT_DECISION_MS = 120_000;

/**
 * The navigation shell mode this tab applies for one actor in one workspace.
 * `latest` is the newest settled server decision; `applied` follows it except
 * while a task is open, so a flip never swaps the open task's close, guard or
 * history behaviour underneath it.
 */
export interface ShellDecisionState {
  key: string | null;
  applied: boolean;
  latest: boolean;
  settledAt: number;
  taskOpen: boolean;
}

export const INITIAL_SHELL_DECISION: ShellDecisionState = {
  key: null,
  applied: false,
  latest: false,
  settledAt: 0,
  taskOpen: false,
};

/**
 * The state after a page load for `key` reports `decision`: true or false
 * when the server's flag read settled in time, null when it had not. A new
 * actor or workspace starts from that load's decision alone, and an unsettled
 * first load is off.
 */
export function observeShellDecision(
  state: ShellDecisionState,
  key: string,
  decision: boolean | null,
  now: number
): ShellDecisionState {
  if (state.key !== key) {
    return {
      key,
      applied: decision === true,
      latest: decision === true,
      settledAt: decision === null ? 0 : now,
      taskOpen: false,
    };
  }
  const settled = decision !== null;
  const expired = !settled && now - state.settledAt >= KEPT_DECISION_MS;
  const latest = settled ? decision : expired ? false : state.latest;
  return {
    ...state,
    latest,
    settledAt: settled ? now : state.settledAt,
    applied: state.taskOpen ? state.applied : latest,
  };
}

/** The state after the open task closes or opens. A deferred flip lands on close. */
export function reportShellTaskOpen(
  state: ShellDecisionState,
  taskOpen: boolean
): ShellDecisionState {
  if (state.taskOpen === taskOpen) return state;
  return {
    ...state,
    taskOpen,
    applied: taskOpen ? state.applied : state.latest,
  };
}

let current = INITIAL_SHELL_DECISION;
const listeners = new Set<() => void>();

function setState(next: ShellDecisionState) {
  if (next === current) return;
  const changed = next.applied !== current.applied || next.key !== current.key;
  current = next;
  if (changed) for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getSnapshot = () => current;
// The server renders each request from its own decision, never from state a
// different request left behind.
const getServerSnapshot = () => INITIAL_SHELL_DECISION;

/** Test seam: forget this tab's decision. */
export function resetShellDecisionForTests() {
  current = INITIAL_SHELL_DECISION;
  listeners.clear();
}

/**
 * The navigation shell mode to render for a loaded workspace page. `loadedAt`
 * identifies the page load that reported `decision`. The render derives the
 * mode from the stored state without writing; the decision is recorded after
 * commit, so a discarded render leaves no trace.
 */
export function useAppliedNavigationShell(
  key: string | null,
  decision: boolean | null,
  loadedAt: number
) {
  const state = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  useEffect(() => {
    if (key) setState(observeShellDecision(current, key, decision, loadedAt));
  }, [key, decision, loadedAt]);
  if (!key) return false;
  return observeShellDecision(state, key, decision, loadedAt).applied;
}

/**
 * Reports whether a task is open in this workspace, so a decision that
 * arrives while it is open waits for it to close. Renders nothing.
 */
export function TaskOpenReporter() {
  const open = !!useOptionalTaskDialogContext()?.state.isOpen;
  useEffect(() => {
    setState(reportShellTaskOpen(current, open));
  }, [open]);
  useEffect(
    () => () => {
      setState(reportShellTaskOpen(current, false));
    },
    []
  );
  return null;
}
