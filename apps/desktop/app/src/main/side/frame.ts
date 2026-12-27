import {
  type BaseWindow,
  Menu,
  type MenuItemConstructorOptions,
  type WebContents,
} from 'electron';
import type { SideState } from '../../shared/side/state.ts';
import { isLocked, whileOpen } from '../lock/state.ts';
import { actionsOf } from './check.ts';
import type { SideFocus, SideLists } from './lists.ts';

type Options = {
  window: BaseWindow;
  /** The page of the sidebar. */
  bar: WebContents;
  lists: SideLists;
  /** The keyboard goes to the page of the app. */
  toPage(): void;
  /** Opens the sidebar if it is folded. */
  unfold(): unknown;
};

/**
 * The part of the sidebar that shows the list of the open app, below "Back" and
 * the way to all apps. "Back" brings the usual sidebar to the front, and the app
 * stays open beside it.
 */
export class SideFrame {
  readonly #options: Options;
  /** The person has gone back to the usual sidebar while this app is open. */
  #leftAt: string | null = null;
  #menu: { number: number; close(): void } | null = null;

  constructor(options: Options) {
    this.#options = options;
    const { bar, lists } = options;
    lists.listen(
      () => this.#changed(),
      (where) => this.#focus(where)
    );
    bar.on('dom-ready', () => this.#send());
    bar.ipc.on('side:event', (_event, number: unknown, value: unknown) => {
      if (isLocked() || !this.#isShown) return;
      if (!lists.did(number, value)) return;
      // What was made is written in the page.
      if ((value as { is: unknown }).is === 'do') options.toPage();
    });
    bar.ipc.on(
      'side:menu',
      (_event, number: unknown, id: unknown, x: unknown, y: unknown) => {
        if (typeof id !== 'string' || typeof number !== 'number') return;
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        this.#open(number, id, { x: Number(x), y: Number(y) });
      }
    );
  }

  get #isShown(): boolean {
    const now = this.#options.lists.now;
    return now !== null && now.app !== this.#leftAt;
  }

  /** The usual sidebar is back, as it was left. */
  back(): void {
    this.#leftAt = this.#options.lists.now?.app ?? null;
    this.#menu?.close();
    this.#send();
  }

  /** Somebody opens this app in the usual sidebar. */
  opening(item: string): void {
    if (item !== this.#leftAt) return;
    this.#leftAt = null;
    this.#send();
  }

  #changed(): void {
    const now = this.#options.lists.now;
    if (this.#menu && this.#menu.number !== now?.number) this.#menu.close();
    if (now?.app !== this.#leftAt) this.#leftAt = null;
    this.#send();
  }

  #send(): void {
    const { bar, lists } = this.#options;
    if (bar.isDestroyed()) return;
    const nothing = { app: null, number: 0, list: null, isComing: false };
    const isShown = this.#isShown;
    const now = lists.now ?? nothing;
    // The page of the sidebar holds no title that nobody can see.
    bar.send('side:state', {
      ...now,
      list: isShown ? now.list : null,
      isShown,
    } satisfies SideState);
  }

  #focus(where: SideFocus): void {
    const { bar, unfold } = this.#options;
    if (bar.isDestroyed()) return;
    this.#leftAt = null;
    unfold();
    this.#send();
    bar.focus();
    bar.send('side:focus', where);
  }

  /** A menu of the system. No page draws it, covers it or hears of it. */
  #open(number: number, id: string, at: { x: number; y: number }): void {
    const { window, lists } = this.#options;
    const { now } = lists;
    if (isLocked() || !this.#isShown || now?.number !== number) return;
    const actions = now.list ? actionsOf(now.list, id) : [];
    if (!actions.length) return;
    const items = actions.map(
      ({ id: action, text, isOff }): MenuItemConstructorOptions => ({
        // A single one is taken for the mark of a key.
        label: text.replaceAll('&', '&&'),
        enabled: !isOff,
        click: () => {
          // The newest list decides whether this can still be done.
          if (!isLocked() && lists.did(number, { is: 'menu', id, action }))
            this.#options.toPage();
        },
      })
    );
    const isDanger = (at: number) => actions[at]?.isDanger === true;
    const template = [
      ...items.filter((_item, at) => !isDanger(at)),
      { type: 'separator' as const },
      ...items.filter((_item, at) => isDanger(at)),
    ];
    this.#menu?.close();
    void whileOpen(
      (signal) =>
        new Promise<void>((resolve) => {
          const menu = Menu.buildFromTemplate(template);
          const close = () => menu.closePopup(window);
          const mine = { number, close };
          this.#menu = mine;
          signal.addEventListener('abort', close);
          menu.popup({
            window,
            x: Math.round(at.x),
            y: Math.round(at.y),
            callback: () => {
              if (this.#menu === mine) this.#menu = null;
              resolve();
            },
          });
        }),
      undefined
    );
  }
}
