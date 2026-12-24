import type { BaseWindow, Rectangle, WebContentsView } from 'electron';
import { BAR_WIDTH } from './app-bar.ts';
import { firstColour, wantsLessMotion } from './computer.ts';

export const SLIDE_MS = 220;
const FRAME_MS = 16;

/** How much of the bar shows after this time: fast at first, then slower. */
export const shareAfter = (ms: number): number =>
  1 - (1 - Math.min(Math.max(ms / SLIDE_MS, 0), 1)) ** 3;

/**
 * Where the bar and the page beside it are, with 0 for no bar and 1 for all of
 * it. From the first step on, the page has the width that it keeps, and its
 * middle starts from the middle of the window. So nothing in it jumps.
 */
export function placesFor(
  { width, height }: { width: number; height: number },
  share: number
): { bar: Rectangle; page: Rectangle } {
  const at = (x: number, wide: number) => ({
    x: Math.round(x),
    y: 0,
    width: wide,
    height,
  });
  const bar = at(BAR_WIDTH * (share - 1), BAR_WIDTH);
  return share === 0
    ? { bar, page: at(0, width) }
    : { bar, page: at((BAR_WIDTH * (1 + share)) / 2, width - BAR_WIDTH) };
}

/** Brings the bar in from the side after the first page, and takes it away. */
export class BarSlide {
  readonly #window: BaseWindow;
  readonly #view: WebContentsView;
  readonly #choosing: (isChoosing: boolean) => void;
  readonly #moved: () => void;
  #share = 1;
  #timer: NodeJS.Timeout | null = null;
  /** What `choosing` has heard. */
  #isFirst: boolean | null = null;
  /** The person has the first page before their eyes. */
  #isSeen = false;

  constructor(
    window: BaseWindow,
    view: WebContentsView,
    choosing: (isChoosing: boolean) => void,
    moved: () => void
  ) {
    this.#window = window;
    this.#view = view;
    this.#choosing = choosing;
    this.#moved = moved;
  }

  /** How much of the bar shows now. */
  get share(): number {
    return this.#share;
  }

  /**
   * `isFirst`: nobody has chosen how to start, so there is no bar. `isKnown`:
   * the app has looked who is signed in. `isCovered`: another page is still in
   * front of the first one, and the bar stays beside it until then.
   */
  update(isFirst: boolean, isKnown: boolean, isCovered: boolean): void {
    const slides = this.#isSeen;
    this.#isSeen = isFirst && isKnown;
    if (isFirst !== this.#isFirst) {
      this.#isFirst = isFirst;
      this.#choosing(isFirst);
    }
    if (isFirst) {
      if (!isCovered) this.#hide();
    } else if (this.#share === 0) this.#show(slides && !wantsLessMotion());
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  #hide(): void {
    if (this.#share === 0) return;
    this.stop();
    this.#view.setVisible(false);
    this.#move(0);
  }

  #show(slides: boolean): void {
    this.#view.setVisible(true);
    if (!slides) return this.#move(1);
    // The gap beside the page looks like the page.
    this.#window.setBackgroundColor(firstColour());
    const begun = performance.now() - FRAME_MS;
    const step = () => this.#move(shareAfter(performance.now() - begun));
    this.#timer = setInterval(step, FRAME_MS);
    step();
  }

  #move(share: number): void {
    this.#share = share;
    if (share === 1) this.stop();
    this.#moved();
  }
}
