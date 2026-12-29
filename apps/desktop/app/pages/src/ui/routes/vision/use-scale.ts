import { type RefObject, useEffect, useState } from 'react';
import { SPACE } from '../../../../../src/shared/vision/board';

/** In a small window the board opens this large, so its words can be read. One scrolls then, or fits it in. */
const LEAST = 0.42;
/** Smaller than this, nothing on it could be hit. */
const SMALLEST = 0.1;
const ZOOMS = [1, 1.25, 1.5, 2, 3];
const EDGE = 32;
/** The step where all of the board fits into the window, however small. */
export const WHOLE = -1;

/** The scale at which all of the board is seen. */
export const wholeIn = (width: number, height: number) =>
  Math.max(
    SMALLEST,
    Math.min((width - EDGE) / SPACE.width, (height - EDGE) / SPACE.height)
  );
export const scaleAt = (whole: number, step: number) =>
  step === WHOLE ? whole : Math.max(LEAST, whole) * (ZOOMS[step] ?? 1);
/** The next step with another size. Undefined at the end. */
export function stepFrom(whole: number, step: number, by: 1 | -1) {
  const now = scaleAt(whole, step);
  for (let next = step + by; next >= WHOLE && next < ZOOMS.length; next += by)
    if (scaleAt(whole, next) !== now) return next;
  return undefined;
}

/** How large the board is drawn. */
export function useScale(frame: RefObject<HTMLElement | null>) {
  const [fit, setFit] = useState(0.5);
  const [step, setStep] = useState(0);
  useEffect(() => {
    const box = frame.current;
    if (!box || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      const { width, height } = box.getBoundingClientRect();
      if (width > 0) setFit(wholeIn(width, height));
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, [frame]);
  const to = (by: 1 | -1) => {
    const next = stepFrom(fit, step, by);
    return next === undefined ? undefined : () => setStep(next);
  };
  return {
    scale: scaleAt(fit, step),
    closer: to(1),
    further: to(-1),
    whole: () => setStep(WHOLE),
  };
}
