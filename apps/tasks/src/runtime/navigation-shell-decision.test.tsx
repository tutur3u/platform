import { act, cleanup, render, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  INITIAL_SHELL_DECISION,
  KEPT_DECISION_MS,
  MAX_RECORDS,
  observeShellDecision,
  reportShellTaskOpen,
  resetShellDecisionForTests,
  stampPageLoad,
  TaskOpenReporter,
  useAppliedNavigationShell,
} from './navigation-shell-decision';

const dialog = vi.hoisted(() => ({ isOpen: false }));
vi.mock('@tuturuuu/tasks-ui/tu-do/providers/task-dialog-provider', () => ({
  useOptionalTaskDialogContext: () => ({ state: { isOpen: dialog.isOpen } }),
}));

const A = 'actor-1:workspace-1';

/** A load stamp whose order, elapsed time and wall clock are all `n`. */
const stamp = (n: number) => ({ order: n, at: n, wall: n });
const at = stamp;

function loads(
  steps: [key: string, decision: boolean | null, at: number][],
  start = INITIAL_SHELL_DECISION
) {
  let state = start;
  return steps.map(
    ([key, decision, at]) =>
      (state = observeShellDecision(state, key, decision, stamp(at)))
  );
}

describe('observeShellDecision', () => {
  it('stays off when the flag is off or never settles (off parity)', () => {
    const states = loads([
      [A, null, 0],
      [A, false, 1],
      [A, null, 2],
    ]);
    expect(states.map((s) => s.applied)).toEqual([false, false, false]);
  });

  it('follows settled decisions in both directions with no task open', () => {
    const states = loads([
      [A, true, 0],
      [A, false, 1],
      [A, true, 2],
    ]);
    expect(states.map((s) => s.applied)).toEqual([true, false, true]);
  });

  it('keeps the last decision through cold, expired or stalled reads', () => {
    const states = loads([
      [A, true, 0],
      [A, null, 1_000],
      [A, null, KEPT_DECISION_MS - 1],
    ]);
    expect(states.map((s) => s.applied)).toEqual([true, true, true]);
  });

  it('falls back to off once unsettled reads outlast the kept window', () => {
    const [, expired] = loads([
      [A, true, 0],
      [A, null, KEPT_DECISION_MS + 1],
    ]);
    expect(expired?.applied).toBe(false);
  });

  it('refuses a settled load older than the newest one (preload or cached Back after revocation)', () => {
    const states = loads([
      [A, true, 10],
      [A, false, 20],
      [A, true, 15],
    ]);
    expect(states.map((s) => s.applied)).toEqual([true, false, false]);
  });

  it('settles off when two loads with the same time disagree', () => {
    expect(
      loads([
        [A, true, 10],
        [A, false, 10],
      ]).at(-1)?.applied
    ).toBe(false);
    expect(
      loads([
        [A, false, 10],
        [A, true, 10],
      ]).at(-1)?.applied
    ).toBe(false);
  });

  it('ignores an unsettled load older than the newest load seen', () => {
    const states = loads([
      [A, true, 0],
      [A, null, KEPT_DECISION_MS + 10],
      [A, null, 5],
    ]);
    expect(states.map((s) => s.applied)).toEqual([true, false, false]);
  });

  it('refuses a stale load while a flip is deferred for an open task', () => {
    let state = observeShellDecision(INITIAL_SHELL_DECISION, A, true, at(0));
    state = reportShellTaskOpen(state, true);
    state = observeShellDecision(state, A, false, at(20));
    state = observeShellDecision(state, A, true, at(15));
    expect(state.applied).toBe(true);
    state = reportShellTaskOpen(state, false);
    expect(state.applied).toBe(false);
  });

  it('applies a new workspace at once with a ?task= open, then defers within it', () => {
    const B = 'actor-1:workspace-2';
    let state = observeShellDecision(INITIAL_SHELL_DECISION, A, false, at(0));
    state = reportShellTaskOpen(state, true);
    state = observeShellDecision(state, B, true, at(10));
    expect(state).toMatchObject({ key: B, applied: true, taskOpen: true });
    state = observeShellDecision(state, B, false, at(20));
    expect(state.applied).toBe(true);
    state = reportShellTaskOpen(state, false);
    expect(state.applied).toBe(false);
  });

  it("keeps each workspace's newest decision when switching back to a cached load", () => {
    const B = 'actor-1:workspace-2';
    const states = loads([
      [A, true, 0],
      [A, false, 20],
      [B, true, 30],
      [A, true, 5],
    ]);
    expect(states.map((s) => s.applied)).toEqual([true, false, true, false]);
  });

  it('turns off on a failed refresh or a revoked rule', () => {
    const [, failed] = loads([
      [A, true, 0],
      [A, false, 10],
    ]);
    expect(failed?.applied).toBe(false);
  });

  it('never carries a decision to another actor or workspace', () => {
    const states = loads([
      [A, true, 0],
      ['actor-2:workspace-1', null, 1],
      [A, null, 2],
      ['actor-1:workspace-2', null, 3],
    ]);
    // A returns to its own decision; the others start from theirs.
    expect(states.map((s) => s.applied)).toEqual([true, false, true, false]);
  });

  it('holds the mode while a task is open and applies the newest decision on close', () => {
    let state = observeShellDecision(INITIAL_SHELL_DECISION, A, true, at(0));
    state = reportShellTaskOpen(state, true);
    state = observeShellDecision(state, A, false, at(1));
    expect(state.applied).toBe(true);
    state = observeShellDecision(state, A, true, at(2));
    state = observeShellDecision(state, A, false, at(3));
    expect(state.applied).toBe(true);
    state = reportShellTaskOpen(state, false);
    expect(state.applied).toBe(false);
  });

  it('defers turning on while a task is open, too', () => {
    let state = observeShellDecision(INITIAL_SHELL_DECISION, A, false, at(0));
    state = reportShellTaskOpen(state, true);
    state = observeShellDecision(state, A, true, at(1));
    expect(state.applied).toBe(false);
    state = reportShellTaskOpen(state, false);
    expect(state.applied).toBe(true);
  });
});

