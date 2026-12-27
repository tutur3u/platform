import {
  type BaseWindow,
  ImageView,
  type NativeImage,
  type View,
} from 'electron';
import type { Picture } from './kept-apps.ts';

/** The last look of the app that is loading, over the app being left. */
export class LastLook {
  readonly #window: BaseWindow;
  readonly #stage: View;
  #view: ImageView | null = null;

  constructor(window: BaseWindow, stage: View) {
    this.#window = window;
    this.#stage = stage;
  }

  get isThere(): boolean {
    return this.#view !== null;
  }

  /** False if the window has another size now, so it would not fit. */
  show(last: Picture, barWidth: number): boolean {
    const image = last as NativeImage;
    const { width, height } = image.getSize();
    const area = this.#window.getContentBounds();
    if (width !== area.width - barWidth || height !== area.height) return false;
    this.remove();
    this.#view = new ImageView();
    this.#view.setImage(image);
    this.#stage.addChildView(this.#view);
    return true;
  }

  setBounds(area: Electron.Rectangle): void {
    this.#view?.setBounds(area);
  }

  remove(): void {
    if (this.#view) this.#stage.removeChildView(this.#view);
    this.#view = null;
  }
}
