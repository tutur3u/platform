import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { useTaskDialogContext } from '@tuturuuu/tasks-ui/tu-do/providers/task-dialog-provider';
import { TaskDialogWrapper } from '@tuturuuu/tasks-ui/tu-do/shared/task-dialog-wrapper';
import type { Task } from '@tuturuuu/types/primitives/Task';
import { useEffect, useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  resetShellDecisionForTests,
  TaskOpenReporter,
  useAppliedNavigationShell,
} from './navigation-shell-decision';
import { PageTransition } from './page-transition';

const location = vi.hoisted(() => ({ pathname: '/ws-a/boards/b1' }));
vi.mock('@tanstack/react-router', () => ({
  useRouterState: ({ select }: { select: (state: unknown) => unknown }) =>
    select({ location }),
}));

const counts = vi.hoisted(() => ({ board: 0, manager: 0, opens: 0 }));

/**
 * Stands in for the dialog manager's URL handling: on mount it opens the task
 * a `?task=` URL names, so a remount after a close would reopen it.
 */
vi.mock('@tuturuuu/tasks-ui/tu-do/shared/task-dialog-manager', () => ({
  TaskDialogManager: function FakeManager() {
    const openTask = useRef(useTaskDialogContext().openTask);
    useEffect(() => {
      counts.manager += 1;
      const task = new URL(window.location.href).searchParams.get('task');
      if (task) {
        counts.opens += 1;
        openTask.current({ id: task, name: 'Task' } as Task, 'b1');
      }
    }, []);
    return null;
  },
}));

/** The board with an inline draft only its own state holds. */
function Board() {
  const [draft, setDraft] = useState('');
  const { state, closeDialog } = useTaskDialogContext();
  useEffect(() => {
    counts.board += 1;
  }, []);
  return (
    <>
      <input
        aria-label="draft"
        onChange={(event) => setDraft(event.target.value)}
        value={draft}
      />
      <output data-testid="open">{String(state.isOpen)}</output>
      <button
        onClick={() => {
          window.history.replaceState(null, '', '/ws-a/boards/b1');
          closeDialog();
        }}
        type="button"
      >
        close
      </button>
    </>
  );
}

/** The catch-all route's composition, from loader decision to the dialog tree. */
function Page({ decision, at }: { decision: boolean | null; at: number }) {
  const shell = useAppliedNavigationShell('actor-1:ws-a', decision, {
    order: at,
    at,
    wall: at,
  });
  return (
    <PageTransition loadedPath={location.pathname} shell={shell}>
      <output data-testid="mode">{String(shell)}</output>
      <TaskDialogWrapper
        isPersonalWorkspace={false}
        navigationShell={shell}
        wsId="ws-a"
      >
        <TaskOpenReporter />
        <Board />
      </TaskDialogWrapper>
    </PageTransition>
  );
}

function mount(decision: boolean | null, at: number) {
  const queryClient = new QueryClient();
  const view = render(
    <QueryClientProvider client={queryClient}>
      <Page at={at} decision={decision} />
    </QueryClientProvider>
  );
  return {
    load: (next: boolean | null, nextAt: number) =>
      act(() =>
        view.rerender(
          <QueryClientProvider client={queryClient}>
            <Page at={nextAt} decision={next} />
          </QueryClientProvider>
        )
      ),
  };
}

const mode = () => screen.getByTestId('mode').textContent;
const open = () => screen.getByTestId('open').textContent;

describe('navigation shell flips', () => {
  afterEach(() => {
    cleanup();
    resetShellDecisionForTests();
    counts.board = 0;
    counts.manager = 0;
    counts.opens = 0;
    window.history.replaceState(null, '', '/');
  });

  it.each([
    { from: true, to: false },
    { from: false, to: true },
  ])(
    'keeps the open task, board draft and tree from $from to $to, applying on close',
    async ({ from, to }) => {
      window.history.replaceState(null, '', '/ws-a/boards/b1?task=t1');
      const page = mount(from, 1);
      await waitFor(() => expect(open()).toBe('true'));
      fireEvent.change(screen.getByLabelText('draft'), {
        target: { value: 'unsaved' },
      });

      // A fast failed read, then a stale one, while the task is open.
      page.load(to, 2);
      page.load(from, 1);
      page.load(null, 3);
      expect(mode()).toBe(String(from));
      expect(open()).toBe('true');

      fireEvent.click(screen.getByText('close'));
      await waitFor(() => expect(open()).toBe('false'));
      await waitFor(() => expect(mode()).toBe(String(to)));

      expect(screen.getByLabelText<HTMLInputElement>('draft').value).toBe(
        'unsaved'
      );
      expect(counts).toEqual({ board: 1, manager: 1, opens: 1 });
    }
  );

  it('flips with no task open without remounting the board or dialog', () => {
    const page = mount(true, 1);
    fireEvent.change(screen.getByLabelText('draft'), {
      target: { value: 'kept' },
    });
    page.load(false, 2);
    expect(mode()).toBe('false');
    page.load(true, 3);
    expect(mode()).toBe('true');
    expect(screen.getByLabelText<HTMLInputElement>('draft').value).toBe('kept');
    expect(counts).toEqual({ board: 1, manager: 1, opens: 0 });
  });

  it('keeps the page wrapper neutral with the shell off', () => {
    mount(false, 1);
    const boundary = document.querySelector(
      '[data-slot="tasks-shell-boundary"]'
    );
    expect(boundary?.hasAttribute('inert')).toBe(false);
    expect(boundary?.hasAttribute('aria-busy')).toBe(false);
  });
});
