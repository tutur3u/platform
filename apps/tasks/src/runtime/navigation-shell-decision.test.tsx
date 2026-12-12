import { act, cleanup, render, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  INITIAL_SHELL_DECISION,
  KEPT_DECISION_MS,
  observeShellDecision,
  reportShellTaskOpen,
  resetShellDecisionForTests,
  TaskOpenReporter,
  useAppliedNavigationShell,
} from './navigation-shell-decision';

const dialog = vi.hoisted(() => ({ isOpen: false }));
vi.mock('@tuturuuu/tasks-ui/tu-do/providers/task-dialog-provider', () => ({
  useOptionalTaskDialogContext: () => ({ state: { isOpen: dialog.isOpen } }),
}));

const A = 'actor-1:workspace-1';

function loads(steps: [key: string, decision: boolean | null, at: number][]) {
  let state = INITIAL_SHELL_DECISION;
  return steps.map(
    ([key, decision, at]) =>
      (state = observeShellDecision(state, key, decision, at))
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
      [A, null, KEPT_DECISION_MS],
    ]);
    expect(expired?.applied).toBe(false);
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
    expect(states.map((s) => s.applied)).toEqual([true, false, false, false]);
  });

  it('holds the mode while a task is open and applies the newest decision on close', () => {
    let state = observeShellDecision(INITIAL_SHELL_DECISION, A, true, 0);
    state = reportShellTaskOpen(state, true);
    state = observeShellDecision(state, A, false, 1);
    expect(state.applied).toBe(true);
    state = observeShellDecision(state, A, true, 2);
    state = observeShellDecision(state, A, false, 3);
    expect(state.applied).toBe(true);
    state = reportShellTaskOpen(state, false);
    expect(state.applied).toBe(false);
  });

  it('defers turning on while a task is open, too', () => {
    let state = observeShellDecision(INITIAL_SHELL_DECISION, A, false, 0);
    state = reportShellTaskOpen(state, true);
    state = observeShellDecision(state, A, true, 1);
    expect(state.applied).toBe(false);
    state = reportShellTaskOpen(state, false);
    expect(state.applied).toBe(true);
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
      at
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
      useAppliedNavigationShell(null, true, 0)
    );
    expect(result.current).toBe(false);
  });
});
