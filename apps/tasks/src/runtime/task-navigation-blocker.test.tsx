import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const blocker = vi.hoisted(() => ({
  options: null as null | {
    shouldBlockFn: (args: unknown) => Promise<boolean>;
    enableBeforeUnload?: () => boolean;
  },
  confirm: vi.fn(async () => true),
  unsaved: false,
}));
vi.mock('@tanstack/react-router', () => ({
  useBlocker: (options: typeof blocker.options) => {
    blocker.options = options;
  },
}));
vi.mock('@tuturuuu/tasks-ui/tu-do/shared/task-navigation-gate', () => ({
  useTaskNavigationGate: () => ({
    confirm: blocker.confirm,
    hasUnsavedWork: () => blocker.unsaved,
  }),
}));
vi.mock('./page-transition', () => ({
  workspaceSegment: (path: string) => path.split('/')[1],
}));

import { searchTask, TaskNavigationBlocker } from './task-navigation-blocker';

afterEach(cleanup);

describe('searchTask', () => {
  it.each([
    [{ task: 'abc' }, 'abc'],
    [{ task: 42 }, '42'],
    [{ task: '' }, null],
    [{}, null],
    [undefined, null],
  ])('reads %o as %s', (search, task) => {
    expect(searchTask(search)).toBe(task);
  });
});

describe('TaskNavigationBlocker', () => {
  it('blocks the route exactly when the open task refuses to leave', async () => {
    render(<TaskNavigationBlocker />);
    const options = blocker.options!;
    const args = {
      current: { pathname: '/ws-a/boards/a', search: { task: 't1' } },
      next: { pathname: '/ws-b/boards/b', search: {} },
      action: 'PUSH',
    };

    blocker.confirm.mockResolvedValueOnce(true);
    await expect(options.shouldBlockFn(args)).resolves.toBe(false);
    blocker.confirm.mockResolvedValueOnce(false);
    await expect(options.shouldBlockFn(args)).resolves.toBe(true);
    // The source comes from the router, not the address bar.
    expect(blocker.confirm).toHaveBeenLastCalledWith({
      previous: { pathname: '/ws-a/boards/a', task: 't1' },
      next: { pathname: '/ws-b/boards/b', task: null },
      remounts: true,
    });
  });

  it('marks same-workspace destinations as keeping the editor', async () => {
    render(<TaskNavigationBlocker />);
    await blocker.options!.shouldBlockFn({
      current: { pathname: '/ws-a/boards/a', search: { task: 't1' } },
      next: { pathname: '/ws-a/tasks/t1', search: { task: 't1' } },
      action: 'PUSH',
    });
    expect(blocker.confirm).toHaveBeenLastCalledWith(
      expect.objectContaining({ remounts: false })
    );
  });

  it('asks before a document unload only while edits are unsaved', () => {
    render(<TaskNavigationBlocker />);
    const unload = blocker.options!.enableBeforeUnload!;
    blocker.unsaved = false;
    expect(unload()).toBe(false);
    blocker.unsaved = true;
    expect(unload()).toBe(true);
    blocker.unsaved = false;
  });
});
