import { View, type WebContentsView } from 'electron';
import { keepKeys } from '../keep-keys.ts';
import { isKeyPage } from '../key-window/key-window.ts';
import type { Curtain } from '../lock/curtain.ts';
import { isLocked } from '../lock/state.ts';
import type { OwnPages } from '../pages/own-pages.ts';
import { type OverPages, SEARCH_PLACE } from '../pages/settings-pages.ts';

/**
 * Settings or the search box over the whole window, never both. What is behind
 * stays as it was: it is only darker, and hears no key and no click until the
 * one over it has closed. All lie in the stage of the curtain, so the lock hides
 * them.
 */
export class Over {
  /** Everything in the window but these two. */
  readonly stage = new View();
  readonly #curtain: Curtain;
  readonly #settings: OverPages | null;
  readonly #search: OverPages | null;
  readonly #ownPages: OwnPages | null;
  readonly #uncovered: () => void;
  #view: WebContentsView | null = null;
  /** The view draws behind everything else until it is complete. */
  #isPending = false;
  /** What is behind Settings changes, and Settings stays. */
  #isStaying = false;

  constructor(
    curtain: Curtain,
    settings: OverPages | null,
    search: OverPages | null,
    ownPages: OwnPages | null,
    /** Gives the keyboard back to what was behind it. */
    uncovered: () => void
  ) {
    this.#curtain = curtain;
    this.#settings = settings;
    this.#search = search;
    this.#ownPages = ownPages;
    this.#uncovered = uncovered;
    curtain.stage.addChildView(this.stage);
    if (!settings && !search) return;
    const stop = keepKeys({
      // The lock lies over them too, and needs the keys then.
      isThere: () => this.isOpen && !isLocked(),
      // The sheet for a key lies over Settings, never over the search box.
      isMine: (page) =>
        this.#front?.isMine(page) === true ||
        (this.isSettings && isKeyPage(page)),
      focus: () => {
        if (!curtain.window.isDestroyed() && curtain.isFocused()) this.focus();
      },
    });
    curtain.window.on('closed', stop);
  }

  /** Over the window, but under Settings, the search box and the lock. */
  addNotice(view: View): void {
    const { stage } = this.#curtain;
    stage.addChildView(view, stage.children.indexOf(this.stage) + 1);
  }

  /** The one that is open. */
  get #front(): OverPages | null {
    if (this.#settings?.isOpen) return this.#settings;
    return this.#search?.isOpen ? this.#search : null;
  }

  get isOpen(): boolean {
    return this.#front !== null;
  }

  get isSettings(): boolean {
    return this.#settings?.isOpen === true;
  }

  /** Opens Settings at this place. */
  open(place: string): void {
    this.#search?.close();
    this.#settings?.open(place);
  }

  /** Opens the search box, or closes it. Settings stays in front of it. */
  turnSearch(): void {
    if (this.isSettings) return;
    if (this.#search?.isOpen) this.#search.close();
    else this.#search?.open(SEARCH_PLACE);
  }

  /** Runs this behind Settings if it is open. It would close otherwise. */
  behind(run: () => void): void {
    this.#isStaying = this.isSettings;
    try {
      run();
    } finally {
      this.#isStaying = false;
    }
  }

  async isDone(): Promise<boolean> {
    return (await this.#front?.isDone?.()) ?? true;
  }

  close(): void {
    if (this.#isStaying) return;
    this.#settings?.close();
    this.#search?.close();
  }

  back(): void {
    this.#settings?.back();
  }

  focus(): void {
    this.#front?.focus();
  }

  /** Something that its page shows is known now, or is another one. */
  askAgain(): void {
    this.#settings?.changed();
  }

  /** It opened, can be seen now, or has closed. */
  changed(): void {
    const { window, stage, isFocused } = this.#curtain;
    if (window.isDestroyed()) return;
    this.#ownPages?.setBehind(this.isOpen);
    const before = this.#view;
    const wasPending = this.#isPending;
    const pending = this.#front?.pending ?? null;
    this.#view = pending ?? this.#front?.view ?? null;
    this.#isPending = pending !== null;
    if (before && before !== this.#view) stage.removeChildView(before);
    if (
      this.#view &&
      (this.#view !== before || wasPending !== this.#isPending)
    ) {
      if (pending) stage.addChildView(pending, 0);
      else stage.addChildView(this.#view);
      this.layOut();
      if (!pending && isFocused()) this.focus();
    }
    if (!this.isOpen) this.#uncovered();
  }

  layOut(): void {
    const { width, height } = this.#curtain.window.getContentBounds();
    this.stage.setBounds({ x: 0, y: 0, width, height });
    this.#view?.setBounds({ x: 0, y: 0, width, height });
  }
}
