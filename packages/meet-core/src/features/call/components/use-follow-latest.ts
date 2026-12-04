'use client';
import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

/** How close to the bottom, in pixels, still counts as reading the newest message. */
export const FOLLOW_THRESHOLD = 48;

export function isNearBottom(
  region: Pick<HTMLElement, 'scrollHeight' | 'scrollTop' | 'clientHeight'>,
  threshold = FOLLOW_THRESHOLD
) {
  return (
    region.scrollHeight - region.scrollTop - region.clientHeight <= threshold
  );
}

/**
 * Keeps a scroll region on its newest content while the reader stays near the
 * bottom. A reader who scrolls up keeps their place; new content then sets
 * `behind` so the region can offer a way back to the latest message.
 *
 * `version` marks new content and `sent` changes on each send, which always
 * returns to the newest message. Content that grows after rendering (late
 * markdown, a card that expands) keeps a following region at the bottom, and
 * a region shown again after being hidden opens on its newest message.
 */
export function useFollowLatest(
  region: RefObject<HTMLElement | null>,
  content: RefObject<HTMLElement | null>,
  version: string,
  sent = 0
) {
  const following = useRef(true);
  const lastSent = useRef(sent);
  const [behind, setBehind] = useState(false);
  const onScroll = useCallback(() => {
    const element = region.current;
    // A hidden region reports no height; its scroll position says nothing.
    if (!element?.clientHeight) return;
    following.current = isNearBottom(element);
    if (following.current) setBehind(false);
  }, [region]);
  useLayoutEffect(() => {
    const element = region.current;
    if (!element) return;
    if (sent !== lastSent.current) {
      lastSent.current = sent;
      following.current = true;
      setBehind(false);
    }
    if (following.current) element.scrollTop = element.scrollHeight;
    else setBehind(true);
  }, [region, version, sent]);
  useEffect(() => {
    const element = region.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    let height = element.clientHeight;
    const observer = new ResizeObserver(() => {
      const shown = !height && element.clientHeight > 0;
      height = element.clientHeight;
      if (shown) {
        following.current = true;
        setBehind(false);
      }
      if (following.current) element.scrollTop = element.scrollHeight;
    });
    observer.observe(element);
    if (content.current) observer.observe(content.current);
    return () => observer.disconnect();
  }, [region, content]);
  const jump = useCallback(() => {
    const element = region.current;
    if (!element) return;
    following.current = true;
    setBehind(false);
    element.scrollTop = element.scrollHeight;
  }, [region]);
  return { behind, onScroll, jump };
}
