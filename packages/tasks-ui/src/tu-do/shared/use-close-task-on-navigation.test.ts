import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  didNavigateAwayFromTask,
  type TaskUrlRefs,
  toPathname,
  useCloseTaskOnNavigation,
} from './use-close-task-on-navigation';

const pathname = vi.hoisted(() => ({ current: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => pathname.current }));

function navigate(url: string) {
  window.history.pushState(null, '', url);
  pathname.current = window.location.pathname;
}

function urlRefs(): TaskUrlRefs {
  return {
    hasChangedUrlRef: { current: false },
    originalPathnameRef: { current: null },
    ownPathnamesRef: { current: [] },
  };
}

afterEach(() => navigate('/'));

describe('didNavigateAwayFromTask', () => {
  it('ignores the preview writing its own task URL', () => {
    expect(
      didNavigateAwayFromTask({
        previousPathname: '/ws/tasks',
        nextPathname: '/ws/boards/b1',
        ownPathnames: ['/ws/tasks', '/ws/boards/b1'],
      })
    ).toBe(false);
  });

  it('detects navigation to another page', () => {
    expect(
      didNavigateAwayFromTask({
        previousPathname: '/ws/boards/b1',
        nextPathname: '/ws/cycles',
        ownPathnames: ['/ws/tasks', '/ws/boards/b1'],
      })
    ).toBe(true);
  });

  it('reads the pathname of relative task URLs', () => {
    expect(toPathname('/ws/boards/b1?task=t1')).toBe('/ws/boards/b1');
  });
});

describe('useCloseTaskOnNavigation', () => {
  function openPreview({ standalone = false } = {}) {
    navigate('/ws/tasks');
    const refs = urlRefs();
    const triggerClose = vi.fn();
    const hook = renderHook(
      () =>
        useCloseTaskOnNavigation({
          isOpen: true,
          standalone,
          urlRefs: refs,
          triggerClose,
        })
    );
    // The preview writes its task URL over the board it opened on.
    refs.originalPathnameRef.current = '/ws/tasks';
    refs.hasChangedUrlRef.current = true;
    refs.ownPathnamesRef.current = ['/ws/tasks', '/ws/boards/b1'];
    navigate('/ws/boards/b1?task=t1');
    hook.rerender();
    return { hook, refs, triggerClose };
  }

  it('keeps the preview open for its own task URL', () => {
    const { triggerClose } = openPreview();
    expect(triggerClose).not.toHaveBeenCalled();
  });

  it('closes the preview on navigation and keeps the destination URL', () => {
    const { hook, refs, triggerClose } = openPreview();

    navigate('/ws/cycles');
    hook.rerender();

    expect(triggerClose).toHaveBeenCalledTimes(1);
    // Cleared refs make the close path skip restoring the board URL.
    expect(refs.hasChangedUrlRef.current).toBe(false);
    expect(refs.originalPathnameRef.current).toBeNull();
    expect(window.location.pathname).toBe('/ws/cycles');
  });

  it('keeps a standalone task page open across navigation', () => {
    const { hook, triggerClose } = openPreview({ standalone: true });

    navigate('/ws/cycles');
    hook.rerender();

    expect(triggerClose).not.toHaveBeenCalled();
  });

  it('closes on browser Back without rewriting the URL', () => {
    const { refs, triggerClose } = openPreview();

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    expect(triggerClose).toHaveBeenCalledTimes(1);
    expect(refs.originalPathnameRef.current).toBeNull();
  });
});
