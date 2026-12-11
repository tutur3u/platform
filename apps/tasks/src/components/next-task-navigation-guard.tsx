'use client';

import { useTaskNavigationGate } from '@tuturuuu/tasks-ui/tu-do/shared/task-navigation-gate';
import { useEffect } from 'react';
import { tasksPathSegments } from './route-loading/loading-shape';

/** The in-app link a plain primary click would follow, if any. */
export function clickedLink(event: MouseEvent) {
  if (
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  )
    return null;
  const target = event.target;
  const anchor = target instanceof Element ? target.closest('a[href]') : null;
  if (!(anchor instanceof HTMLAnchorElement)) return null;
  if (
    (anchor.target && anchor.target !== '_self') ||
    anchor.hasAttribute('download')
  )
    return null;
  const url = new URL(anchor.href, window.location.href);
  if (url.origin !== window.location.origin) return null;
  return { anchor, url };
}

const workspaceOf = (pathname: string) => tasksPathSegments(pathname)[0];

/**
 * The Next.js runtime has no navigation blocker that runs before a route
 * commits, so in-app link clicks ask the open task here: while a task is
 * open, the click waits for the task's guarded close and is replayed only
 * when it accepts, so its editor and warning stay mounted on a refusal.
 * A document unload asks the browser's confirmation while the open task
 * holds unsaved edits.
 */
export function NextTaskNavigationGuard() {
  const gate = useTaskNavigationGate();

  useEffect(() => {
    let replaying: HTMLAnchorElement | null = null;

    const onClick = (event: MouseEvent) => {
      const link = clickedLink(event);
      if (!link) return;
      if (link.anchor === replaying) {
        replaying = null;
        return;
      }
      if (!gate.isActive()) return;
      event.preventDefault();
      event.stopPropagation();
      const { anchor, url } = link;
      const current = window.location;
      void gate
        .confirm({
          previous: {
            pathname: current.pathname,
            task: new URLSearchParams(current.search).get('task'),
          },
          next: { pathname: url.pathname, task: url.searchParams.get('task') },
          remounts: workspaceOf(current.pathname) !== workspaceOf(url.pathname),
        })
        .then((allowed) => {
          if (!allowed) return;
          // A link inside the closed task's editor is gone with it.
          if (!anchor.isConnected) return window.location.assign(url.href);
          replaying = anchor;
          anchor.click();
        });
    };

    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!gate.hasUnsavedWork()) return;
      event.preventDefault();
      event.returnValue = '';
    };

    document.addEventListener('click', onClick, true);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [gate]);

  return null;
}
