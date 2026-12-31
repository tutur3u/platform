import '@testing-library/jest-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import type { Task } from '@tuturuuu/types/primitives/Task';
import type { TaskList } from '@tuturuuu/types/primitives/TaskList';
import React, { useSyncExternalStore } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TaskDialogProvider,
  useTaskDialogContext,
} from '../../providers/task-dialog-provider';
import { TaskDialogManager } from '../task-dialog-manager';
import { requestOpenTaskFullPage } from '../task-full-page-events';
import {
  type TaskLeaveRequest,
  TaskNavigationGateProvider,
  useConfirmTaskLeave,
} from '../task-navigation-gate';
import { TaskNavigationShellProvider } from '../task-navigation-shell';

// The browser URL is the router state: router calls write history, and the
// navigation hooks re-read it on every write and on popstate.
const nav = vi.hoisted(() => ({
  listeners: new Set<() => void>(),
  notify() {
    for (const listener of nav.listeners) listener();
  },
  push: vi.fn((url: string) => {
    window.history.pushState(null, '', url);
    nav.notify();
  }),
  replace: vi.fn((url: string) => {
    window.history.replaceState(null, '', url);
    nav.notify();
  }),
  back: vi.fn(),
}));

function useLocationHref() {
  return useSyncExternalStore(
    (listener) => {
      nav.listeners.add(listener);
      window.addEventListener('popstate', listener);
      return () => {
        nav.listeners.delete(listener);
        window.removeEventListener('popstate', listener);
      };
    },
    () => window.location.href
  );
}

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: nav.push,
    replace: nav.replace,
    back: nav.back,
    forward: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => new URL(useLocationHref()).pathname,
  useSearchParams: () => new URL(useLocationHref()).searchParams,
}));
vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string) => key,
}));
vi.mock('@tuturuuu/ui/hooks/use-user-config', () => ({
  useUserConfig: () => ({ data: undefined, isLoading: false }),
}));
vi.mock('@tuturuuu/ui/hooks/use-workspace-presence', () => ({
  useWorkspacePresence: () => ({
    activeViewers: [],
    cursors: [],
    updateCursor: vi.fn(),
    updateLocation: vi.fn(),
    viewers: [],
  }),
}));
vi.mock('@tuturuuu/internal-api', () => ({
  getCurrentUserProfile: vi.fn(async () => ({ id: 'user-1' })),
}));
vi.mock('@tuturuuu/internal-api/users', () => ({
  getCurrentUserProfile: vi.fn(async () => ({ id: 'user-1' })),
  getUserConfig: vi.fn(async () => ({ value: 'false' })),
}));
vi.mock('@tuturuuu/internal-api/tasks', () => ({
  getTaskDialogHydration: vi.fn(async () => ({
    task: {
      id: 'task-1',
      name: 'Task',
      list_id: 'list-1',
      list: { board_id: 'board-1' },
    },
    availableLists: [{ id: 'list-1', board_id: 'board-1', name: 'To Do' }],
    taskWsId: 'ws',
    taskWorkspacePersonal: false,
    taskWorkspaceTier: 'PRO',
  })),
  getWorkspaceTask: vi.fn(async () => ({ task: null })),
  listWorkspaceLabels: vi.fn(async () => ({ labels: [] })),
  listWorkspaceTaskProjectsByIds: vi.fn(async () => []),
  resolveTaskProjectWorkspaceId: vi.fn(async () => 'ws'),
}));
vi.mock('@tuturuuu/internal-api/workspaces', () => ({
  listWorkspaceMembers: vi.fn(async () => ({ members: [] })),
}));

// The editor's guarded close: `guard.accept` false is an unsaved edit the
// editor keeps open behind its warning; `guard.decide` is a save in flight.
const guard = vi.hoisted(() => ({
  accept: true,
  decide: null as null | (() => Promise<boolean>),
  requests: 0,
}));
vi.mock('../task-edit-dialog', () => ({
  TaskEditDialog: ({
    isOpen,
    onClose,
  }: {
    isOpen: boolean;
    onClose: () => void;
  }) => {
    const { registerCloseRequestHandler } = useTaskDialogContext();
    React.useEffect(() => {
      if (!isOpen) return;
      registerCloseRequestHandler(async () => {
        guard.requests += 1;
        const accept = guard.decide ? await guard.decide() : guard.accept;
        if (!accept) return false;
        onClose();
        return true;
      });
      return () => registerCloseRequestHandler(null);
    }, [isOpen, onClose, registerCloseRequestHandler]);
    return (
      <button type="button" data-testid="close-button" onClick={onClose}>
        Close
      </button>
    );
  },
}));

