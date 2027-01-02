import { app, BaseWindow, nativeTheme, View, type WebContents } from 'electron';
import { PRODUCT_NAME } from '../config.ts';
import { WINDOW_BUTTONS } from '../window-top.ts';
import { type Door, LockPage } from './lock-page.ts';
import { isLocked, onLockNews } from './state.ts';

/** Until the lock is prepared there is nobody to ask, and nothing opens. */
let door: Door = {
  ask() {},
  seen() {},
  hasTouchId: false,
  failed: false,
};
export function setDoor(next: Door): void {
  door = next;
}

/**
 * A window of the app. Every window is made here, so none can forget the lock.
 * All that it shows belongs into `stage`, which is out of sight while locked.
 */
export class Curtain {
  readonly window: BaseWindow;
  readonly stage = new View();
  /** While the app is locked, no page gets the keyboard. */
  readonly isFocused = () =>
    !this.window.isDestroyed() && !isLocked() && this.window.isFocused();
  /** The person sees the stage again. */
  opened = () => {};
  #page: LockPage | null = null;

  constructor(colour: string) {
    this.window = new BaseWindow({
      title: PRODUCT_NAME,
      width: 1280,
      height: 860,
      minWidth: 480,
      minHeight: 480,
      backgroundColor: colour,
      titleBarStyle: 'hidden',
      trafficLightPosition: WINDOW_BUTTONS,
    });
    const { window } = this;
    window.contentView.addChildView(this.stage);
    const place = () => {
      const { width, height } = window.getContentBounds();
      this.stage.setBounds({ x: 0, y: 0, width, height });
      this.#page?.view.setBounds({ x: 0, y: 0, width, height });
    };
    const update = () => {
      if (window.isDestroyed()) return;
      if (isLocked()) this.#hide();
      else this.#show();
      place();
    };
    const stop = onLockNews(update);
    // Chromium gives the keyboard to a page that loads again after a crash,
    // also to a hidden one. The change has to end before it can go back.
    const onPage = (_event: unknown, page: WebContents) => {
      page.on('focus', () => {
        if (isLocked()) setImmediate(() => this.#holdKeyboard());
      });
      // Until then, and for the shortcuts of the app, no key counts there.
      page.on('before-input-event', (event) => {
        if (isLocked() && page !== this.#page?.view.webContents)
          event.preventDefault();
      });
    };
    app.on('web-contents-created', onPage);
    const onTheme = () => this.#page?.update();
    nativeTheme.on('updated', onTheme);
    window.on('resize', place);
    window.on('focus', () => {
      if (!isLocked()) return;
      this.#page?.focus();
      door.seen();
    });
    window.on('closed', () => {
      stop();
      app.removeListener('web-contents-created', onPage);
      nativeTheme.removeListener('updated', onTheme);
      this.#page?.close();
    });
    update();
  }

  /** Never brings the window to the front: somebody may be in another app. */
  #holdKeyboard(): void {
    const { window } = this;
    if (!window.isDestroyed() && window.isFocused()) this.#page?.focus();
  }

  #hide(): void {
    const { window } = this;
    // First, so that a fault in the rest can only leave an empty window.
    this.stage.setVisible(false);
    window.setTitle(PRODUCT_NAME);
    if (this.#page) return this.#page.update();
    // The Dock would keep the last picture of a window that is in it.
    if (window.isMinimized()) window.hide();
    this.#page = new LockPage(door);
    window.contentView.addChildView(this.#page.view);
    this.#holdKeyboard();
  }

  #show(): void {
    const page = this.#page;
    this.#page = null;
    this.stage.setVisible(true);
    if (!page) return;
    this.window.contentView.removeChildView(page.view);
    page.close();
    this.opened();
  }
}