describe('load ordering', () => {
  afterEach(() => {
    resetShellDecisionForTests();
    vi.restoreAllMocks();
  });

  it('orders loads and measures elapsed time independently of the wall clock', () => {
    const wall = vi.spyOn(Date, 'now');
    const elapsed = vi.spyOn(performance, 'now');
    wall.mockReturnValue(1_000_000);
    elapsed.mockReturnValue(50);
    const before = stampPageLoad();
    // The system clock is set back an hour between two loads.
    wall.mockReturnValue(1_000_000 - 3_600_000);
    elapsed.mockReturnValue(80);
    const after = stampPageLoad();
    expect(after.order).toBeGreaterThan(before.order);
    expect(after.at).toBeGreaterThan(before.at);

    let state = observeShellDecision(INITIAL_SHELL_DECISION, A, true, before);
    state = observeShellDecision(state, A, false, after);
    expect(state.applied).toBe(false);
    // The earlier load shown again (a cached Back entry) stays refused.
    state = observeShellDecision(state, A, true, before);
    expect(state.applied).toBe(false);
  });

  it('expires an unsettled load by elapsed time, not load order', () => {
    const settled = { order: 1, at: 1_000, wall: 1_000 };
    const within = {
      order: 50,
      at: 1_000 + KEPT_DECISION_MS,
      wall: 1_000 + KEPT_DECISION_MS,
    };
    const beyond = {
      order: 51,
      at: 1_000 + KEPT_DECISION_MS + 1,
      wall: 1_000 + KEPT_DECISION_MS + 1,
    };
    let state = observeShellDecision(INITIAL_SHELL_DECISION, A, true, settled);
    state = observeShellDecision(state, A, null, within);
    expect(state.applied).toBe(true);
    state = observeShellDecision(state, A, null, beyond);
    expect(state.applied).toBe(false);
  });

  it("refuses an evicted workspace's cached on after its revocation, and accepts a fresh one", () => {
    let state = observeShellDecision(INITIAL_SHELL_DECISION, A, true, at(1));
    state = observeShellDecision(state, A, false, at(2));
    for (let i = 0; i < MAX_RECORDS; i++)
      state = observeShellDecision(
        state,
        `actor-1:other-${i}`,
        null,
        at(3 + i)
      );
    expect(state.records[A]).toBeUndefined();

    // Back to A with the cached loader data from before the revocation.
    state = observeShellDecision(state, A, true, at(1));
    expect(state.applied).toBe(false);
    state = observeShellDecision(state, A, true, at(100));
    expect(state.applied).toBe(true);
  });

  it('expires on a forward wall-clock step when the monotonic clock paused in sleep', () => {
    let state = observeShellDecision(INITIAL_SHELL_DECISION, A, true, {
      order: 1,
      at: 0,
      wall: 0,
    });
    state = observeShellDecision(state, A, null, {
      order: 2,
      at: 1_000,
      wall: KEPT_DECISION_MS + 1,
    });
    expect(state.applied).toBe(false);
    // Replaying the load from before the sleep stays refused.
    state = observeShellDecision(state, A, true, {
      order: 1,
      at: 0,
      wall: 0,
    });
    expect(state.applied).toBe(false);
  });

  it('ignores a wall clock set back and still expires by monotonic time', () => {
    const hour = 3_600_000;
    let state = observeShellDecision(INITIAL_SHELL_DECISION, A, true, {
      order: 1,
      at: 0,
      wall: hour,
    });
    state = observeShellDecision(state, A, null, {
      order: 2,
      at: 1_000,
      wall: 0,
    });
    expect(state.applied).toBe(true);
    state = observeShellDecision(state, A, null, {
      order: 3,
      at: KEPT_DECISION_MS + 1,
      wall: 1_000,
    });
    expect(state.applied).toBe(false);
  });

  describe('a workspace the tab has forgotten', () => {
    /** A on at loads 1 and 2, revoked at 3, then forgotten behind 16 others. */
    function revokedThenEvicted() {
      let state = observeShellDecision(INITIAL_SHELL_DECISION, A, true, at(1));
      state = observeShellDecision(state, A, true, at(2));
      state = observeShellDecision(state, A, false, at(3));
      for (let i = 0; i < MAX_RECORDS; i++)
        state = observeShellDecision(
          state,
          `actor-1:other-${i}`,
          null,
          at(4 + i)
        );
      expect(state.records[A]).toBeUndefined();
      expect(state.evictedOrder).toBe(3);
      return state;
    }

    it('refuses ascending cached loads replayed one after another', () => {
      let state = revokedThenEvicted();
      state = observeShellDecision(state, A, true, at(1));
      expect(state.applied).toBe(false);
      state = observeShellDecision(state, A, true, at(2));
      expect(state.applied).toBe(false);
      state = observeShellDecision(state, A, true, at(1));
      expect(state.applied).toBe(false);
    });

    it('refuses a cached load before and after an unsettled one', () => {
      let state = revokedThenEvicted();
      state = observeShellDecision(state, A, true, at(1));
      state = observeShellDecision(state, A, null, at(40));
      expect(state.applied).toBe(false);
      state = observeShellDecision(state, A, true, at(2));
      expect(state.applied).toBe(false);
    });

    it('refuses a cached load after an unsettled first load', () => {
      let state = revokedThenEvicted();
      state = observeShellDecision(state, A, null, at(40));
      state = observeShellDecision(state, A, true, at(2));
      expect(state.applied).toBe(false);
    });

    it('refuses a load equal to the floor and accepts a fresh one', () => {
      let state = revokedThenEvicted();
      state = observeShellDecision(state, A, true, at(3));
      expect(state.applied).toBe(false);
      state = observeShellDecision(state, A, true, at(40));
      expect(state.applied).toBe(true);
    });
  });

  describe('expiry settles off at the expiring load', () => {
    /** A load with its own order and an elapsed and wall time of `time`. */
    const load = (order: number, time: number) => ({
      order,
      at: time,
      wall: time,
    });
    const late = 1 + KEPT_DECISION_MS + 1;

    it('refuses an unseen preload that started before the expiry', () => {
      let state = observeShellDecision(
        INITIAL_SHELL_DECISION,
        A,
        true,
        load(1, 1)
      );
      // Load 2 (on) started but is not shown yet; load 3 expires the decision.
      state = observeShellDecision(state, A, null, load(3, late));
      expect(state.applied).toBe(false);
      state = observeShellDecision(state, A, true, load(2, 2));
      expect(state.applied).toBe(false);
      state = observeShellDecision(state, A, true, load(4, late + 1));
      expect(state.applied).toBe(true);
    });

    it('keeps refusing older loads through repeated unsettled loads', () => {
      let state = observeShellDecision(
        INITIAL_SHELL_DECISION,
        A,
        true,
        load(1, 1)
      );
      state = observeShellDecision(state, A, null, load(3, late));
      state = observeShellDecision(state, A, null, load(4, late + 1));
      state = observeShellDecision(state, A, null, load(5, late + 2));
      for (const order of [2, 1, 3]) {
        state = observeShellDecision(state, A, true, load(order, order));
        expect(state.applied).toBe(false);
      }
      state = observeShellDecision(state, A, true, load(6, late + 3));
      expect(state.applied).toBe(true);
    });

    it('keeps a deferred off through an expiry while a task is open', () => {
      let state = observeShellDecision(
        INITIAL_SHELL_DECISION,
        A,
        true,
        load(1, 1)
      );
      state = reportShellTaskOpen(state, true);
      state = observeShellDecision(state, A, null, load(3, late));
      expect(state.applied).toBe(true);
      state = observeShellDecision(state, A, true, load(2, 2));
      expect(state.applied).toBe(true);
      state = reportShellTaskOpen(state, false);
      expect(state.applied).toBe(false);
    });

    it("refuses a forgotten workspace's unseen loads behind an unsettled load", () => {
      let state = observeShellDecision(INITIAL_SHELL_DECISION, A, true, at(1));
      state = observeShellDecision(state, A, true, at(2));
      state = observeShellDecision(state, A, false, at(3));
      for (let i = 0; i < MAX_RECORDS; i++)
        state = observeShellDecision(
          state,
          `actor-1:other-${i}`,
          null,
          at(100 + i)
        );
      expect(state.evictedOrder).toBe(3);
      // Unsettled load 40, then loads 4..39 that started before it.
      state = observeShellDecision(state, A, null, at(40));
      for (let order = 4; order < 40; order++) {
        state = observeShellDecision(state, A, true, at(order));
        expect(state.applied).toBe(false);
      }
      state = observeShellDecision(state, A, true, at(41));
      expect(state.applied).toBe(true);
    });
  });

  it('keeps the eviction floor bounded to loads the evicted records saw', () => {
    let state = INITIAL_SHELL_DECISION;
    for (let i = 0; i <= MAX_RECORDS; i++)
      state = observeShellDecision(state, `actor-1:ws-${i}`, null, at(i + 1));
    expect(Object.keys(state.records)).toHaveLength(MAX_RECORDS);
    expect(state.evictedOrder).toBe(1);
    state = observeShellDecision(state, A, true, at(2));
    expect(state.applied).toBe(true);
  });

  it('refreshes an older workspace at capacity, then evicts the oldest remaining one', () => {
    let state = INITIAL_SHELL_DECISION;
    for (let i = 0; i < MAX_RECORDS; i++)
      state = observeShellDecision(state, `actor-1:ws-${i}`, null, at(i + 1));

    // Revisiting ws-0 moves it to the newest place without evicting anything.
    state = observeShellDecision(state, 'actor-1:ws-0', true, at(100));
    expect(Object.keys(state.records)).toHaveLength(MAX_RECORDS);
    expect(Object.keys(state.records).at(-1)).toBe('actor-1:ws-0');
    expect(state.evictedOrder).toBe(Number.NEGATIVE_INFINITY);

    // A new workspace evicts ws-1; the floor comes from ws-1 alone.
    state = observeShellDecision(state, A, null, at(101));
    expect(Object.keys(state.records)).toHaveLength(MAX_RECORDS);
    expect(Object.keys(state.records).at(-1)).toBe(A);
    expect(state.records['actor-1:ws-0']?.latest).toBe(true);
    expect(state.records['actor-1:ws-1']).toBeUndefined();
    expect(state.records['actor-1:ws-2']).toBeDefined();
    expect(state.evictedOrder).toBe(2);
  });
});