const task = {
  id: 'task-1',
  name: 'Task',
  list_id: 'list-1',
} as Task;
const list = { id: 'list-1', board_id: 'board-1', name: 'To Do' } as TaskList;

/** The router adapter's view of the gate, as a navigation blocker calls it. */
const gate: { confirm: (request: TaskLeaveRequest) => Promise<boolean> } = {
  confirm: async () => true,
};

function deferred() {
  let resolve!: (value: boolean) => void;
  const promise = new Promise<boolean>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const settle = () => act(async () => new Promise((r) => setTimeout(r, 20)));

/** Opens the task as a click does; `?task=` URLs open it on their own. */
function OpenTask({ click }: { click: boolean }) {
  const { openTask, state } = useTaskDialogContext();
  gate.confirm = useConfirmTaskLeave();
  React.useEffect(() => {
    if (click) openTask(task, 'board-1', [list], true);
  }, [click, openTask]);
  return (
    <>
      <TaskDialogManager routePrefix="" wsId="ws" />
      <output
        data-hydrating={String(!!state.isHydratingTask)}
        data-task={state.task?.id}
        data-testid="open"
      >
        {String(state.isOpen)}
      </output>
    </>
  );
}

async function renderAt(url: string, click = true) {
  window.history.replaceState(null, '', url);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <TaskNavigationShellProvider enabled>
        <TaskNavigationGateProvider>
          <TaskDialogProvider>
            <OpenTask click={click} />
          </TaskDialogProvider>
        </TaskNavigationGateProvider>
      </TaskNavigationShellProvider>
    </QueryClientProvider>
  );
  const isOpen = () => view.getByTestId('open').textContent === 'true';
  // The editor loads lazily; its guarded close exists once it renders.
  await view.findByTestId('close-button');
  return { ...view, isOpen };
}

const path = () => `${window.location.pathname}${window.location.search}`;

beforeEach(() => {
  guard.accept = true;
  guard.decide = null;
  guard.requests = 0;
  nav.push.mockClear();
  nav.replace.mockClear();
  nav.back.mockClear();
});

afterEach(() => window.history.replaceState(null, '', '/'));

