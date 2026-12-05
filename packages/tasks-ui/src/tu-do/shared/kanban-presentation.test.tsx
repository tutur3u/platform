import '@testing-library/jest-dom';
import { act, render, renderHook, screen } from '@testing-library/react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { announceTaskBoardSwitch } from './board-switch-transition';
import { BoardPanelFrame, KanbanPresentation } from './kanban-presentation';
import {
  setTaskPanelOpen,
  useIsTaskPanelSurfaceActive,
} from './task-panel-surface';

describe('KanbanPresentation', () => {
  afterEach(() => vi.useRealTimers());

  it('renders an authorized server snapshot before the browser restores preferences', () => {
    const html = renderToString(
      <KanbanPresentation
        boardId="board-1"
        currentView="kanban"
        header={<button type="button">Add task</button>}
        initialLayoutReady={false}
        renderServerSnapshot
      >
        <p>To Do</p>
      </KanbanPresentation>
    );

    expect(html).toContain('Add task');
    expect(html).toContain('To Do');
    expect(html).not.toContain('kanban-skeleton');
  });

  it('keeps an already painted snapshot visible through hydration and animates a targeted switch', async () => {
    const snapshot = (initialLayoutReady: boolean) => (
      <KanbanPresentation
        boardId="painted-board"
        currentView="kanban"
        header={<button type="button">Add task</button>}
        initialLayoutReady={initialLayoutReady}
        renderServerSnapshot
      >
        <p>To Do</p>
      </KanbanPresentation>
    );
    const container = document.createElement('div');
    container.innerHTML = renderToString(snapshot(false));
    let root!: ReturnType<typeof hydrateRoot>;
    await act(async () => {
      root = hydrateRoot(container, snapshot(false));
    });
    try {
      act(() => root.render(snapshot(true)));
      expect(container.querySelector('[data-kanban-entrance]')).toBeNull();
      act(() => announceTaskBoardSwitch('painted-board'));
      expect(
        container.querySelector('[data-kanban-entrance="active"]')
      ).not.toBeNull();
    } finally {
      act(() => root.unmount());
    }
  });

  it('animates a snapshot on a client-only board mount', () => {
    const { container } = render(
      <KanbanPresentation
        boardId="client-board"
        currentView="kanban"
        header={<button type="button">Add task</button>}
        initialLayoutReady
        renderServerSnapshot
      >
        <p>To Do</p>
      </KanbanPresentation>
    );
    expect(
      container.querySelector('[data-kanban-entrance="active"]')
    ).not.toBeNull();
  });

  it('shows one skeleton until the finalized layout is ready', () => {
    const { rerender } = render(
      <KanbanPresentation
        boardId="board-1"
        currentView="kanban"
        header={<div data-testid="board-header" />}
        initialLayoutReady={false}
      >
        <div data-testid="kanban-view" />
      </KanbanPresentation>
    );

    expect(screen.getByTestId('kanban-skeleton')).toBeInTheDocument();
    expect(
      screen.getByTestId('task-board-header-skeleton')
    ).toBeInTheDocument();
    expect(screen.queryByTestId('kanban-view')).not.toBeInTheDocument();
    expect(screen.queryByTestId('board-header')).not.toBeInTheDocument();

    rerender(
      <KanbanPresentation
        boardId="board-1"
        currentView="kanban"
        header={<div data-testid="board-header" />}
        initialLayoutReady
      >
        <div data-testid="kanban-view" />
      </KanbanPresentation>
    );

    expect(screen.getByTestId('kanban-view')).toBeInTheDocument();
    expect(screen.queryByTestId('kanban-skeleton')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('task-board-header-skeleton')
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('board-header').parentElement).not.toHaveClass(
      'invisible'
    );
    expect(
      screen.getByTestId('kanban-view').closest('[data-kanban-entrance]')
    ).toHaveAttribute('data-kanban-entrance', 'active');
  });

  it('keeps settled content visible during background revalidation', () => {
    const { rerender } = render(
      <KanbanPresentation
        boardId="board-1"
        currentView="kanban"
        header={<div data-testid="board-header" />}
        initialLayoutReady
      >
        <div data-testid="kanban-view" />
      </KanbanPresentation>
    );

    rerender(
      <KanbanPresentation
        boardId="board-1"
        currentView="kanban"
        header={<div data-testid="board-header" />}
        initialLayoutReady={false}
      >
        <div data-testid="kanban-view" />
      </KanbanPresentation>
    );

    expect(screen.getByTestId('kanban-view')).toBeInTheDocument();
    expect(screen.queryByTestId('kanban-skeleton')).not.toBeInTheDocument();
  });

  it('does not delay non-kanban views', () => {
    render(
      <KanbanPresentation
        boardId="board-1"
        currentView="list"
        header={<div data-testid="board-header" />}
        initialLayoutReady={false}
      >
        <div data-testid="list-view" />
      </KanbanPresentation>
    );

    expect(screen.getByTestId('list-view')).toBeInTheDocument();
    expect(screen.queryByTestId('kanban-skeleton')).not.toBeInTheDocument();
    expect(screen.getByTestId('board-header').parentElement).not.toHaveClass(
      'invisible'
    );
  });

  it('ends the entrance window without replaying during revalidation', () => {
    vi.useFakeTimers();
    const { rerender } = render(
      <KanbanPresentation
        boardId="board-1"
        currentView="kanban"
        header={<div data-testid="board-header" />}
        initialLayoutReady
      >
        <div data-testid="kanban-view" />
      </KanbanPresentation>
    );

    const presentation = screen
      .getByTestId('kanban-view')
      .closest('[data-kanban-layout-restored]');
    expect(presentation).toHaveAttribute('data-kanban-entrance', 'active');

    act(() => vi.advanceTimersByTime(1900));
    expect(presentation).not.toHaveAttribute('data-kanban-entrance');

    rerender(
      <KanbanPresentation
        boardId="board-1"
        currentView="kanban"
        header={<div data-testid="board-header" />}
        initialLayoutReady={false}
      >
        <div data-testid="kanban-view" />
      </KanbanPresentation>
    );

    expect(presentation).not.toHaveAttribute('data-kanban-entrance');
  });

  it('replaces the animated presentation nodes when switching boards', () => {
    const { rerender } = render(
      <KanbanPresentation
        boardId="board-1"
        currentView="kanban"
        header={<div data-testid="board-1-header" />}
        initialLayoutReady
      >
        <div data-testid="board-1-view" />
      </KanbanPresentation>
    );

    const firstHeader = screen
      .getByTestId('board-1-header')
      .closest('[data-kanban-board-header]');
    const firstBody = screen
      .getByTestId('board-1-view')
      .closest('[data-kanban-board-body]');

    rerender(
      <KanbanPresentation
        boardId="board-2"
        currentView="kanban"
        header={<div data-testid="board-2-header" />}
        initialLayoutReady
      >
        <div data-testid="board-2-view" />
      </KanbanPresentation>
    );

    const secondHeader = screen
      .getByTestId('board-2-header')
      .closest('[data-kanban-board-header]');
    const secondBody = screen
      .getByTestId('board-2-view')
      .closest('[data-kanban-board-body]');

    expect(secondHeader).not.toBe(firstHeader);
    expect(secondBody).not.toBe(firstBody);
    expect(
      screen.getByTestId('board-2-view').closest('[data-kanban-entrance]')
    ).toHaveAttribute('data-kanban-entrance', 'active');
  });

  it('replays the entrance when a previously cached board becomes active', () => {
    vi.useFakeTimers();
    render(
      <KanbanPresentation
        boardId="cached-board"
        currentView="kanban"
        header={<div data-testid="cached-board-header" />}
        initialLayoutReady
      >
        <div data-testid="cached-board-view" />
      </KanbanPresentation>
    );

    const presentation = screen
      .getByTestId('cached-board-view')
      .closest('[data-kanban-layout-restored]');
    act(() => vi.advanceTimersByTime(1900));
    expect(presentation).not.toHaveAttribute('data-kanban-entrance');

    act(() => announceTaskBoardSwitch('cached-board'));

    expect(presentation).toHaveAttribute('data-kanban-entrance', 'active');
  });
});

