import type { PageSize, Place } from './pdf-limits';

export const PAGE_GAP = 12;
export interface Laid { width: number; pages: { top: number; height: number }[]; height: number }

/** Every page as wide as the others, one below the other. All places are known before a page is drawn, so nothing moves later. */
export function layOut(sizes: readonly PageSize[], width: number): Laid {
  let top = PAGE_GAP;
  const pages = sizes.map((size) => {
    const page = { top, height: Math.max(1, Math.round(width * size.height / size.width)) };
    top += page.height + PAGE_GAP;
    return page;
  });
  return { width, pages, height: top };
}

/** The page at this height, counted from 0. A gap belongs to the page above it. */
export function pageAt({ pages }: Laid, y: number) {
  let [low, high] = [0, pages.length - 1];
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (pages[middle]!.top <= y) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** The pages worth drawing: those in sight, and as much again before and after them. */
export function nearBy(laid: Laid, top: number, height: number): [first: number, last: number] {
  return [pageAt(laid, top - height), pageAt(laid, top + 2 * height)];
}

/** A place in the file that stays the same when the pages change their size. */
export interface Spot { page: number; down: number }
export function spotAt(laid: Laid, y: number): Spot {
  const page = pageAt(laid, y);
  const { top, height } = laid.pages[page]!;
  return { page, down: (y - top) / height };
}
export const heightOf = ({ pages }: Laid, { page, down }: Spot) => pages[page]!.top + down * pages[page]!.height;

export interface Found { page: number; boxes: Place[] }
/** Where a search begins: at the page in sight, or at the next one with the word on it. */
export const firstFrom = (found: readonly Found[], page: number) => Math.max(0, found.findIndex((hit) => hit.page >= page));
