'use client';

import { usePathname } from 'next/navigation';
import { type RefObject, useEffect, useRef } from 'react';

/**
 * Whether a pathname change left the open task's page. The task's own URL
 * writes (the page it opened on and its `?task=` URL) are not navigation.
 */
export function didNavigateAwayFromTask({
  previousPathname,
  nextPathname,
  ownPathnames,
}: {
  previousPathname: string;
  nextPathname: string;
  ownPathnames: readonly string[];
}) {
  return (
    nextPathname !== previousPathname && !ownPathnames.includes(nextPathname)
  );
}

/** The pathname part of a same-origin URL or path. */
export function toPathname(url: string) {
  return new URL(url, 'http://app.invalid').pathname;
}

export interface TaskUrlRefs {
  /** The preview wrote its task URL over the page it opened on. */
  hasChangedUrlRef: RefObject<boolean>;
  /** The page URL to restore when the preview closes in place. */
  originalPathnameRef: RefObject<string | null>;
  /** Browser pathnames the preview itself wrote. */
  ownPathnamesRef: RefObject<string[]>;
}

function forgetTaskUrl({
  hasChangedUrlRef,
  originalPathnameRef,
  ownPathnamesRef,
}: TaskUrlRefs) {
  hasChangedUrlRef.current = false;
  originalPathnameRef.current = null;
  ownPathnamesRef.current = [];
}

/**
 * Closes the task preview when the browser or the app leaves its page.
 *
 * - Browser Back: the browser already restored the page URL.
 * - App navigation: the workspace shell stays mounted, so the preview would
 *   otherwise stay open over the new page, and closing it would write the old
 *   page's URL over the destination.
 *
 * Both paths forget the stored page URL before closing. A standalone task page
 * never closes here.
 */
export function useCloseTaskOnNavigation({
  isOpen,
  standalone,
  urlRefs,
  triggerClose,
}: {
  isOpen: boolean;
  standalone: boolean;
  urlRefs: TaskUrlRefs;
  triggerClose: () => void;
}) {
  // A re-render trigger: router navigation and history writes both update it.
  const routerPathname = usePathname();
  const previousRef = useRef<string | null>(null);
  const { hasChangedUrlRef, originalPathnameRef, ownPathnamesRef } = urlRefs;

  useEffect(() => {
    if (!isOpen) return;
    const handlePopState = () => {
      if (!hasChangedUrlRef.current) return;
      forgetTaskUrl({ hasChangedUrlRef, originalPathnameRef, ownPathnamesRef });
      triggerClose();
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [
    hasChangedUrlRef,
    isOpen,
    originalPathnameRef,
    ownPathnamesRef,
    triggerClose,
  ]);

  useEffect(() => {
    const nextPathname = window.location.pathname;
    const previousPathname = previousRef.current ?? nextPathname;
    previousRef.current = nextPathname;
    if (!isOpen || standalone) return;
    if (
      didNavigateAwayFromTask({
        previousPathname,
        nextPathname,
        ownPathnames: ownPathnamesRef.current,
      })
    ) {
      forgetTaskUrl({ hasChangedUrlRef, originalPathnameRef, ownPathnamesRef });
      triggerClose();
    }
  }, [
    hasChangedUrlRef,
    isOpen,
    originalPathnameRef,
    ownPathnamesRef,
    routerPathname,
    standalone,
    triggerClose,
  ]);
}
