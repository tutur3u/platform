import { useRouterState } from '@tanstack/react-router';
import { type RefObject, useLayoutEffect, useRef } from 'react';
import { MOTION, mayMove, pictureGoes, somethingOver } from './motion';

/** How far a page comes in from the side. Less than the margin of every page, so nothing scrolls sideways. */
const STEP = 12;
/** The parts of Explorer from left to right, as their tabs stand. A source stands behind the list of sources. */
const EXPLORER = [/^\/(?:explorer|c\/[^/]+)$/, /^\/explorer\/sources$/, /^\/explorer\/sources\/./, /^\/explorer\/activity$/];
const partOf = (path: string) => EXPLORER.findIndex((part) => part.test(path));

interface Place { pathname: string; state?: { __TSR_index?: number } }
export interface PageChange { from: string; to: string; way: 1 | -1 }

/** Which way a change of page goes: to the right for something new or further on, to the left for what was there before. */
export function pageWay(from: Place, to: Place): 1 | -1 {
  const [before, now] = [partOf(from.pathname), partOf(to.pathname)];
  if (before >= 0 && now >= 0 && before !== now) return now > before ? 1 : -1;
  return (to.state?.__TSR_index ?? 0) < (from.state?.__TSR_index ?? 0) ? -1 : 1;
}

/** Between parts of Explorer its title and tabs stay. Between chats the conversation has its own movements. */
export const sharedFrame = (from: string, to: string) => partOf(from) >= 0 && partOf(to) >= 0;
const still = (from: string, to: string) => from === to || (from.startsWith('/chat') && to.startsWith('/chat'));

let change: PageChange | undefined;

/**
 * For the router's `defaultViewTransition`: called when the next page is ready to be shown. The page before it becomes a
 * picture that fades out. `false` changes the page without one.
 */
export function pageLeaves({ fromLocation: from, toLocation: to }: { fromLocation?: Place; toLocation: Place }): string[] | false {
  const root = document.documentElement;
  root.removeAttribute('data-leaving');
  change = from && !still(from.pathname, to.pathname) ? { from: from.pathname, to: to.pathname, way: pageWay(from, to) } : undefined;
  const page = document.querySelector<HTMLElement>('[data-shell-page]');
  const main = page?.querySelector<HTMLElement>(':scope > main');
  // The picture would lie over what is open, such as the palette that led here.
  if (!change || !page || !main || !mayMove() || somethingOver()) return false;
  const tabs = main.scrollTop === 0 && sharedFrame(change.from, change.to) ? main.querySelector('[data-frame-end]') : null;
  const top = (tabs ? tabs.getBoundingClientRect().bottom : main.getBoundingClientRect().top) - page.getBoundingClientRect().top;
  pictureGoes('page', Math.max(0, Math.round(top)));
  // A second change ends the first picture. That is no error.
  queueMicrotask(() => { void (document as { activeViewTransition?: ViewTransition | null }).activeViewTransition?.ready.catch(() => undefined); });
  return [change.way > 0 ? 'forward' : 'back'];
}

/** The page that was opened comes in with a short fade from the side it lies on. It is there, and can be pressed, from its first frame. */
export function usePageMotion(main: RefObject<HTMLElement | null>) {
  const path = useRouterState({ select: (state) => state.matches.at(-1)?.pathname });
  const last = useRef(path);
  useLayoutEffect(() => {
    if (last.current === path) return;
    last.current = path;
    const now = change;
    change = undefined;
    if (!now || !main.current || !mayMove()) return;
    const tabs = sharedFrame(now.from, now.to) ? main.current.querySelector('[data-frame-end]') : null;
    const part = tabs?.nextElementSibling ?? main.current;
    part.animate([{ opacity: 0, transform: `translateX(${now.way * STEP}px)` }, { opacity: 1, transform: 'none' }], { duration: MOTION.base, easing: MOTION.in });
  }, [main, path]);
}
