import { createContext, type RefObject, useContext, useEffect } from 'react';
import { linesIn, type Place, squeeze } from '../../../previews/passage';

/** Where a file opens. Undefined: at its beginning. */
export const PlaceContext = createContext<Place | undefined>(undefined);
export const usePlace = () => useContext(PlaceContext);

const MARK = 'lumen-passage';
/** Text can come a little later than its page. After this it is not there. */
const WAIT_MS = 10_000;
/** Beyond this, looking for the lines would hold up the page. */
const MOST = 1_000_000;

const marks = () => {
  if (typeof CSS === 'undefined' || !('highlights' in CSS) || typeof Highlight === 'undefined') return undefined;
  const all = CSS.highlights.get(MARK) ?? new Highlight();
  CSS.highlights.set(MARK, all);
  return all;
};

/** The lines of the passage on the page. Nothing is added to the page for them. */
function rangesIn(root: HTMLElement, place: Place): Range[] {
  const walker = document.createTreeWalker(root, 4 /* text */);
  const nodes: { node: Text; start: number }[] = [];
  let whole = '';
  for (let node = walker.nextNode() as Text | null; node && whole.length < MOST; node = walker.nextNode() as Text | null) { nodes.push({ node, start: whole.length }); whole += node.data; }
  const { bare, from } = squeeze(whole);
  const at = (place: number) => {
    let [low, high] = [0, nodes.length - 1];
    while (low < high) { const middle = Math.ceil((low + high) / 2); if (nodes[middle]!.start <= place) low = middle; else high = middle - 1; }
    return { node: nodes[low]!.node, offset: place - nodes[low]!.start };
  };
  return linesIn(bare, place).map(([start, end]) => {
    const [first, last] = [at(from[start]!), at(from[end - 1]!)];
    const range = document.createRange();
    range.setStart(first.node, first.offset);
    range.setEnd(last.node, Math.min(last.node.data.length, last.offset + 1));
    return range;
  });
}

/** What moves when something in `box` is to be seen: the box itself, or what it stands in. */
function scrollerOf(box: HTMLElement) {
  for (let element: HTMLElement | null = box; element; element = element.parentElement) if (/auto|scroll/.test(getComputedStyle(element).overflowY)) return element;
  return undefined;
}

/** Marks the passage in `box` and moves there once. */
export function useMarked(box: RefObject<HTMLElement | null>) {
  const place = usePlace();
  useEffect(() => {
    const root = box.current;
    const all = marks();
    if (!root || !place || !all) return;
    let ranges: Range[] = [];
    let moved = false;
    let frame = 0;
    const go = (again: number) => {
      const view = scrollerOf(root);
      const first = ranges[0]?.getBoundingClientRect();
      if (!view || !first || !first.height) return;
      view.scrollTop += first.top - view.getBoundingClientRect().top - view.clientHeight / 3;
      // Parts that are laid out only in sight have their real height after the first move.
      if (again) frame = requestAnimationFrame(() => go(again - 1));
    };
    const look = () => {
      if (ranges.length && ranges.every((range) => range.startContainer.isConnected && !range.collapsed)) return;
      for (const range of ranges) all.delete(range);
      ranges = rangesIn(root, place);
      for (const range of ranges) all.add(range);
      if (!ranges.length || moved) return;
      moved = true;
      go(3);
    };
    look();
    const watch = new MutationObserver(look);
    watch.observe(root, { childList: true, subtree: true });
    const timer = setTimeout(() => { if (!ranges.length) watch.disconnect(); }, WAIT_MS);
    return () => { watch.disconnect(); clearTimeout(timer); cancelAnimationFrame(frame); for (const range of ranges) all.delete(range); };
  }, [place]);
}
