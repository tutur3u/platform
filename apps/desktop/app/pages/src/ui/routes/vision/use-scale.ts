import { type RefObject, useEffect, useState } from 'react';
import { SPACE } from '../../../../../src/shared/vision/board';

/** In a small window the board stays this large, and one scrolls. */
const LEAST = 0.42;
const ZOOMS = [1, 1.25, 1.5, 2, 3];
const EDGE = 32;

/** How large the board is drawn, so that all of it fits, times the zoom. */
export function useScale(frame: RefObject<HTMLElement | null>) {
  const [fit, setFit] = useState(0.5);
  const [zoom, setZoom] = useState(0);
  useEffect(() => {
    const box = frame.current;
    if (!box || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      const { width, height } = box.getBoundingClientRect();
      const whole = Math.min(
        (width - EDGE) / SPACE.width,
        (height - EDGE) / SPACE.height
      );
      if (width > 0) setFit(Math.max(LEAST, whole));
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, [frame]);
  const step = (by: 1 | -1) =>
    setZoom((at) => Math.min(Math.max(at + by, 0), ZOOMS.length - 1));
  return {
    scale: fit * (ZOOMS[zoom] ?? 1),
    closer: zoom < ZOOMS.length - 1 ? () => step(1) : undefined,
    further: zoom > 0 ? () => step(-1) : undefined,
    whole: () => setZoom(0),
  };
}
