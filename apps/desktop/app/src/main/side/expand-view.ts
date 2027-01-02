import type { Rectangle, View, WebContentsView } from 'electron';
import { onLanguage } from '../language.ts';
import { isLocked } from '../lock/state.ts';
import { onColours, partLook } from '../theme/theme.ts';
import { keepTopRoom, topRoom } from '../top-room.ts';
import { TOP_ROOM } from '../window-top.ts';
import { createPartView, partPage } from './part-view.ts';

/** As large as the button that folds the sidebar, at every text size. */
const SIZE = 32;
/** From the edge of the page to the button. */
const LEFT = 8;
/** What the title of the page leaves free for the button. */
export const EXPAND_ROOM = LEFT + SIZE + LEFT;

const page = (icon: string) =>
  partPage(
    `body[data-row] { display: flex; gap: ${LEFT}px; align-items: center; padding-inline: ${LEFT}px; height: var(--top-room, ${TOP_ROOM}px); background: var(--background); box-shadow: inset 0 calc(-1 * var(--top-line, 1px)) var(--border); color: var(--foreground); app-region: drag; }
strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 1rem; font-weight: 600; }
button { all: unset; app-region: no-drag; flex: none; display: grid; place-items: center; width: ${SIZE}px; height: ${SIZE}px; border-radius: 8px; color: var(--muted-foreground); cursor: var(--control-cursor, pointer); }
button:hover { background: color-mix(in srgb, var(--foreground) 6%, transparent); color: var(--foreground); }
button:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; color: var(--foreground); }
svg { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }`,
    `<button type="button" aria-expanded="false">${icon}</button><strong></strong>`
  );

type Options = {
  stage: View;
  icon: string;
  label(): string;
  press(byKey: boolean): void;
  /** The button under the pointer or the keyboard, or null for none. */
  hint(at: Rectangle | null, byKey: boolean): void;
  /** Tab goes on from the button: to the sidebar, or back to the page. */
  leave(isBack: boolean): void;
  /** It had the keyboard and is gone. */
  lost(): void;
  failed(): void;
};

/** Opens the folded sidebar from the top bar of the page, before its title. */
export class ExpandView {
  readonly #options: Options;
  #view: WebContentsView | null = null;
  #stop: (() => void) | undefined;
  #isReady = false;
  #isShown = false;
  #wantsFocus = false;
  #at: Rectangle = { x: 0, y: 0, width: SIZE, height: SIZE };

  #title: (() => string) | null = null;

  constructor(options: Options) {
    this.#options = options;
  }

  /** In the stage, or null. */
  get view(): View | null {
    return this.#isShown ? this.#view : null;
  }

  /** `edge` is where the page begins. Null: the button is not there. */
  place(
    edge: number | null,
    row: { width: number; title(): string } | null = null
  ): void {
    if (edge === null) return this.#hide();
    this.#view ??= this.#make();
    const y = Math.round((topRoom() - SIZE) / 2);
    this.#at = { x: edge + LEFT, y, width: SIZE, height: SIZE };
    this.#title = row?.title ?? null;
    this.#view.setBounds(
      row ? { x: edge, y: 0, width: row.width, height: topRoom() } : this.#at
    );
    this.draw();
    if (this.#isShown) return;
    this.#isShown = true;
    this.#options.stage.addChildView(this.#view);
    this.#view.setVisible(this.#isReady);
  }

  /** Right over the page that it belongs to, and under all that lies over that. */
  raise(content: View): void {
    const { stage } = this.#options;
    if (!this.view) return;
    const others = stage.children.filter((child) => child !== this.view);
    stage.addChildView(this.view, others.indexOf(content) + 1);
  }

  focus(): void {
    this.#wantsFocus = !this.#isReady;
    if (!this.#view || !this.#isShown || this.#wantsFocus || isLocked()) return;
    this.#view.webContents.focus();
    this.#view.webContents.send('expand:focus');
  }

  /** In another language, perhaps. */
  draw(): void {
    const contents = this.#view?.webContents;
    if (!this.#isReady || !contents || contents.isDestroyed()) return;
    contents.send(
      'expand:state',
      this.#options.label(),
      partLook(),
      this.#title?.() ?? null
    );
  }

  close(): void {
    this.#stop?.();
    this.#isShown = false;
    const contents = this.#view?.webContents;
    this.#view = null;
    if (contents && !contents.isDestroyed()) contents.close();
  }

  #hide(): void {
    this.#wantsFocus = false;
    const view = this.view;
    if (!view || !this.#view) return;
    this.#isShown = false;
    const { webContents: contents } = this.#view;
    const had = !contents.isDestroyed() && contents.isFocused();
    this.#view.setVisible(false);
    this.#options.stage.removeChildView(view);
    this.#options.hint(null, false);
    if (had) this.#options.lost();
  }

  #make(): WebContentsView {
    const { icon, press, hint, leave } = this.#options;
    this.#isReady = false;
    const view = createPartView({
      partition: 'app-bar-expand',
      preload: 'expand.cjs',
      page: page(icon),
      ready: () => {
        if (this.#view !== view) return;
        this.#isReady = true;
        this.draw();
        view.setVisible(this.#isShown);
        if (this.#wantsFocus) this.focus();
      },
    });
    const { webContents: contents } = view;
    // A website has its title in this view, as high as the sidebar's strip.
    keepTopRoom(contents);
    const mayAct = () => this.#view === view && this.#isShown && !isLocked();
    contents.ipc.on('expand:press', (_event, byKey: unknown) => {
      if (mayAct()) press(byKey === true);
    });
    contents.ipc.on('expand:hint', (_event, isOn: unknown, byKey: unknown) => {
      if (mayAct()) hint(isOn === true ? this.#at : null, byKey === true);
    });
    contents.ipc.on('expand:leave', (_event, isBack: unknown) => {
      if (mayAct()) leave(isBack === true);
    });
    contents.on('render-process-gone', () => {
      if (this.#view !== view) return;
      this.#stop?.();
      this.#stop = undefined;
      this.#hide();
      this.#view = null;
      if (!contents.isDestroyed()) contents.close();
      this.#options.failed();
    });
    const stops = [onColours, onLanguage].map((on) => on(() => this.draw()));
    this.#stop = () => {
      for (const stop of stops) stop();
    };
    return view;
  }
}
