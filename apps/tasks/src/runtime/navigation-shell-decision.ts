import { useOptionalTaskDialogContext } from '@tuturuuu/tasks-ui/tu-do/providers/task-dialog-provider';
import { useEffect, useSyncExternalStore } from 'react';

/**
 * How long, in page-load time, a settled decision covers later loads whose
 * flag read had not settled. It is measured between loads, never by a timer:
 * an unsettled load more than this after the last settled one is off. The
 * server's rule snapshot is itself up to a minute old.
 */
export const KEPT_DECISION_MS = 120_000;

/** Keys (actor and workspace pairs) whose newest decision this tab remembers. */
const MAX_RECORDS = 16;

/** One actor and workspace's newest settled decision and the loads seen. */
export interface ShellDecisionRecord {
  latest: boolean;
  /** Load time of the newest settled decision. */
  settledAt: number;
  /** Load time of the newest load observed, settled or not. */
  seenAt: number;
}

/**
 * The navigation shell mode this tab applies. `applied` follows the current
 * key's newest decision except while a task is open, so a flip never swaps
 * the open task's close, guard or history behaviour underneath it.
 */
export interface ShellDecisionState {
  key: string | null;
  applied: boolean;
  taskOpen: boolean;
  records: Readonly<Record<string, ShellDecisionRecord>>;
}

export const INITIAL_SHELL_DECISION: ShellDecisionState = {
  key: null,
  applied: false,
  taskOpen: false,
  records: {},
};

const NO_RECORD: ShellDecisionRecord = {
  latest: false,
  settledAt: Number.NEGATIVE_INFINITY,
  seenAt: Number.NEGATIVE_INFINITY,
};

/**
 * A key's record after a load made at `loadedAt` reports `decision`. A settled
 * decision older than the newest one (a preload or a cached Back entry shown
 * later) is refused; two settled loads with the same time and different
 * decisions settle off; an unsettled load keeps the newest decision until it
 * is more than `KEPT_DECISION_MS` newer, and an older unsettled load is
 * ignored.
 */
export function nextShellRecord(
  record: ShellDecisionRecord,
  decision: boolean | null,
  loadedAt: number
): ShellDecisionRecord {
  const seenAt = Math.max(record.seenAt, loadedAt);
  if (decision === null) {
    if (loadedAt <= record.seenAt) return record;
    const expired = loadedAt - record.settledAt > KEPT_DECISION_MS;
    return { ...record, latest: expired ? false : record.latest, seenAt };
  }
  if (loadedAt < record.settledAt) return { ...record, seenAt };
  if (loadedAt === record.settledAt)
    return { ...record, latest: record.latest && decision };
  return { latest: decision, settledAt: loadedAt, seenAt };
}

/**
 * The state after a page load for `key` (actor and workspace) reports
 * `decision`: true or false when the server's flag read settled in time, null
 * when it had not. Each key keeps its own record, so nothing carries across
 * actors or workspaces. Switching keys mounts a new dialog tree and applies
 * the key's decision at once; within a key, a change waits for the open task.
 */
export function observeShellDecision(
  state: ShellDecisionState,
  key: string,
  decision: boolean | null,
  loadedAt: number
): ShellDecisionState {
  const record = nextShellRecord(
    state.records[key] ?? NO_RECORD,
    decision,
    loadedAt
  );
  const switched = state.key !== key;
  const applied = switched || !state.taskOpen ? record.latest : state.applied;
  if (!switched && record === state.records[key] && applied === state.applied)
    return state;
  const { [key]: _previous, ...others } = state.records;
  const kept = Object.keys(others).slice(-(MAX_RECORDS - 1));
  return {
    key,
    applied,
    taskOpen: state.taskOpen,
    records: {
      ...Object.fromEntries(kept.map((other) => [other, others[other]])),
      [key]: record,
    },
  };
}

/** The state after the open task closes or opens. A deferred flip lands on close. */
export function reportShellTaskOpen(
  state: ShellDecisionState,
  taskOpen: boolean
): ShellDecisionState {
  if (state.taskOpen === taskOpen) return state;
  const latest = state.key ? state.records[state.key]?.latest : false;
  return {
    ...state,
    taskOpen,
    applied: taskOpen ? state.applied : !!latest,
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
