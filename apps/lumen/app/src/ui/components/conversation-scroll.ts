import { useLayoutEffect, useRef, useState } from 'react';
import { scrollBehavior } from './conversation-preferences';

const AT_END = 24;
const AWAY = 160;

/**
 * Whether the thread still follows its end after a scroll. Any move up is the reader leaving, however
 * small: a reply that grows many times a second would otherwise pull each small move back.
 */
export function followsAfter(following: boolean, { top, before, distance }: { top: number; before: number; distance: number }) {
  if (distance <= 1) return true;
  if (top < before) return false;
  // Moving down far from the end is the glide to it, or a reader who had already left.
  return distance < AT_END || following;
}

/**
 * Keeps the thread at its end while the reader is there, and still while they are not. Replies,
 * Markdown and fonts all change the height after a turn is shown. Without messages it stays at its start.
 */
export function useFollowEnd(hasMessages: boolean) {
  const follows = useRef(hasMessages);
  follows.current = hasMessages;
  const view = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const followedTop = useRef<number | null>(null);
  const lastTop = useRef(0);
  const [away, setAway] = useState(false);

  const distance = (viewport: HTMLDivElement) => viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop;
  const follow = () => {
    const viewport = view.current;
    if (!viewport) return;
    viewport.scrollTop = viewport.scrollHeight;
    followedTop.current = lastTop.current = viewport.scrollTop;
  };

  useLayoutEffect(() => {
    const viewport = view.current;
    if (!viewport?.firstElementChild) return;
    const observer = new ResizeObserver(() => {
      if (atEnd.current && follows.current) follow();
      setAway(follows.current && !atEnd.current && distance(viewport) > AWAY);
    });
    observer.observe(viewport);
    observer.observe(viewport.firstElementChild);
    return () => observer.disconnect();
  }, []);

  return {
    view,
    atEnd,
    away,
    onScroll: () => {
      const viewport = view.current;
      if (!viewport) return;
      // A reply can grow after a programmatic scroll and before its event arrives.
      const followed = viewport.scrollTop === followedTop.current;
      followedTop.current = null;
      if (!followed) atEnd.current = followsAfter(atEnd.current, { top: viewport.scrollTop, before: lastTop.current, distance: distance(viewport) });
      lastTop.current = viewport.scrollTop;
      setAway(follows.current && !atEnd.current && distance(viewport) > AWAY);
    },
    /** Follows again at once; the sender's own message always comes into view. */
    toEnd: () => {
      atEnd.current = true;
      setAway(false);
      follow();
    },
    glideToEnd: () => {
      const viewport = view.current;
      atEnd.current = true;
      setAway(false);
      viewport?.scrollTo({ top: viewport.scrollHeight, behavior: scrollBehavior() });
    },
    hold: () => { atEnd.current = false; },
    jump: (turnId: string) => {
      const turn = view.current?.querySelector<HTMLElement>(`[data-chat-turn="${CSS.escape(turnId)}"]`);
      const bubble = turn?.querySelector<HTMLElement>('.chat-bubble-theirs');
      if (!bubble) return;
      atEnd.current = false;
      bubble.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
      bubble.removeAttribute('data-found');
      // Reading the layout restarts the highlight when the same quote is followed twice.
      void bubble.offsetWidth;
      bubble.setAttribute('data-found', '');
      bubble.addEventListener('animationend', () => bubble.removeAttribute('data-found'), { once: true });
    },
  };
}
