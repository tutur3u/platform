import { type BaseWindow, dialog } from 'electron';
import type { MessageText } from './message-text.ts';

/** What the screens of this Mac tell or ask in a box of the system. */
export class Boxes {
  readonly #window: BaseWindow;
  readonly #t: MessageText;

  constructor(window: BaseWindow, t: MessageText) {
    this.#window = window;
    this.#t = t;
  }

  async tell(
    title: string,
    detail = '',
    type: 'info' | 'error' = 'info'
  ): Promise<void> {
    await dialog.showMessageBox(this.#window, { type, message: title, detail });
  }

  async sure(title: string, detail: string, yes: string): Promise<boolean> {
    const box = this.#question(title, detail, yes);
    return (await dialog.showMessageBox(this.#window, box)).response === 1;
  }

  /** What was typed could not be saved. */
  goOnUnsaved(): boolean {
    const { unsavedTitle, unsavedText, goOn } = this.#t;
    const box = this.#question(unsavedTitle, unsavedText, goOn);
    return dialog.showMessageBoxSync(this.#window, box) === 1;
  }

  #question(message: string, detail: string, yes: string) {
    return {
      type: 'warning' as const,
      message,
      detail,
      buttons: [this.#t.cancel, yes],
      defaultId: 0,
      cancelId: 0,
    };
  }
}
