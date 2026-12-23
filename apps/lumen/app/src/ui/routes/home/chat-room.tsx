import { useLayoutEffect, useState } from 'react';
import { useBubble } from '../../bubble';

const OWN = 64;

/** Empty room at the end of the page while the small chat window stands over it, as tall as the window, so everything can be scrolled out from under it. */
export function ChatRoom() {
  const { open } = useBubble();
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    // The window comes after the page, so it is there once this frame is painted.
    let watching: ResizeObserver | undefined;
    const frame = open ? requestAnimationFrame(() => {
      const shell = document.querySelector('[data-chat-window]');
      const measure = () => setHeight(shell?.querySelector<HTMLElement>('.chat-window:not([data-docked]):not([data-large])')?.offsetHeight ?? 0);
      const target = shell?.querySelector('.chat-window');
      if (!target) return;
      watching = new ResizeObserver(measure);
      watching.observe(target);
    }) : 0;
    return () => { cancelAnimationFrame(frame); watching?.disconnect(); setHeight(0); };
  }, [open]);
  // The page ends with some room of its own, for the round button.
  return height > OWN && <div aria-hidden="true" style={{ height: height - OWN }} />;
}
