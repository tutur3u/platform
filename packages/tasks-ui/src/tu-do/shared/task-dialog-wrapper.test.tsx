import { cleanup, render } from '@testing-library/react';
import { type ReactNode, useEffect, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TaskDialogWrapper } from './task-dialog-wrapper';
import { useTaskNavigationShell } from '@tuturuuu/tasks-ui/tu-do/shared/task-navigation-shell';

const mounts = vi.hoisted(() => ({ provider: 0, board: 0 }));

vi.mock('@tuturuuu/tasks-ui/tu-do/providers/task-dialog-provider', () => ({
  TaskDialogProvider: function Provider({ children }: { children: ReactNode }) {
    useEffect(() => {
      mounts.provider += 1;
    }, []);
    return children;
  },
}));
vi.mock('@tuturuuu/tasks-ui/tu-do/shared/task-dialog-manager', () => ({
  TaskDialogManager: () => null,
}));

/** Stands in for the board and an open task's unsaved local state. */
function Board() {
  const [draft] = useState(() => `draft-${mounts.board}`);
  const shell = useTaskNavigationShell();
  useEffect(() => {
    mounts.board += 1;
  }, []);
  return <output data-testid="board">{`${draft}:${shell}`}</output>;
}

function mount(navigationShell: boolean) {
  return (
    <TaskDialogWrapper
      isPersonalWorkspace={false}
      navigationShell={navigationShell}
      wsId="workspace-1"
    >
      <Board />
    </TaskDialogWrapper>
  );
}

describe('TaskDialogWrapper', () => {
  afterEach(() => {
    cleanup();
    mounts.provider = 0;
    mounts.board = 0;
  });

  it('keeps the dialog provider and board mounted when the shell mode flips', () => {
    const view = render(mount(true));
    expect(view.getByTestId('board').textContent).toBe('draft-0:true');

    view.rerender(mount(false));
    expect(view.getByTestId('board').textContent).toBe('draft-0:false');
    view.rerender(mount(true));
    expect(view.getByTestId('board').textContent).toBe('draft-0:true');

    expect(mounts).toEqual({ provider: 1, board: 1 });
  });
});
