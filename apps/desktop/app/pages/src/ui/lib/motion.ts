import { flushSync } from 'react-dom';

/** The timing of every movement, as in motion.css. */
export const MOTION = {
  fast: 120, base: 200, slow: 300,
  in: 'cubic-bezier(0.2, 0, 0, 1)',
  out: 'cubic-bezier(0.4, 0, 1, 1)',
  move: 'linear(0, 0.094, 0.274, 0.456, 0.609, 0.727, 0.814, 0.875, 0.918, 0.947, 0.966, 0.979, 0.987, 0.993, 0.996, 0.999, 1)',
} as const;

/** Whether the system or Lumen's own setting asks for no movement. */
export const isStill = () => document.documentElement.classList.contains('reduce-motion') || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Whether something may move now: nobody asked for stillness, and somebody can see it. */
export const mayMove = () => typeof Element !== 'undefined' && typeof Element.prototype.animate === 'function' && document.visibilityState !== 'hidden' && !isStill();

/** What can lie over the page. */
const OVER = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-sonner-toast], .chat-window';
export const somethingOver = () => document.querySelector(OVER) !== null;

/** Until `data-leaving` goes again, the page is what a view transition takes its picture of. The first `top` pixels stay out of it. */
export type Picture = 'page' | 'record';
export function pictureGoes(name: Picture, top = 0) {
  const root = document.documentElement;
  root.style.setProperty('--picture-top', `${top}px`);
  root.setAttribute('data-leaving', name);
}

/**
 * Changes the page, and shows what was there before as a picture that fades out over it. The page itself is live from its
 * first frame, so a press during the movement reaches it. `went` gets the picture's name once both can move.
 */
export function leavePicture(name: Picture, change: () => void, went?: (group: string) => void) {
  const root = document.documentElement;
  if (typeof document.startViewTransition !== 'function' || !mayMove()) return change();
  pictureGoes(name);
  let changed = false;
  const once = () => {
    if (changed) return;
    changed = true;
    root.removeAttribute('data-leaving');
    flushSync(change);
  };
  const picture = document.startViewTransition(once);
  // A second change ends the first picture, and a window nobody sees takes none. The change itself is never lost.
  picture.ready.then(() => went?.(`::view-transition-group(${name})`), () => undefined);
  picture.finished.catch(() => undefined);
  picture.updateCallbackDone.catch(() => undefined);
}