describe('BoardPanelFrame', () => {
  afterEach(() => act(() => setTaskPanelOpen(false)));

  it('asks for the side panel and leaves room for it only while open', () => {
    const surface = renderHook(() => useIsTaskPanelSurfaceActive());
    const { rerender, unmount } = render(
      <BoardPanelFrame panelSurface>
        <div data-testid="board" />
      </BoardPanelFrame>
    );
    const frame = screen.getByTestId('board').parentElement;
    expect(surface.result.current).toBe(true);
    expect(frame).not.toHaveClass('sm:pr-[var(--task-panel-width,36rem)]');

    act(() => setTaskPanelOpen(true));
    expect(frame).toHaveClass('sm:pr-[var(--task-panel-width,36rem)]');

    rerender(
      <BoardPanelFrame panelSurface={false}>
        <div data-testid="board" />
      </BoardPanelFrame>
    );
    expect(surface.result.current).toBe(false);
    expect(frame).not.toHaveClass('sm:pr-[var(--task-panel-width,36rem)]');
    unmount();
  });

  it('keeps the board padded by the shared panel width variable', () => {
    render(
      <BoardPanelFrame panelSurface>
        <div data-testid="board" />
      </BoardPanelFrame>
    );
    act(() => setTaskPanelOpen(true));
    expect(screen.getByTestId('board').parentElement).toHaveClass(
      'sm:pr-[var(--task-panel-width,36rem)]'
    );
    expect(
      document.documentElement.style.getPropertyValue('--task-panel-width')
    ).toMatch(/^\d+px$/);
  });
});
