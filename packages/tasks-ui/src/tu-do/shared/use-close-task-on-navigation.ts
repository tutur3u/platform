'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { type RefObject, useCallback, useEffect, useRef } from 'react';

/** The parts of a browser URL that say which page it shows and which task it names. */
export interface TaskUrlSnapshot {
  pathname: string;
  task: string | null;
}

export function readTaskUrl(): TaskUrlSnapshot {
  return {
    pathname: window.location.pathname,
    task: new URLSearchParams(window.location.search).get('task'),
  };
}

/**
 * Whether moving from `previous` to `next` left the open task.
 *
 * - A URL that names the open task (its `?task=` preview URL or its full page)
 *   keeps it open, so Back from the full page returns to the preview.
 * - Leaving a URL that named the task leaves it: Back from a preview or a deep
 *   link, leaving the full page, or a route to any other page.
 * - A URL that names another task leaves, even on the same page.
 * - A preview whose URL never named it leaves when the page changes; a
 *   query-only change is the page's own state.
 */
export function leftTaskUrl({
  previous,
  next,
  taskId,
}: {
  previous: TaskUrlSnapshot;
  next: TaskUrlSnapshot;
  taskId?: string;
}) {
  if (previous.pathname === next.pathname && previous.task === next.task) {
    return false;
  }
  if (taskId && next.task === taskId) return false;
  if (taskId && previous.task === taskId) return true;
  if (next.task && next.task !== previous.task) return true;
  return previous.pathname !== next.pathname;
}

export interface TaskUrlRefs {
  /** The preview wrote its task URL over the page it opened on. */
  hasChangedUrlRef: RefObject<boolean>;
  /** The page URL to restore when the preview closes in place. */
  originalPathnameRef: RefObject<string | null>;
}

/** Drops the stored page URL so closing never writes it over another page. */
export function forgetTaskUrl({
  hasChangedUrlRef,
  originalPathnameRef,
}: TaskUrlRefs) {
  hasChangedUrlRef.current = false;
  originalPathnameRef.current = null;
}

/**
 * Closes the open task once when the browser or the app leaves its URL. The
 * workspace shell stays mounted across pages, so without this the task would
 * stay open over the next page.
 *
 * `closeForNavigation` owns the close: it runs the editor's guarded close, and
 * a close the editor declines leaves the task open with its edits. URL changes
 * the router does not report arrive through `popstate` or `markUrlSeen`.
 */
export function useCloseTaskOnNavigation({
  enabled = true,
  isOpen,
  taskId,
  closeForNavigation,
  onReturn,
}: {
  /** Off: the hook observes nothing and `markUrlSeen` does nothing. */
  enabled?: boolean;
  isOpen: boolean;
  taskId?: string;
  closeForNavigation: () => unknown;
  /** The URL names the open task again after leaving it (Forward after a refusal). */
  onReturn?: () => void;
}) {
  const routerPathname = usePathname();
  const routerSearch = useSearchParams()?.toString();
  const openUrlRef = useRef<TaskUrlSnapshot | null>(null);
  const stateRef = useRef({
    isOpen: enabled && isOpen,
    taskId,
    closeForNavigation,
    onReturn,
  });
  const closingRef = useRef(false);

  const evaluate = useCallback(() => {
    const { isOpen, taskId, closeForNavigation, onReturn } = stateRef.current;
    if (!isOpen) {
      openUrlRef.current = null;
      return;
    }
    const next = readTaskUrl();
    const previous = openUrlRef.current;
    openUrlRef.current = next;
    if (!previous || closingRef.current) return;
    if (!leftTaskUrl({ previous, next, taskId })) {
      if (taskId && next.task === taskId && previous.task !== taskId)
        onReturn?.();
      return;
    }
    closingRef.current = true;
    void Promise.resolve(closeForNavigation()).finally(() => {
      closingRef.current = false;
    });
  }, []);

  const markUrlSeen = useCallback(() => {
    if (stateRef.current.isOpen) openUrlRef.current = readTaskUrl();
  }, []);

  useEffect(() => {
    stateRef.current = {
      isOpen: enabled && isOpen,
      taskId,
      closeForNavigation,
      onReturn,
    };
  });

  useEffect(() => {
    evaluate();
  }, [enabled, evaluate, isOpen, routerPathname, routerSearch, taskId]);

  useEffect(() => {
    if (!enabled) return;
    window.addEventListener('popstate', evaluate);
    return () => window.removeEventListener('popstate', evaluate);
  }, [enabled, evaluate]);

  return { markUrlSeen };
}