describe('TaskDialogManager navigation', () => {
  it('keeps unsaved edits open when the app navigates, and never rewrites the destination', async () => {
    guard.accept = false;
    const view = await renderAt('/en/ws/tasks/boards/board-1');
    await waitFor(() => expect(path()).toContain('?task=task-1'));

    act(() => nav.push('/en/ws/calendar'));

    await waitFor(() => expect(guard.requests).toBe(1));
    expect(view.isOpen()).toBe(true);
    expect(path()).toBe('/en/ws/calendar');

    // The user confirms the warning later: the dialog closes in place.
    fireEvent.click(view.getByTestId('close-button'));
    await waitFor(() => expect(view.isOpen()).toBe(false));
    expect(path()).toBe('/en/ws/calendar');
    expect(nav.replace).not.toHaveBeenCalled();
    expect(nav.back).not.toHaveBeenCalled();
  });

  it('saves through the editor and closes once when the app navigates', async () => {
    const view = await renderAt('/en/ws/tasks/boards/board-1');
    await waitFor(() => expect(path()).toContain('?task=task-1'));

    act(() => nav.push('/en/ws/calendar'));

    await waitFor(() => expect(view.isOpen()).toBe(false));
    expect(guard.requests).toBe(1);
    expect(path()).toBe('/en/ws/calendar');
  });

  it('leaves a promoted preview without writing the task URL over the next page', async () => {
    const view = await renderAt('/en/ws/tasks/boards/board-1');
    await waitFor(() => expect(path()).toContain('?task=task-1'));
    const pushState = vi.spyOn(window.history, 'pushState');

    act(() => requestOpenTaskFullPage('task-1'));
    await waitFor(() => expect(path()).toContain('taskView=page'));
    act(() => nav.push('/en/ws/calendar'));

    await waitFor(() => expect(view.isOpen()).toBe(false));
    expect(guard.requests).toBe(1);
    expect(path()).toBe('/en/ws/calendar');
    expect(pushState.mock.calls.map(([, , url]) => String(url))).toEqual([
      '/en/ws/tasks/task-1?task=task-1&taskView=page',
      '/en/ws/calendar',
    ]);
    pushState.mockRestore();
  });

  it('closes a full page once when the app leaves it', async () => {
    const view = await renderAt(
      '/en/ws/tasks/task-1?task=task-1&taskView=page',
      false
    );

    act(() => nav.push('/en/ws/calendar'));

    await waitFor(() => expect(view.isOpen()).toBe(false));
    expect(guard.requests).toBe(1);
    expect(nav.replace).not.toHaveBeenCalled();
    expect(path()).toBe('/en/ws/calendar');
  });

  it('closes on Back from a `?task=` deep link to the bare page', async () => {
    window.history.replaceState(null, '', '/en/ws/tasks/boards/board-1');
    window.history.pushState(
      null,
      '',
      '/en/ws/tasks/boards/board-1?task=task-1'
    );
    const view = await renderAt(path(), false);
    await waitFor(() =>
      expect(view.getByTestId('open')).toHaveAttribute('data-task', 'task-1')
    );

    act(() => {
      window.history.replaceState(null, '', '/en/ws/tasks/boards/board-1');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    await waitFor(() => expect(view.isOpen()).toBe(false));
    expect(guard.requests).toBe(1);
  });
});

describe('TaskDialogManager navigation gate', () => {
  const board = '/en/ws/tasks/boards/board-1';
  /** Asks the gate as the router does, from the open task's preview URL. */
  const leave = (
    pathname: string,
    task: string | null = null,
    remounts = false
  ) =>
    gate.confirm({
      previous: { pathname: board, task: 'task-1' },
      next: { pathname, task },
      remounts,
    });

  it('asks before the route commits; a refusal keeps the task and its URL', async () => {
    guard.accept = false;
    const view = await renderAt(board);
    await waitFor(() => expect(path()).toContain('?task=task-1'));

    let allowed: boolean | undefined;
    await act(async () => {
      allowed = await leave('/en/ws-b/boards/b2', null, true);
    });

    expect(allowed).toBe(false);
    expect(guard.requests).toBe(1);
    expect(view.isOpen()).toBe(true);
    expect(path()).toContain('?task=task-1');
    // The task still owns its URL: closing it restores the board URL.
    guard.accept = true;
    fireEvent.click(view.getByTestId('close-button'));
    await waitFor(() => expect(path()).toBe(board));
  });

  it('closes on an accepted departure and leaves the URL to the router', async () => {
    const view = await renderAt(board);
    await waitFor(() => expect(path()).toContain('?task=task-1'));
    const taskUrl = path();

    let allowed: boolean | undefined;
    await act(async () => {
      allowed = await leave('/en/ws-b/boards/b2', null, true);
    });

    expect(allowed).toBe(true);
    await waitFor(() => expect(view.isOpen()).toBe(false));
    expect(path()).toBe(taskUrl);
    act(() => nav.push('/en/ws-b/boards/b2'));
    await settle();
    expect(guard.requests).toBe(1);
    expect(path()).toBe('/en/ws-b/boards/b2');
  });

  it('runs one departure at a time and lets URLs that still name the task through', async () => {
    const save = deferred();
    guard.decide = () => save.promise;
    const view = await renderAt(board);
    await waitFor(() => expect(path()).toContain('?task=task-1'));

    await expect(leave('/en/ws/tasks/task-1', 'task-1')).resolves.toBe(true);
    expect(guard.requests).toBe(0);

    let first: Promise<boolean> | undefined;
    act(() => {
      first = leave('/en/ws/calendar');
    });
    await expect(leave('/en/ws/cycles')).resolves.toBe(false);
    // A route that keeps the task cannot overtake the pending departure.
    await expect(leave('/en/ws/tasks/task-1', 'task-1')).resolves.toBe(false);
    expect(guard.requests).toBe(1);

    await act(async () => save.resolve(true));
    await expect(first).resolves.toBe(true);
    await waitFor(() => expect(view.isOpen()).toBe(false));
  });
});

describe('TaskDialogManager same-task and same-page destinations', () => {
  const board = '/en/ws/tasks/boards/board-1';

  it('asks before a destination naming the task remounts the workspace', async () => {
    guard.accept = false;
    const view = await renderAt(board);
    await waitFor(() => expect(path()).toContain('?task=task-1'));

    let allowed: boolean | undefined;
    await act(async () => {
      allowed = await gate.confirm({
        previous: { pathname: board, task: 'task-1' },
        next: { pathname: '/en/ws-b/tasks/task-1', task: 'task-1' },
        remounts: true,
      });
    });

    expect(allowed).toBe(false);
    expect(guard.requests).toBe(1);
    expect(view.isOpen()).toBe(true);
  });

  it('asks before the same page names another task', async () => {
    guard.accept = false;
    await renderAt(board);
    await waitFor(() => expect(path()).toContain('?task=task-1'));

    await expect(
      gate.confirm({
        previous: { pathname: board, task: null },
        next: { pathname: board, task: 'task-2' },
        remounts: false,
      })
    ).resolves.toBe(false);
    expect(guard.requests).toBe(1);
  });
});

describe('TaskDialogManager history edges', () => {
  it('never rewrites a full-page destination that names another task', async () => {
    guard.decide = () => new Promise(() => {});
    const view = await renderAt(
      '/en/ws/tasks/task-1?task=task-1&taskView=page',
      false
    );
    await waitFor(() =>
      expect(view.getByTestId('open')).toHaveAttribute(
        'data-hydrating',
        'false'
      )
    );

    act(() => nav.push('/en/ws/tasks/task-2?task=task-2&taskView=page'));

    await waitFor(() => expect(guard.requests).toBe(1));
    await settle();
    expect(nav.replace).not.toHaveBeenCalled();
    expect(path()).toBe('/en/ws/tasks/task-2?task=task-2&taskView=page');
  });

  it('drops a queued `?task=` open once the URL has moved on', async () => {
    const save = deferred();
    guard.decide = () => save.promise;
    const view = await renderAt('/en/ws/tasks/boards/board-1');
    await waitFor(() => expect(path()).toContain('?task=task-1'));

    act(() => nav.push('/en/ws/tasks/boards/board-1?task=task-2'));
    await waitFor(() => expect(guard.requests).toBe(1));
    act(() => nav.push('/en/ws/calendar'));
    await act(async () => save.resolve(true));

    await waitFor(() => expect(view.isOpen()).toBe(false));
    await settle();
    expect(view.isOpen()).toBe(false);
    expect(path()).toBe('/en/ws/calendar');
  });

  it('reopens the task when Back returns to its URL while the close was saving', async () => {
    const save = deferred();
    guard.decide = () => save.promise;
    const view = await renderAt('/en/ws/tasks/boards/board-1');
    await waitFor(() => expect(path()).toContain('?task=task-1'));
    const taskUrl = path();

    act(() => nav.push('/en/ws/calendar'));
    await waitFor(() => expect(guard.requests).toBe(1));
    act(() => {
      window.history.replaceState(null, '', taskUrl);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await act(async () => save.resolve(true));

    await waitFor(() => {
      expect(view.isOpen()).toBe(true);
      expect(view.getByTestId('open')).toHaveAttribute('data-task', 'task-1');
      expect(view.getByTestId('open')).toHaveAttribute(
        'data-hydrating',
        'false'
      );
    });
    expect(path()).toBe(taskUrl);
  });

  it('hands a refused Back its URL again on Forward, so closing restores the page', async () => {
    guard.accept = false;
    const board = '/en/ws/tasks/boards/board-1';
    const view = await renderAt(board);
    await waitFor(() => expect(path()).toContain('?task=task-1'));
    const taskUrl = path();

    act(() => {
      window.history.replaceState(null, '', board);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await waitFor(() => expect(guard.requests).toBe(1));
    expect(view.isOpen()).toBe(true);

    act(() => {
      window.history.replaceState(null, '', taskUrl);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await settle();

    guard.accept = true;
    fireEvent.click(view.getByTestId('close-button'));
    await waitFor(() => expect(view.isOpen()).toBe(false));
    expect(path()).toBe(board);
  });
});
