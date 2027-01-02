import type { BaseWindow, View, WebContentsView } from 'electron';
import { isLocked, onLockNews } from '../lock/state.ts';
import { onColours, partLook } from '../theme/theme.ts';
import { type HintAt, hintPlace, hintRoom, hintText } from './hint-place.ts';
import { createPartView, partPage } from './part-view.ts';

/** The pointer rests this long before a hint comes. The keyboard waits for none. */
const REST_MS = 150;
const NEIGHBOUR_MS = 400;

// The button has the same name for a screen reader, so this says it to no one.
const PAGE = partPage(
  `div { position: absolute; top: 0; left: 0; width: max-content; padding: .375rem .625rem; overflow: hidden; overflow-wrap: anywhere; background: var(--popover); color: var(--popover-foreground); border: 1px solid var(--border); border-radius: .5rem; }
[hidden] { display: none; }`,
  '<div dir="auto" aria-hidden="true" hidden></div>'
);

/** The name of a button in the sidebar, over the page beside it. */
export class HintView {
  readonly #window: BaseWindow;
  readonly #stage: View;
  readonly #stops: (() => void)[] = [];
  #view: WebContentsView | null = null;
  #isReady = false;
  #wanted: { text: string; at: HintAt } | null = null;
  #timer: NodeJS.Timeout | undefined;
  /** What the page measured for an earlier hint no longer counts. */
  #turn = 0;
  #visible = false;
  #quickUntil = 0;

  constructor(window: BaseWindow, stage: View) {
    this.#window = window;
    this.#stage = stage;
    const hide = () => {
      this.hide();
      this.#quickUntil = 0;
    };
    window.on('resize', hide);
    window.on('blur', hide);
    this.#stops.push(
      () => window.removeListener('resize', hide),
      () => window.removeListener('blur', hide),
      onColours(() => {
        if (this.#visible) this.#send();
      }),
      onLockNews(hide)
    );
  }

  show(value: unknown, at: HintAt, byKey: boolean): void {
    this.hide();
    const text = hintText(value);
    if (!text || isLocked()) return;
    this.#wanted = { text, at };
    if (byKey || performance.now() < this.#quickUntil) return this.#send();
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      this.#send();
    }, REST_MS);
  }

  hide(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    if (this.#visible) this.#quickUntil = performance.now() + NEIGHBOUR_MS;
    this.#visible = false;
    if (!this.#wanted) return;
    this.#wanted = null;
    this.#turn += 1;
    const view = this.#view;
    if (!view) return;
    view.setVisible(false);
    if (!this.#window.isDestroyed()) this.#stage.removeChildView(view);
    // No word of it stays behind.
    if (this.#isReady && !view.webContents.isDestroyed())
      view.webContents.send('hint:clear');
  }

  close(): void {
    this.hide();
    for (const stop of this.#stops.splice(0)) stop();
    const contents = this.#view?.webContents;
    this.#view = null;
    if (contents && !contents.isDestroyed()) contents.close();
  }

  #make(): WebContentsView {
    this.#isReady = false;
    const view = createPartView({
      ...{ partition: 'app-bar-hint', preload: 'hint.cjs', page: PAGE },
      ready: () => {
        if (this.#view !== view) return;
        this.#isReady = true;
        if (!this.#timer) this.#send();
      },
    });
    const { webContents: contents } = view;
    contents.ipc.on(
      'hint:size',
      (_event, turn: unknown, width: unknown, height: unknown) =>
        this.#place(turn, width, height)
    );
    // The next hint makes another one.
    contents.on('render-process-gone', () => {
      if (this.#view !== view) return;
      this.hide();
      this.#view = null;
      if (!contents.isDestroyed()) contents.close();
    });
    return view;
  }

  #send(): void {
    if (!this.#wanted || this.#window.isDestroyed() || isLocked()) return;
    this.#view ??= this.#make();
    if (!this.#isReady) return;
    const { text, at } = this.#wanted;
    const room = hintRoom(at, this.#window.getContentBounds());
    this.#turn += 1;
    this.#view.webContents.send(
      'hint:show',
      ...([this.#turn, text, room, partLook()] as const)
    );
  }

  #place(turn: unknown, width: unknown, height: unknown): void {
    const view = this.#view;
    if (!view || !this.#wanted || turn !== this.#turn) return;
    if (this.#window.isDestroyed() || isLocked()) return;
    const isSize = (value: unknown): value is number =>
      Number.isSafeInteger(value) && Number(value) > 0;
    if (!isSize(width) || !isSize(height)) return;
    const space = this.#window.getContentBounds();
    view.setBounds(hintPlace(this.#wanted.at, { width, height }, space));
    this.#stage.addChildView(view);
    view.setVisible(true);
    this.#visible = true;
  }
}
