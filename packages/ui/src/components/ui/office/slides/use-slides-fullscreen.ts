'use client';

import { type RefObject, useCallback, useSyncExternalStore } from 'react';

export interface SlidesFullscreenController {
  /** True while the referenced element is the fullscreen element. */
  active: boolean;
  /** False on the server and in browsers without the Fullscreen API. */
  supported: boolean;
  /** Resolves to false when the browser refuses the request. */
  toggle: () => Promise<boolean>;
}

function subscribe(onChange: () => void) {
  document.addEventListener('fullscreenchange', onChange);
  return () => document.removeEventListener('fullscreenchange', onChange);
}

const serverSnapshot = () => false;

/** Fullscreen state for one element, following browser exits such as Esc. */
export function useSlidesFullscreen(
  ref: RefObject<HTMLElement | null>
): SlidesFullscreenController {
  const active = useSyncExternalStore(
    subscribe,
    () =>
      document.fullscreenElement !== null &&
      document.fullscreenElement === ref.current,
    serverSnapshot
  );
  const supported = useSyncExternalStore(
    subscribe,
    () => document.fullscreenEnabled === true,
    serverSnapshot
  );

  const toggle = useCallback(async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return true;
      }
      if (!ref.current?.requestFullscreen) return false;
      await ref.current.requestFullscreen();
      return true;
    } catch {
      return false;
    }
  }, [ref]);

  return { active, supported, toggle };
}
