import { useEffect } from 'react';

/**
 * WebKit (Safari, and every iOS browser) starts playback in a hidden page
 * only on a media element that was first played inside a user press; a new
 * element for someone who joins while the viewer is on another tab or app
 * stays silent until the page is visible again. Elements are unlocked on each
 * press and lent to the call's audio feeds, so a speaker joining while the
 * tab is hidden plays at once.
 */
const POOL_SIZE = 8;
const PRESS_EVENTS = ['pointerdown', 'keydown', 'touchend'] as const;
const idle: HTMLAudioElement[] = [];

/** Unlock idle elements; only effective while handling a user press. */
export function primeCallAudio(doc: Document) {
  while (idle.length < POOL_SIZE) {
    const element = doc.createElement('audio');
    element.autoplay = true;
    element.setAttribute('playsinline', '');
    // Calling play() inside the press unlocks the element; it has no source
    // yet, so the browser settles the promise with an error that is ignored.
    void element.play()?.catch(() => undefined);
    idle.push(element);
  }
}

/** An unlocked element when one is idle, otherwise a fresh one. */
export function takeCallAudio(doc: Document): HTMLAudioElement {
  const element = idle.pop() ?? doc.createElement('audio');
  element.autoplay = true;
  return element;
}

/** Return a feed's element; it stays unlocked for the next speaker. */
export function returnCallAudio(element: HTMLAudioElement) {
  element.remove();
  element.srcObject = null;
  element.muted = false;
  element.volume = 1;
  element.removeAttribute('data-stage-audio');
  if (idle.length < POOL_SIZE && !idle.includes(element)) idle.push(element);
}

/** Keep the pool unlocked from the lobby's Join press onward. */
export function usePrimeCallAudio() {
  useEffect(() => {
    const prime = () => primeCallAudio(document);
    for (const name of PRESS_EVENTS)
      document.addEventListener(name, prime, { capture: true });
    return () => {
      for (const name of PRESS_EVENTS)
        document.removeEventListener(name, prime, { capture: true });
    };
  }, []);
}

/** Test seam: the number of unlocked idle elements. */
export function idleCallAudioCount() {
  return idle.length;
}
