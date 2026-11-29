'use client';

import { useCallback, useRef, useState } from 'react';

export interface SheetViewport {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

const EMPTY: SheetViewport = { left: 0, top: 0, width: 0, height: 0 };

/**
 * Tracks the scroll container's offsets and size. Scroll updates are batched
 * to one render per animation frame.
 */
export function useSheetViewport() {
  const [viewport, setViewport] = useState<SheetViewport>(EMPTY);
  const elementRef = useRef<HTMLDivElement | null>(null);
  const frame = useRef<number | null>(null);

  const read = useCallback(() => {
    frame.current = null;
    const element = elementRef.current;
    if (!element) return;
    setViewport((current) => {
      const next = {
        left: element.scrollLeft,
        top: element.scrollTop,
        width: element.clientWidth,
        height: element.clientHeight,
      };
      const same =
        current.left === next.left &&
        current.top === next.top &&
        current.width === next.width &&
        current.height === next.height;
      return same ? current : next;
    });
  }, []);

  const schedule = useCallback(() => {
    if (frame.current === null) frame.current = requestAnimationFrame(read);
  }, [read]);

  const ref = useCallback(
    (element: HTMLDivElement | null) => {
      elementRef.current = element;
      if (!element) return;
      read();
      const observer = new ResizeObserver(schedule);
      observer.observe(element);
      return () => {
        observer.disconnect();
        if (frame.current !== null) cancelAnimationFrame(frame.current);
        frame.current = null;
        elementRef.current = null;
      };
    },
    [read, schedule]
  );

  return { viewport, ref, elementRef, onScroll: schedule };
}
