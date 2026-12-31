import { type RefObject, useLayoutEffect, useRef, useState } from 'react';
import type { Box } from '../../../../../src/shared/vision/board';
import {
  boardPoint,
  boundsOf,
  CLOSER,
  dotsOf,
  fitted,
  revealed,
  turned,
  type View,
  zoomed,
} from './view';

const LINE = 16;

/**
 * Where one looks. It belongs to the window and is never saved. Each move goes
 * straight to the page, so that a full board isn't drawn anew with every one.
 */
class Look {
  #view: View = { x: 0, y: 0, scale: 1 };
  /** All is seen, until the person looks somewhere else. */
  #isWhole = true;
  /** The size it was fitted to. */
  #fitted = '';
  readonly #frame: RefObject<HTMLElement | null>;
  readonly #surface: RefObject<HTMLElement | null>;
  readonly #items: RefObject<readonly Box[]>;
  readonly #watchers = new Set<() => void>();

  constructor(
    frame: RefObject<HTMLElement | null>,
    surface: RefObject<HTMLElement | null>,
    items: RefObject<readonly Box[]>
  ) {
    this.#frame = frame;
    this.#surface = surface;
    this.#items = items;
  }

  /** Undefined as long as it has no size. */
  #size() {
    const { clientWidth: width, clientHeight: height } =
      this.#frame.current ?? {};
    return width && height ? { width, height } : undefined;
  }
  #at(event: { clientX: number; clientY: number }) {
    const box = this.#frame.current?.getBoundingClientRect();
    return {
      x: event.clientX - (box?.left ?? 0),
      y: event.clientY - (box?.top ?? 0),
    };
  }
  #show(view: View) {
    const [frame, surface] = [this.#frame.current, this.#surface.current];
    const isZoomed = view.scale !== this.#view.scale;
    this.#view = view;
    if (!frame || !surface) return;
    const { x, y, scale } = view;
    surface.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    surface.style.setProperty('--vision-scale', String(scale));
    const step = dotsOf(scale);
    frame.style.backgroundSize = `${step}px ${step}px`;
    frame.style.backgroundPosition = `${x - step / 2}px ${y - step / 2}px`;
    if (isZoomed) for (const one of this.#watchers) one();
  }
  #go(view: View) {
    this.#isWhole = false;
    this.#show(view);
  }
  #zoom(to: number) {
    const size = this.#size();
    if (size)
      this.#go(
        zoomed(this.#view, to, { x: size.width / 2, y: size.height / 2 })
      );
  }

  readonly watch = (run: () => void) => {
    this.#watchers.add(run);
    return () => void this.#watchers.delete(run);
  };
  readonly percent = () => Math.round(this.#view.scale * 100);
  scale() {
    return this.#view.scale;
  }
  /** With `also`, which the page may not have drawn yet. */
  fit(...also: Box[]) {
    const size = this.#size();
    this.#isWhole = true;
    if (!size) return;
    this.#fitted = `${size.width} ${size.height}`;
    this.#show(fitted(boundsOf([...this.#items.current, ...also]), size));
  }
  full() {
    this.#zoom(1);
  }
  step(by: 1 | -1) {
    this.#zoom(this.#view.scale * CLOSER ** by);
  }
  pan(dx: number, dy: number) {
    const { x, y, scale } = this.#view;
    this.#go({ x: x + dx, y: y + dy, scale });
  }
  /** Once the page has drawn what goes along with it, such as the details. */
  reveal(box: Box) {
    requestAnimationFrame(() => {
      this.resized();
      const size = this.#size();
      if (!size) return;
      const next = revealed(this.#view, box, size);
      if (next === this.#view) return;
      if (this.#isWhole) this.fit(box);
      else this.#go(next);
    });
  }
  turn(event: WheelEvent) {
    event.preventDefault();
    const by = event.deltaMode === 1 ? LINE : 1;
    const turn = {
      dx: event.deltaX * by,
      dy: event.deltaY * by,
      // Two fingers that come together arrive as a wheel with the Control key.
      isZoom: event.ctrlKey || event.metaKey,
    };
    this.#go(turned(this.#view, turn, this.#at(event)));
  }
  /** This point of the window, in the measure of the board. */
  point(event: { clientX: number; clientY: number }) {
    return boardPoint(this.#view, this.#at(event));
  }
  /** Where one looks now, in the measure of the board. */
  middle() {
    const size = this.#size();
    return (
      size &&
      boardPoint(this.#view, { x: size.width / 2, y: size.height / 2 })
    );
  }
  resized() {
    const size = this.#size();
    if (!this.#isWhole || !size) return;
    if (this.#fitted !== `${size.width} ${size.height}`) this.fit();
  }
}
export type { Look };

export function useView(items: readonly Box[]) {
  const frame = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const all = useRef(items);
  all.current = items;
  const [look] = useState(() => new Look(frame, surface, all));
  useLayoutEffect(() => {
    const box = frame.current;
    if (!box) return;
    look.fit();
    const turn = (event: WheelEvent) => look.turn(event);
    // React listens in a way that can't keep the page from zooming.
    box.addEventListener('wheel', turn, { passive: false });
    const observer =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(() => look.resized());
    observer?.observe(box);
    return () => {
      box.removeEventListener('wheel', turn);
      observer?.disconnect();
    };
  }, [look]);
  return { frame, surface, look };
}
