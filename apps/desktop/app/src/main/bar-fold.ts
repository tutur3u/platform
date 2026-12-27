import { readFileSync, renameSync, writeFileSync } from 'node:fs';

/** The traffic lights, toggle and resize edge need at least 120 physical pixels. */
const FOLDED = 80;
const OPEN = 256;
/** Below this width, an open sidebar would push a page into its small layout. */
const NARROW = OPEN + 768;

/** How wide the sidebar is. It grows with the text size, in percent. */
export const barWidth = (isFolded: boolean, textSize = 100): number =>
  isFolded
    ? Math.max(120, Math.round((FOLDED * textSize) / 100))
    : Math.round((OPEN * textSize) / 100);

type Size = 'wide' | 'narrow';
type Choice = Record<Size, boolean | 'hover'>;

/**
 * Whether the sidebar is folded to its icons. A narrow window starts folded and
 * a wide one open, and each remembers what the person chose there. The width is shared across both sizes.
 */
export class BarFold {
  readonly #path: string | null;
  #width = OPEN;
  readonly #folded: Choice = { wide: false, narrow: true };

  /** With null, the choice lasts until the app closes. */
  constructor(path: string | null) {
    this.#path = path;
    if (path === null) return;
    try {
      const saved: unknown = JSON.parse(readFileSync(path, 'utf8'));
      if (typeof saved !== 'object' || saved === null) return;
      const { wide, narrow, width } = saved as Record<string, unknown>;
      if (typeof width === 'number' && Number.isFinite(width))
        this.#width = this.clamp(width);
      if (wide === 'hover' || typeof wide === 'boolean')
        this.#folded.wide = wide;
      if (narrow === 'hover' || typeof narrow === 'boolean')
        this.#folded.narrow = narrow;
    } catch {
      // The first start, or a damaged file.
    }
  }

  isFolded(windowWidth: number): boolean {
    return this.#folded[this.#size(windowWidth)] !== false;
  }

  automatic(windowWidth: number): boolean {
    return this.#folded[this.#size(windowWidth)] === 'hover';
  }

  toggleHover(windowWidth: number): void {
    this.#folded[this.#size(windowWidth)] = this.automatic(windowWidth)
      ? false
      : 'hover';
    this.#save();
  }

  get width(): number {
    return this.#width;
  }

  clamp(width: number): number {
    return Math.min(420, Math.max(224, Math.round(width)));
  }

  resize(width: number): void {
    if (!Number.isFinite(width)) return;
    this.#width = this.clamp(width);
    this.#save();
  }

  turn(windowWidth: number): void {
    this.choose(windowWidth, !this.isFolded(windowWidth));
  }

  choose(windowWidth: number, folded: boolean): void {
    this.#folded[this.#size(windowWidth)] = folded;
    this.#save();
  }

  #save(): void {
    if (this.#path === null) return;
    try {
      // Written beside it first, so a crash cannot leave half a file.
      const next = `${this.#path}.new`;
      const width = this.#width === OPEN ? undefined : this.#width;
      const saved = JSON.stringify({ ...this.#folded, width });
      writeFileSync(next, saved, { mode: 0o600 });
      renameSync(next, this.#path);
    } catch {
      console.warn('[sidebar] The width of the sidebar could not be saved');
    }
  }

  #size(windowWidth: number): keyof Choice {
    return windowWidth < NARROW ? 'narrow' : 'wide';
  }
}
