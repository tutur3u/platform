import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const blocker = vi.hoisted(() => ({
  options: null as null | {
    shouldBlockFn: (args: unknown) => Promise<boolean>;
    enableBeforeUnload?: boolean;
  },
  confirm: vi.fn(async () => true),
}));
vi.mock('@tanstack/react-router', () => ({
  useBlocker: (options: typeof blocker.options) => {
    blocker.options = options;
  },
}));
vi.mock('@tuturuuu/tasks-ui/tu-do/shared/task-navigation-gate', () => ({
  useConfirmTaskLeave: () => blocker.confirm,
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
    expect(options.enableBeforeUnload).toBe(false);
    const args = {
      current: { pathname: '/ws-a/boards/a', search: { task: 't1' } },
      next: { pathname: '/ws-b/boards/b', search: {} },
      action: 'PUSH',
    };

    blocker.confirm.mockResolvedValueOnce(true);
    await expect(options.shouldBlockFn(args)).resolves.toBe(false);
    blocker.confirm.mockResolvedValueOnce(false);
    await expect(options.shouldBlockFn(args)).resolves.toBe(true);
    expect(blocker.confirm).toHaveBeenLastCalledWith(
      { pathname: '/ws-b/boards/b', task: null },
      '/ws-a/boards/a'
    );
  });
});
