import { cleanup, render, screen } from '@testing-library/react';
import { type ReactNode, useEffect, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const location = vi.hoisted(() => ({ pathname: '/ws-a/boards/a' }));
vi.mock('@tanstack/react-router', () => ({
  useRouterState: ({ select }: { select: (state: unknown) => unknown }) =>
    select({ location }),
}));

import {
  PageTransition,
  TasksPageLoading,
  useLeavingTasksWorkspace,
  usePendingTasksPath,
} from './page-transition';

afterEach(cleanup);

describe('Tasks URL and loaded model boundary', () => {
  it('unmounts the retained board immediately and never reveals a late response', () => {
    let unmounts = 0;
    function Board({ id }: { id: string }) {
      const [snapshot] = useState(id);
      useEffect(
        () => () => {
          unmounts += 1;
        },
        []
      );
      return <div>{snapshot}</div>;
    }
    const view = (loadedPath: string, id: string) => (
      <PageTransition loadedPath={loadedPath}>
        <Board id={id} />
      </PageTransition>
    );
    location.pathname = '/ws-a/boards/a';
    const { rerender } = render(view(location.pathname, 'Board A'));
    expect(screen.getByText('Board A')).toBeTruthy();
    location.pathname = '/ws-a/boards/b';
    rerender(view('/ws-a/boards/a', 'Board A'));
    expect(screen.queryByText('Board A')).toBeNull();
    expect(screen.getByRole('progressbar')).toBeTruthy();
    expect(unmounts).toBe(1);
    location.pathname = '/ws-b/boards/c';
    rerender(view('/ws-a/boards/b', 'Board B'));
    expect(screen.queryByText('Board B')).toBeNull();
    rerender(view(location.pathname, 'Board C'));
    expect(screen.getByText('Board C')).toBeTruthy();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('allows the matching model again after back navigation', () => {
    location.pathname = '/vi/ws/boards/a';
    const { rerender } = render(
      <PageTransition loadedPath={location.pathname}>Board A</PageTransition>
    );
    location.pathname = '/vi/other/boards/a';
    rerender(
      <PageTransition loadedPath="/vi/ws/boards/a">Board A</PageTransition>
    );
    expect(screen.queryByText('Board A')).toBeNull();
    location.pathname = '/vi/ws/boards/a';
    rerender(
      <PageTransition loadedPath={location.pathname}>Board A</PageTransition>
    );
    expect(screen.getByText('Board A')).toBeTruthy();
  });
});

describe('Workspace shell retention', () => {
  function Shell({ children }: { children: ReactNode }) {
    const [mountedAt] = useState(() => {
      shellMounts += 1;
      return shellMounts;
    });
    const pendingPath = usePendingTasksPath();
    const leaving = useLeavingTasksWorkspace();
    return (
      <div data-leaving={leaving} data-mount={mountedAt} data-testid="shell">
        {pendingPath ? <div>Skeleton {pendingPath}</div> : children}
      </div>
    );
  }
  let shellMounts = 0;

  it('keeps the shell mounted and swaps only its content for workspace pages', () => {
    shellMounts = 0;
    const view = (loadedPath: string, content: string) => (
      <PageTransition loadedPath={loadedPath} shell>
        <Shell>
          <div>{content}</div>
        </Shell>
      </PageTransition>
    );
    location.pathname = '/ws-a/boards/a';
    const { rerender } = render(view(location.pathname, 'Board A'));
    expect(screen.getByText('Board A')).toBeTruthy();

    location.pathname = '/en/ws-a/cycles';
    rerender(view('/ws-a/boards/a', 'Board A'));
    expect(screen.queryByText('Board A')).toBeNull();
    expect(screen.getByText('Skeleton /ws-a/cycles')).toBeTruthy();
    expect(screen.getByTestId('shell')).toBeTruthy();

    rerender(view(location.pathname, 'Cycles'));
    expect(screen.getByText('Cycles')).toBeTruthy();
    expect(shellMounts).toBe(1);
  });

  it('makes the shell inert while it still belongs to the workspace being left', () => {
    shellMounts = 0;
    const view = (loadedPath: string) => (
      <PageTransition loadedPath={loadedPath} shell>
        <Shell>
          <button type="button">Cycles</button>
        </Shell>
      </PageTransition>
    );
    const boundary = () =>
      screen.getByTestId('shell').closest('[data-slot="tasks-shell-boundary"]');
    location.pathname = '/en/ws-a/boards/a';
    const { rerender } = render(view(location.pathname));
    expect(boundary()?.hasAttribute('inert')).toBe(false);

    location.pathname = '/en/ws-a/cycles';
    rerender(view('/en/ws-a/boards/a'));
    expect(boundary()?.hasAttribute('inert')).toBe(false);
    expect(boundary()?.getAttribute('aria-busy')).toBeNull();
    expect(screen.getByTestId('shell').dataset.leaving).toBe('false');
    expect(screen.queryByRole('status')).toBeNull();

    location.pathname = '/en/ws-b/boards/c';
    rerender(view('/en/ws-a/cycles'));
    expect(boundary()?.hasAttribute('inert')).toBe(true);
    expect(boundary()?.getAttribute('aria-busy')).toBe('true');
    expect(screen.getByText('Skeleton /ws-b/boards/c')).toBeTruthy();
    expect(screen.getByTestId('shell').dataset.leaving).toBe('true');
    // The loading announcement sits outside the inert subtree.
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('Loading');
    expect(status.closest('[data-slot="tasks-shell-boundary"]')).toBeNull();

    rerender(view(location.pathname));
    expect(boundary()?.hasAttribute('inert')).toBe(false);
    expect(shellMounts).toBe(1);
  });

  it('replaces the whole page when the destination has no workspace shell', () => {
    location.pathname = '/ws-a/boards/a';
    const { rerender } = render(
      <PageTransition loadedPath={location.pathname} shell>
        <div data-testid="shell">Board A</div>
      </PageTransition>
    );
    location.pathname = '/shared/task/abc';
    rerender(
      <PageTransition loadedPath="/ws-a/boards/a" shell>
        <div data-testid="shell">Board A</div>
      </PageTransition>
    );
    expect(screen.queryByTestId('shell')).toBeNull();
    expect(screen.getByRole('main')).toBeTruthy();
  });

  it('replaces the whole page when the loaded page has no shell', () => {
    location.pathname = '/shared/task/abc';
    const { rerender } = render(
      <PageTransition loadedPath={location.pathname}>
        <div>Shared task</div>
      </PageTransition>
    );
    location.pathname = '/ws-a/boards/a';
    rerender(
      <PageTransition loadedPath="/shared/task/abc">
        <div>Shared task</div>
      </PageTransition>
    );
    expect(screen.queryByText('Shared task')).toBeNull();
    expect(screen.getByTestId('kanban-skeleton')).toBeTruthy();
  });
});

describe('TasksPageLoading', () => {
  it.each(['/en/ws/boards/b1', '/ws/boards/b1/', '/en/ws/boards', '/ws/tasks'])(
    'shows the board header and columns for %s',
    (pathname) => {
      location.pathname = pathname;
      render(<TasksPageLoading />);
      expect(screen.getByRole('progressbar', { name: 'Loading' })).toBeTruthy();
      expect(screen.getByTestId('task-board-header-skeleton')).toBeTruthy();
      expect(screen.getByTestId('kanban-skeleton')).toBeTruthy();
      expect(screen.getByRole('main')).toBeTruthy();
    }
  );

  it('fills the page without the shell offsets', () => {
    location.pathname = '/en/ws/boards/b1';
    render(<TasksPageLoading />);
    const state = screen.getByTestId('task-board-loading-state');
    expect(state.className).not.toContain('-ml-4');
    expect(state.className).toContain('w-full');
  });

  it('never falls back to a single full-width band', () => {
    location.pathname = '/en/ws/cycles';
    const { container } = render(<TasksPageLoading />);
    expect(container.querySelector('.h-40.w-full')).toBeNull();
    expect(
      container.querySelector('[data-slot="skeleton-list"]')
    ).not.toBeNull();
    expect(screen.queryByTestId('kanban-skeleton')).toBeNull();
  });
});
