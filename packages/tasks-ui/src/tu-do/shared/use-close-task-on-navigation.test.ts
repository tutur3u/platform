import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  leftTaskUrl,
  useCloseTaskOnNavigation,
} from './use-close-task-on-navigation';

const router = vi.hoisted(() => ({ pathname: '/', search: '' }));
vi.mock('next/navigation', () => ({
  usePathname: () => router.pathname,
  useSearchParams: () => new URLSearchParams(router.search),
}));

/** A history write the router reports. */
function routeTo(url: string) {
  window.history.pushState(null, '', url);
  router.pathname = window.location.pathname;
  router.search = window.location.search;
}

/** Browser Back or Forward: only `popstate` reports it. */
function popTo(url: string) {
  window.history.replaceState(null, '', url);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

afterEach(() => routeTo('/'));

describe('leftTaskUrl', () => {
  const at = (pathname: string, task: string | null = null) => ({
    pathname,
    task,
  });

  it.each([
    [
      'the preview writing its own task URL',
      at('/ws/tasks'),
      at('/ws/boards/b1', 't1'),
      false,
    ],
    [
      'Back from a deep link on the same page',
      at('/ws/boards/b1', 't1'),
      at('/ws/boards/b1'),
      true,
    ],
    [
      'a history entry that still names the task',
      at('/ws/boards/b1', 't1'),
      at('/ws/tasks/t1', 't1'),
      false,
    ],
    [
      'a route to another page from the task URL',
      at('/ws/boards/b1', 't1'),
      at('/ws/boards/b1'),
      true,
    ],
    [
      'a link to another task',
      at('/ws/boards/b1', 't1'),
      at('/ws/boards/b1', 't2'),
      true,
    ],
    [
      'a query-only change before the URL names the task',
      at('/ws/boards/b1'),
      at('/ws/boards/b1'),
      false,
    ],
    [
      'a page change before the URL names the task',
      at('/ws/boards/b1'),
      at('/ws/cycles'),
      true,
    ],
  ] as const)('%s', (_, previous, next, left) => {
    expect(leftTaskUrl({ previous, next, taskId: 't1' })).toBe(left);
  });
});

describe('useCloseTaskOnNavigation', () => {
  function openTask(
    url: string,
    closeForNavigation: () => unknown = vi.fn(async () => true)
  ) {
    routeTo(url);
    const close = vi.fn(closeForNavigation);
    const hook = renderHook(
      ({ isOpen }) =>
        useCloseTaskOnNavigation({
          isOpen,
          taskId: 't1',
          closeForNavigation: close,
        }),
      { initialProps: { isOpen: true } }
    );
    return { close, hook };
  }

  it('closes on Back from a `?task=` deep link to the bare page', () => {
    const { close } = openTask('/ws/boards/b1?task=t1');
    act(() => popTo('/ws/boards/b1'));
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('keeps the task open on Back to a URL that still names it', () => {
    const { close } = openTask('/ws/tasks/t1?task=t1&taskView=page');
    act(() => popTo('/ws/boards/b1?task=t1'));
    expect(close).not.toHaveBeenCalled();
  });

  it('closes once when popstate and the router both report the same change', () => {
    const { close, hook } = openTask('/ws/tasks/t1?task=t1&taskView=page');
    act(() => {
      popTo('/ws/cycles');
      router.pathname = '/ws/cycles';
      router.search = '';
    });
    hook.rerender({ isOpen: true });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('starts no second close while one is waiting on the editor', () => {
    const { close, hook } = openTask(
      '/ws/boards/b1?task=t1',
      () => new Promise(() => {})
    );
    act(() => routeTo('/ws/cycles'));
    hook.rerender({ isOpen: true });
    act(() => routeTo('/ws/calendar'));
    hook.rerender({ isOpen: true });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('can close again after the editor declined', async () => {
    const { close, hook } = openTask(
      '/ws/boards/b1?task=t1',
      async () => false
    );
    act(() => routeTo('/ws/cycles'));
    hook.rerender({ isOpen: true });
    await act(async () => {});
    act(() => routeTo('/ws/calendar'));
    hook.rerender({ isOpen: true });
    expect(close).toHaveBeenCalledTimes(2);
  });

  it('tracks task URL writes the router does not report', () => {
    const { close, hook } = openTask('/ws/tasks');
    window.history.pushState(null, '', '/ws/boards/b1?task=t1');
    act(() => hook.result.current.markUrlSeen());
    act(() => popTo('/ws/tasks'));
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('ignores navigation once the task is closed', () => {
    const { close, hook } = openTask('/ws/boards/b1?task=t1');
    hook.rerender({ isOpen: false });
    act(() => routeTo('/ws/cycles'));
    hook.rerender({ isOpen: false });
    act(() => popTo('/ws/boards/b1'));
    expect(close).not.toHaveBeenCalled();
  });
});
