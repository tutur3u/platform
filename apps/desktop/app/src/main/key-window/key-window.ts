import type { BaseWindow } from 'electron';
import { sheetLook } from '../theme/theme.ts';
import { isKey, type KeyQuestion, keyPage, mayRemove } from './key-page.ts';
import { openKeySheet, type TypedKey } from './sheet.ts';

export { isKeyPage, type TypedKey } from './sheet.ts';

/** Asks for the key of a service or a server. */
export function askForKey(
  parent: BaseWindow,
  question: KeyQuestion,
  isSaved: boolean,
  language: 'en' | 'vi',
  /** The app locks, so the window goes and nothing was typed. */
  signal: AbortSignal,
  /** The window says that it is saving until then. */
  until?: Promise<unknown>
): Promise<TypedKey | null> {
  const { look, isDark, colour } = sheetLook();
  const html = keyPage(question, isSaved, language, { look, isDark });
  const sheet = { html, colour, isKey, mayRemove: mayRemove(question) };
  return openKeySheet(parent, sheet, signal, until);
}
