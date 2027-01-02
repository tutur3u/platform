import { type BaseWindow, dialog } from 'electron';
import { whileOpen } from '../lock/state.ts';
import { pressQuestion } from './press-question.ts';

/** Asks over the window of the app. The box closes when the app locks. */
export const askAboutPress =
  (window: () => BaseWindow | undefined, language: () => 'en' | 'vi') =>
  async (name: string, value: unknown): Promise<boolean> => {
    const question = pressQuestion(name, value, language());
    const over = window();
    if (!question || !over) return false;
    const button = await whileOpen(
      async (signal) =>
        (await dialog.showMessageBox(over, { ...question, signal })).response,
      question.cancelId
    );
    return button === 0;
  };