describe('useAppliedNavigationShell', () => {
  afterEach(() => {
    cleanup();
    resetShellDecisionForTests();
    dialog.isOpen = false;
  });

  function Harness({
    decision,
    at,
    workspace = 'workspace-1',
    children,
  }: {
    decision: boolean | null;
    at: number;
    workspace?: string;
    children?: ReactNode;
  }) {
    const applied = useAppliedNavigationShell(
      `actor-1:${workspace}`,
      decision,
      stamp(at)
    );
    return (
      <>
        <output data-testid="mode">{String(applied)}</output>
        <TaskOpenReporter />
        {children}
      </>
    );
  }

  it('keeps the shell through same-task loads while the task is open, then applies off on close', () => {
    const view = render(<Harness decision={true} at={0} />);
    expect(view.getByTestId('mode').textContent).toBe('true');

    dialog.isOpen = true;
    view.rerender(<Harness decision={true} at={1} />);
    // A same-task URL change whose flag read stalled, then one that failed.
    view.rerender(<Harness decision={null} at={2} />);
    expect(view.getByTestId('mode').textContent).toBe('true');
    view.rerender(<Harness decision={false} at={3} />);
    expect(view.getByTestId('mode').textContent).toBe('true');

    dialog.isOpen = false;
    act(() => view.rerender(<Harness decision={false} at={3} />));
    expect(view.getByTestId('mode').textContent).toBe('false');
  });

  it('starts a new workspace from its own decision', () => {
    const view = render(<Harness decision={true} at={0} />);
    view.rerender(<Harness decision={null} at={1} workspace="workspace-2" />);
    expect(view.getByTestId('mode').textContent).toBe('false');
  });

  it('is off without a workspace page', () => {
    const { result } = renderHook(() =>
      useAppliedNavigationShell(null, true, stamp(0))
    );
    expect(result.current).toBe(false);
  });
});
