'use client';
import {
  type RefObject,
  useCallback,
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
 */
export function useFollowLatest(
  region: RefObject<HTMLElement | null>,
  version: string
) {
  const following = useRef(true);
  const [behind, setBehind] = useState(false);
  const onScroll = useCallback(() => {
    const element = region.current;
    if (!element) return;
    following.current = isNearBottom(element);
    if (following.current) setBehind(false);
  }, [region]);
  useLayoutEffect(() => {
    const element = region.current;
    if (!element) return;
    if (following.current) element.scrollTop = element.scrollHeight;
    else setBehind(true);
  }, [region, version]);
  const jump = useCallback(() => {
    const element = region.current;
    if (!element) return;
    following.current = true;
    setBehind(false);
    element.scrollTop = element.scrollHeight;
  }, [region]);
  return { behind, onScroll, jump };
}
