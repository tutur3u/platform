'use client';
import { useCallback, useEffect, useRef, useState } from 'react';

type PictureInPicture = {
  readonly window: Window | null;
  requestWindow(options: { width: number; height: number }): Promise<Window>;
};

export type ShareWindowSize = 'small' | 'medium' | 'large';
export const SHARE_WINDOW_SIZES = ['small', 'medium', 'large'] as const;
const WIDTH = 256;
const HEIGHTS: Record<ShareWindowSize, number> = {
  small: 104,
  medium: 420,
  large: 560,
};

/** The desktop app has its own window and toolbar for a share. */
export const isDesktopShell = () => 'tuturuuuDesktop' in globalThis;

const pictureInPicture = () =>
  isDesktopShell()
    ? undefined
    : (globalThis as { documentPictureInPicture?: PictureInPicture })
        .documentPictureInPicture;

/** The window starts empty: it gets the page's styles, theme and language. */
function dress(opened: Window) {
  const { document: page } = opened;
  for (const { name, value } of document.documentElement.attributes)
    page.documentElement.setAttribute(name, value);
  page.body.className = document.body.className;
  for (const node of document.querySelectorAll('style, link[rel="stylesheet"]'))
    page.head.append(page.importNode(node, true));
}

/**
 * The small window over other apps while this person shares a screen, in
 * browsers with Document Picture-in-Picture. The browser opens it only within a
 * press, so `open` belongs to the press that asks for the share; the picker may
 * stay open for longer than that press counts.
 */
export function useShareWindow(wanted: boolean) {
  const [opened, setOpened] = useState<Window | null>(null);
  const [size, setSize] = useState<ShareWindowSize>('large');
  const [supported, setSupported] = useState(false);
  const latest = useRef({ wanted, size });
  latest.current = { wanted, size };
  useEffect(() => setSupported(!!pictureInPicture()), []);

  const open = useCallback(async () => {
    const pip = pictureInPicture();
    if (!pip || pip.window) return;
    let next: Window;
    try {
      next = await pip.requestWindow({
        width: WIDTH,
        height: HEIGHTS[latest.current.size],
      });
    } catch {
      // Without the window the page still has every control.
      return;
    }
    if (!latest.current.wanted) return next.close();
    dress(next);
    next.addEventListener(
      'pagehide',
      () => setOpened((current) => (current === next ? null : current)),
      { once: true }
    );
    setOpened(next);
  }, []);

  useEffect(() => {
    if (!wanted) opened?.close();
  }, [wanted, opened]);
  // A window that is still opening has nobody left to fill it.
  useEffect(() => () => void (latest.current.wanted = false), []);

  return {
    supported,
    opened,
    open,
    size,
    /** The browser resizes it only within a press in that window. */
    resize: (next: ShareWindowSize) => {
      setSize(next);
      if (!opened) return;
      const frame = opened.outerHeight - opened.innerHeight;
      try {
        opened.resizeTo(opened.outerWidth, HEIGHTS[next] + frame);
      } catch {
        // The content fits itself into any height.
      }
    },
  };
}

export type ShareWindowState = ReturnType<typeof useShareWindow>;
