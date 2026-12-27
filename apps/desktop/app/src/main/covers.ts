import type { Rectangle, View, WebContentsView } from 'electron';

/**
 * The place for a cover that brings more of Lumen than its Chat. No app has one
 * now: Lumen's engine runs without any page, for the app's own pages.
 */
export type Lumen = {
  /** Null while it is closed. */
  readonly view: WebContentsView | null;
  readonly state: 'closed' | 'starting' | 'open' | 'closing' | 'failed';
  /** Never throws; a failure is a state. */
  open(): Promise<void>;
  /** False: the person wants to stay. */
  mayClose(): Promise<boolean>;
  focus(): void;
  setColour(colour: string): void;
  /** Closes its own settings, unless something is typed there. */
  leaveSettings(): void;
};

/** What may lie over the rest of the window: Lumen, or the app's own pages. */
export type Cover = Pick<
  Lumen,
  'view' | 'state' | 'open' | 'mayClose' | 'focus' | 'setColour'
> & {
  /** What the bar marks while it is in front. Without it, that is Lumen. */
  readonly item?: string;
  /** False while its page is still changing. Then the last page stays. */
  readonly isDrawn?: boolean;
  /** Whether the window holds the view now. */
  setShown?(isShown: boolean): void;
  /** The person goes elsewhere. The view may stay until the next page has drawn. */
  left?(): void;
};

/** One of them is in front at most. What it covers stays as it is behind it. */
export class Covers {
  #front: Cover | null = null;
  /** What the window shows while the app is not locked. */
  readonly #stage: View;
  readonly #all: readonly (Cover | null)[];
  /** The view of the one in front, while the window holds it. */
  #view: WebContentsView | null = null;
  /** The view that comes next. It draws behind all others until then. */
  #next: WebContentsView | null = null;

  constructor(stage: View, all: readonly (Cover | null)[]) {
    this.#stage = stage;
    this.#all = all;
  }

  get front(): Cover | null {
    return this.#front;
  }

  set front(next: Cover | null) {
    const last = this.#front;
    this.#front = next;
    if (last !== next) last?.left?.();
  }

  get view(): WebContentsView | null {
    return this.#view;
  }

  get item(): string | null {
    return this.front && (this.front.item ?? 'lumen');
  }

  /** The person sees the one in front, not the page before it. */
  get isShown(): boolean {
    return this.front !== null && this.front.view === this.#view;
  }

  setBounds(area: Rectangle): void {
    for (const view of [this.#view, this.#next]) view?.setBounds(area);
  }

  /** On top while the person is there. Else the window lets go of it. */
  place(promote: (view: WebContentsView) => void): void {
    const view = this.front?.view ?? null;
    if (this.#next && this.#next !== view)
      this.#stage.removeChildView(this.#next);
    const waits = view !== this.#view && this.front?.isDrawn === false;
    if (view && waits && view !== this.#next) this.#stage.addChildView(view, 0);
    this.#next = waits ? view : null;
    if (waits) return;
    for (const cover of this.#all)
      cover?.setShown?.(cover === this.front && view !== null);
    if (this.#view && this.#view !== view)
      this.#stage.removeChildView(this.#view);
    this.#view = view;
    if (view) promote(view);
  }

  setColour(colour: string): void {
    for (const cover of this.#all) cover?.setColour(colour);
  }

  /** False: the person stays. A fault must not keep the window open for ever. */
  async mayClose(): Promise<boolean> {
    for (const cover of this.#all)
      if (cover && !(await cover.mayClose().catch(() => true))) return false;
    return true;
  }
}
