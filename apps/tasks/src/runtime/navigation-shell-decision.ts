import { useOptionalTaskDialogContext } from '@tuturuuu/tasks-ui/tu-do/providers/task-dialog-provider';
import { useEffect, useSyncExternalStore } from 'react';

/**
 * How long a settled decision covers later loads whose flag read had not
 * settled, in elapsed time between loads (not wall-clock time). It is checked
 * only when a load arrives, never by a timer: an unsettled load more than
 * this after the load that settled the decision is off. The server's rule
 * snapshot is itself up to a minute old.
 */
export const KEPT_DECISION_MS = 120_000;

/** Keys (actor and workspace pairs) whose newest decision this tab remembers. */
export const MAX_RECORDS = 16;

/**
 * When a page load started in this tab: `order` counts loads in the order they
 * started, and `at` is elapsed monotonic time in milliseconds. Neither moves
 * with the wall clock, so a clock set back cannot make a new load look old.
 */
export interface LoadStamp {
  order: number;
  at: number;
}

/** One actor and workspace's newest settled decision and the loads seen. */
export interface ShellDecisionRecord {
  latest: boolean;
  /** Order of the load that settled `latest`. */
  settledOrder: number;
  /** Elapsed time of that load. */
  settledAt: number;
  /** Order of the newest load observed, settled or not. */
  seenOrder: number;
}

/**
 * The navigation shell mode this tab applies. `applied` follows the current
 * key's newest decision except while a task is open, so a flip never swaps
 * the open task's close, guard or history behaviour underneath it.
 * `evictedOrder` is the newest load any evicted record had seen: a key with
 * no record cannot prove a cached load that old is current, so its "on" is
 * refused.
 */
export interface ShellDecisionState {
  key: string | null;
  applied: boolean;
  taskOpen: boolean;
  records: Readonly<Record<string, ShellDecisionRecord>>;
  evictedOrder: number;
}

export const INITIAL_SHELL_DECISION: ShellDecisionState = {
  key: null,
  applied: false,
  taskOpen: false,
  records: {},
  evictedOrder: Number.NEGATIVE_INFINITY,
};

const NO_RECORD: ShellDecisionRecord = {
  latest: false,
  settledOrder: Number.NEGATIVE_INFINITY,
  settledAt: Number.NEGATIVE_INFINITY,
  seenOrder: Number.NEGATIVE_INFINITY,
};

/**
 * A key's record after the load stamped `load` reports `decision`. A settled
 * decision from a load older than the one that settled the record (a preload
 * or a cached Back entry shown later) is refused; the same load reported
 * again with a different decision settles off; an unsettled load keeps the
 * newest decision until it is more than `KEPT_DECISION_MS` later, and an
 * older unsettled load is ignored.
 */
export function nextShellRecord(
  record: ShellDecisionRecord,
  decision: boolean | null,
  load: LoadStamp
): ShellDecisionRecord {
  const seenOrder = Math.max(record.seenOrder, load.order);
  if (decision === null) {
    if (load.order <= record.seenOrder) return record;
    const expired = load.at - record.settledAt > KEPT_DECISION_MS;
    return { ...record, latest: expired ? false : record.latest, seenOrder };
  }
  if (load.order < record.settledOrder) return { ...record, seenOrder };
  if (load.order === record.settledOrder)
    return { ...record, latest: record.latest && decision };
  return {
    latest: decision,
    settledOrder: load.order,
    settledAt: load.at,
    seenOrder,
  };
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
  load: LoadStamp
): ShellDecisionState {
  const known = state.records[key];
  // Without a record, a cached "on" no newer than an evicted record's loads
  // cannot be told apart from one that record had already refused.
  const refused =
    !known && decision === true && load.order <= state.evictedOrder;
  const record = nextShellRecord(
    known ?? NO_RECORD,
    refused ? false : decision,
    load
  );
  const switched = state.key !== key;
  const applied = switched || !state.taskOpen ? record.latest : state.applied;
  if (!switched && record === known && applied === state.applied) return state;
  const { [key]: _previous, ...others } = state.records;
  const keys = Object.keys(others);
  const evicted = keys.slice(0, Math.max(0, keys.length - (MAX_RECORDS - 1)));
  const kept = keys.slice(evicted.length);
  return {
    key,
    applied,
    taskOpen: state.taskOpen,
    records: {
      ...Object.fromEntries(kept.map((other) => [other, others[other]])),
      [key]: record,
    },
    evictedOrder: evicted.reduce(
      (newest, other) => Math.max(newest, others[other]?.seenOrder ?? newest),
      state.evictedOrder
    ),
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

let loadsStarted = 0;

/**
 * Stamps a page load as it starts. Call it once per load, in the browser,
 * before the load's reads begin.
 */
export function stampPageLoad(): LoadStamp {
  loadsStarted += 1;
  return { order: loadsStarted, at: performance.now() };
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
  loadsStarted = 0;
  listeners.clear();
}

/**
 * The navigation shell mode to render for a loaded workspace page. `load`
 * is the stamp of the page load that reported `decision`. The render derives the
 * mode from the stored state without writing; the decision is recorded after
 * commit, so a discarded render leaves no trace.
 */
export function useAppliedNavigationShell(
  key: string | null,
  decision: boolean | null,
  load: LoadStamp
) {
  const state = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const { order, at } = load;
  useEffect(() => {
    if (key)
      setState(observeShellDecision(current, key, decision, { order, at }));
  }, [key, decision, order, at]);
  if (!key) return false;
  return observeShellDecision(state, key, decision, { order, at }).applied;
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
