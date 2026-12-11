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
// editor keeps open behind its warning.
const guard = vi.hoisted(() => ({ accept: true, requests: 0 }));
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
        if (!guard.accept) return false;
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

/** Opens the task as a click does; `?task=` URLs open it on their own. */
function OpenTask({ click }: { click: boolean }) {
  const { openTask, state } = useTaskDialogContext();
  React.useEffect(() => {
    if (click) openTask(task, 'board-1', [list], true);
  }, [click, openTask]);
  return (
    <>
      <TaskDialogManager routePrefix="" wsId="ws" />
      <output data-task={state.task?.id} data-testid="open">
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
      <TaskDialogProvider>
        <OpenTask click={click} />
      </TaskDialogProvider>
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
