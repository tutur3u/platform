import { type BaseWindow, dialog } from 'electron';
import { whenOpen, whileOpen } from '../lock/state.ts';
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
    await whenOpen();
    await whileOpen(
      (signal) =>
        dialog.showMessageBox(this.#window, {
          ...{ type, message: title, detail, signal },
        }),
      null
    );
  }

  async sure(title: string, detail: string, yes: string): Promise<boolean> {
    const box = this.#question(title, detail, yes);
    return whileOpen(async (signal) => {
      const asked = dialog.showMessageBox(this.#window, { ...box, signal });
      return (await asked).response === 1;
    }, false);
  }

  /** What was typed could not be saved. */
  goOnUnsaved(): Promise<boolean> {
    const { unsavedTitle, unsavedText, goOn } = this.#t;
    return this.sure(unsavedTitle, unsavedText, goOn);
  }

  /** The same, where nothing may go on without it. */
  stays(): Promise<void> {
    return this.tell(this.#t.staysTitle, this.#t.staysText, 'error');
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
