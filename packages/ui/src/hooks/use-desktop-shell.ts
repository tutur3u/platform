'use client';

import { useSyncExternalStore } from 'react';

/** Set on `<html>` by the desktop app. See ../desktop-shell.css. */
const DESKTOP_SHELL_ATTRIBUTE = 'data-desktop-shell';

/**
 * True when the desktop app draws the apps beside the page, the same test as
 * the stylesheet's. For layout only: anyone can set the attribute, so it must
 * never decide access.
 */
export function isInDesktopShell(): boolean {
  const drawn = document.documentElement.getAttribute(DESKTOP_SHELL_ATTRIBUTE);
  return drawn?.split(/\s+/).includes('apps') ?? false;
}

function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributeFilter: [DESKTOP_SHELL_ATTRIBUTE],
  });
  return () => observer.disconnect();
}

/** The server renders the website layout, so this is false until hydration. */
export function useInDesktopShell(): boolean {
  return useSyncExternalStore(subscribe, isInDesktopShell, () => false);
}
